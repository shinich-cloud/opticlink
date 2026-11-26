// ============================================================
//  Инициализация базы: создаёт таблицу leads.
//  Запуск один раз: npm run init-db
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// загрузка .env
const __dirname = path.dirname(fileURLToPath(import.meta.url));
(function loadEnv(){
  const p = path.join(__dirname, '.env');
  if(!fs.existsSync(p)) return;
  for(const line of fs.readFileSync(p,'utf-8').split('\n')){
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if(m && !process.env[m[1]]) process.env[m[1]] = (m[2]||'').replace(/^["']|["']$/g,'');
  }
})();

const { pool } = await import('./db.js');

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS leads (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL,
      company     TEXT,
      phone       TEXT NOT NULL,
      email       TEXT,
      cable       TEXT,
      message     TEXT,
      status      TEXT NOT NULL DEFAULT 'new',
      ip          TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_leads_created ON leads (created_at DESC);
  `);
  console.log('✓ Таблица leads готова.');
  process.exit(0);
} catch (e) {
  console.error('✗ Ошибка инициализации базы:', e.message);
  console.error('  Проверьте, что PostgreSQL запущен и данные в .env верны.');
  process.exit(1);
}
