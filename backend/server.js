// ============================================================
//  OpticLink — backend на Node.js + Express + PostgreSQL
//  Возможности:
//   • приём заявок  → сохранение в PostgreSQL + email + Telegram
//   • поиск/API по каталогу оптического кабеля
//   • админка /admin — просмотр и управление заявками
// ============================================================

import express from 'express';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// --- загрузка .env без внешних зависимостей ---
const __dirname = path.dirname(fileURLToPath(import.meta.url));
(function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = (m[2] || '').replace(/^["']|["']$/g, '');
  }
})();

const { pool } = await import('./db.js');

const PORT = process.env.PORT || 3000;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const DATA_DIR = path.join(__dirname, 'data');

if (ADMIN_PASSWORD === 'admin') {
  console.warn('⚠ ADMIN_PASSWORD не задан в .env — используется значение по умолчанию "admin". Смените перед реальным использованием.');
}

// ---------- Каталог (для поиска/API) ----------
let CATALOG = [];
(function loadCatalog() {
  try {
    const p = path.join(DATA_DIR, 'catalog.json');
    if (fs.existsSync(p)) CATALOG = JSON.parse(fs.readFileSync(p, 'utf-8'));
    console.log(`Каталог загружен: ${CATALOG.length} позиций`);
  } catch (e) { console.error('Ошибка загрузки каталога:', e.message); }
})();

// ---------- Проверка соединения с базой при старте ----------
try {
  await pool.query('SELECT 1');
  // на всякий случай создаём таблицу, если init-db не запускали
  await pool.query(`
    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, company TEXT, phone TEXT NOT NULL,
      email TEXT, cable TEXT, message TEXT, status TEXT NOT NULL DEFAULT 'new',
      ip TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );`);
  console.log('База данных: подключение успешно');
} catch (e) {
  console.error('\n✗ Не удалось подключиться к PostgreSQL:', e.message);
  console.error('  Проверьте, что PostgreSQL запущен и данные в .env верны (PGHOST, PGUSER, PGPASSWORD, PGDATABASE).\n');
  process.exit(1);
}

// не даём процессу молча падать/зависать из-за необработанных фоновых ошибок
process.on('unhandledRejection', (e) => console.error('Необработанная ошибка (promise):', e));
process.on('uncaughtException', (e) => console.error('Необработанное исключение:', e));

// ---------- Уведомления ----------
let mailer = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER) {
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE) === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}
async function notify(lead) {
  const text =
    `Новая заявка с сайта OpticLink\n\n` +
    `Имя: ${lead.name}\nКомпания: ${lead.company || '—'}\nТелефон: ${lead.phone}\n` +
    `Email: ${lead.email || '—'}\nКабель: ${lead.cable || '—'}\nКомментарий: ${lead.message || '—'}\n` +
    `Время: ${new Date().toLocaleString('ru-RU')}`;
  if (mailer && process.env.LEADS_EMAIL_TO) {
    try {
      await mailer.sendMail({ from: `"OpticLink" <${process.env.SMTP_USER}>`, to: process.env.LEADS_EMAIL_TO,
        subject: `Заявка: ${lead.name}${lead.cable ? ' — ' + lead.cable : ''}`, text });
    } catch (e) { console.error('Email не отправлен:', e.message); }
  }
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    try {
      await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text })
      });
    } catch (e) { console.error('Telegram не отправлен:', e.message); }
  }
}

// ---------- Express ----------
const app = express();

// за прокси/балансировщиком (если появится) нужно доверять X-Forwarded-For,
// иначе req.ip всегда будет адресом прокси — это ломает rate-limit по IP.
app.set('trust proxy', 1);

// лёгкие защитные заголовки без сторонних пакетов
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  next();
});

// сжатие ответов (gzip/br) — если пакет "compression" установлен, подключаем;
// если нет — сайт продолжает работать и без него (не критично).
try {
  const { default: compression } = await import('compression');
  app.use(compression());
  console.log('Сжатие ответов (compression): включено');
} catch {
  console.log('Сжатие ответов (compression): пакет не установлен — пропущено (необязательно: "npm install compression")');
}

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

// оборачивает async-обработчики: без этого ошибка внутри async-роута
// не долетает до express и запрос просто "зависает" без ответа клиенту
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const leadLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false, message: { ok: false, error: 'Слишком много заявок. Попробуйте позже.' } });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, message: { ok: false, error: 'Слишком много запросов. Попробуйте позже.' } });

// ==================== СЛУЖЕБНОЕ ====================

app.get('/api/health', ah(async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: 'up', catalog: CATALOG.length });
  } catch (e) {
    res.status(503).json({ ok: false, db: 'down', error: e.message });
  }
}));

// ==================== ПУБЛИЧНЫЙ API ====================

app.post('/api/leads', leadLimiter, ah(async (req, res) => {
  const { name, phone } = req.body || {};
  if (!name || !phone) return res.status(400).json({ ok: false, error: 'Укажите имя и телефон' });
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 10) return res.status(400).json({ ok: false, error: 'Проверьте номер телефона' });
  const lead = {
    name: String(name).slice(0, 120),
    company: String(req.body.company || '').slice(0, 160),
    phone: String(phone).slice(0, 40),
    email: String(req.body.email || '').slice(0, 160),
    cable: String(req.body.cable || '').slice(0, 160),
    message: String(req.body.message || '').slice(0, 2000),
    ip: req.ip
  };
  try {
    const r = await pool.query(
      `INSERT INTO leads (name,company,phone,email,cable,message,ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [lead.name, lead.company, lead.phone, lead.email, lead.cable, lead.message, lead.ip]
    );
    res.json({ ok: true, id: r.rows[0].id });
    notify(lead).catch(e => console.error('Уведомление не отправлено:', e.message));
  } catch (e) {
    console.error('Ошибка сохранения заявки:', e.message);
    res.status(500).json({ ok: false, error: 'Не удалось сохранить заявку. Попробуйте ещё раз или позвоните нам.' });
  }
}));

app.get('/api/search', apiLimiter, (req, res) => {
  const norm = s => String(s || '').toLowerCase().replace(/[\s\-—]/g, '');
  const q = norm(req.query.q);
  let list = CATALOG.slice();
  if (req.query.brand) list = list.filter(c => (c.brand || 'incab') === req.query.brand);
  for (const key of ['type', 'application', 'armor', 'sheath']) {
    if (req.query[key]) list = list.filter(c => String(c[key] || '').includes(req.query[key]));
  }
  if (q) list = list.filter(c => norm(c.mark).includes(q) || norm(c.desc).includes(q) || (c.feats || []).some(f => norm(f).includes(q)));
  res.json({ ok: true, count: list.length, results: list.slice(0, 50) });
});

app.get('/api/cable/:mark', apiLimiter, (req, res) => {
  const norm = s => String(s || '').toLowerCase().replace(/[\s\-—]/g, '');
  const hit = CATALOG.find(c => norm(c.mark) === norm(req.params.mark));
  if (!hit) return res.status(404).json({ ok: false, error: 'Не найдено' });
  res.json({ ok: true, cable: hit });
});

// ==================== АДМИНКА ====================

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const [type, val] = h.split(' ');
  if (type === 'Basic' && val) {
    const [u, p] = Buffer.from(val, 'base64').toString().split(':');
    const a = Buffer.from(u || ''), b = Buffer.from(ADMIN_USER), c = Buffer.from(p || ''), d = Buffer.from(ADMIN_PASSWORD);
    const ok = a.length === b.length && c.length === d.length && crypto.timingSafeEqual(a, b) && crypto.timingSafeEqual(c, d);
    if (ok) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="OpticLink Admin"').status(401).send('Требуется авторизация');
}

app.get('/api/admin/leads', auth, ah(async (req, res) => {
  const r = await pool.query('SELECT * FROM leads ORDER BY id DESC LIMIT 500');
  res.json({ ok: true, leads: r.rows });
}));

app.post('/api/admin/leads/:id/status', auth, ah(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Некорректный id' });
  const status = ['new', 'in_progress', 'done', 'archived'].includes(req.body?.status) ? req.body.status : 'new';
  await pool.query('UPDATE leads SET status=$1 WHERE id=$2', [status, id]);
  res.json({ ok: true });
}));

app.delete('/api/admin/leads/:id', auth, ah(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Некорректный id' });
  await pool.query('DELETE FROM leads WHERE id=$1', [id]);
  res.json({ ok: true });
}));

app.get('/api/admin/export', auth, ah(async (req, res) => {
  const r = await pool.query('SELECT * FROM leads ORDER BY id DESC');
  const head = 'id,Имя,Компания,Телефон,Email,Кабель,Комментарий,Статус,Дата\n';
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const body = r.rows.map(row =>
    [row.id, row.name, row.company, row.phone, row.email, row.cable, row.message, row.status, row.created_at].map(esc).join(',')
  ).join('\n');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="leads.csv"');
  res.send('\uFEFF' + head + body);
}));

app.get('/admin', auth, (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));

// ==================== 404 / ОШИБКИ ====================

// неизвестные API-маршруты — аккуратный JSON, а не HTML со стектрейсом
app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Такого метода API не существует' }));

// всё остальное неизвестное — отдаём главную страницу (сайт одностраничный, ссылки на #якоря)
app.use((req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// общий обработчик ошибок — всегда в самом конце цепочки
app.use((err, req, res, next) => {
  console.error('Ошибка запроса:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: 'Внутренняя ошибка сервера' });
});

app.listen(PORT, () => {
  console.log(`\n  OpticLink backend запущен: http://localhost:${PORT}`);
  console.log(`  Сайт:     http://localhost:${PORT}/`);
  console.log(`  Админка:  http://localhost:${PORT}/admin`);
  console.log(`  База:     PostgreSQL`);
  console.log(`  Email:    ${mailer ? 'настроен' : 'не настроен (см. .env)'}`);
  console.log(`  Telegram: ${process.env.TELEGRAM_BOT_TOKEN ? 'настроен' : 'не настроен (см. .env)'}\n`);
});
