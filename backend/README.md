# OpticLink — backend (Node.js + PostgreSQL)

Backend для сайта OpticLink: приём заявок (сохранение в PostgreSQL + уведомления на email/Telegram), поиск по каталогу через API и админ-панель.

## Что внутри
```
backend/
├─ server.js        — сервер (Express + PostgreSQL)
├─ db.js            — подключение к базе
├─ init-db.js       — создание таблицы (запустить один раз)
├─ admin.html       — панель заявок (/admin)
├─ package.json     — зависимости
├─ .env.example     — шаблон настроек → скопировать в .env
├─ data/catalog.json — каталог кабеля (для поиска/API)
└─ public/index.html — сам сайт
```

## ЧАСТЬ 1. Установить PostgreSQL

### Windows
1. Скачайте установщик: https://www.postgresql.org/download/windows/ (кнопка «Download the installer», версия 16 или 17).
2. Запустите, устанавливайте по умолчанию. На шаге пароля задайте пароль для суперпользователя `postgres` и **запомните его**.
3. Порт оставьте 5432. Компонент «Stack Builder» в конце можно пропустить (снять галочку).

### Создать базу и пользователя для проекта
Откройте приложение **SQL Shell (psql)** (установилось вместе с PostgreSQL). Оно спросит Server/Database/Port/Username — жмите Enter на всех (значения по умолчанию), затем введите пароль пользователя `postgres`. После приглашения `postgres=#` вставьте по очереди:
```sql
CREATE DATABASE opticlink;
CREATE USER opticlink WITH PASSWORD 'придумайте_пароль';
GRANT ALL PRIVILEGES ON DATABASE opticlink TO opticlink;
\c opticlink
GRANT ALL ON SCHEMA public TO opticlink;
```
Готово. Закройте окно.

## ЧАСТЬ 2. Настроить и запустить backend

1. В папке `backend` скопируйте `.env.example` → `.env`, откройте Блокнотом и заполните:
   ```
   PGHOST=localhost
   PGPORT=5432
   PGDATABASE=opticlink
   PGUSER=opticlink
   PGPASSWORD=тот_пароль_что_придумали_выше
   ADMIN_PASSWORD=пароль_в_админку
   ```
2. Установите зависимости (все лёгкие, без компиляции):
   ```
   npm install
   ```
3. Создайте таблицу в базе (один раз):
   ```
   npm run init-db
   ```
   Должно написать: `✓ Таблица leads готова.`
4. Запустите сервер:
   ```
   npm start
   ```
5. Откройте:
   - Сайт: http://localhost:3000/
   - Админка: http://localhost:3000/admin (логин `admin`, пароль из `.env`)

Остановить сервер — `Ctrl + C`.

## Куда приходят заявки
- **Всегда** — в базу PostgreSQL (видны в админке `/admin`).
- **Email** — если заполнен блок `SMTP_*` и `LEADS_EMAIL_TO`.
- **Telegram** — если заполнены `TELEGRAM_BOT_TOKEN` и `TELEGRAM_CHAT_ID`.

### Telegram за 2 минуты
1. @BotFather → `/newbot` → получите токен.
2. Напишите своему боту любое сообщение.
3. Откройте `https://api.telegram.org/bot<ТОКЕН>/getUpdates`, найдите `"chat":{"id":...}` — это chat_id.
4. Впишите в `.env`, перезапустите сервер.

## Резервная копия базы
Команда (в обычной командной строке):
```
pg_dump -U opticlink opticlink > backup.sql
```

## API
- `GET /api/health` — проверка, что сервер и база данных живы (для мониторинга)
- `POST /api/leads` — заявка `{name, phone, company?, email?, cable?, message?}`
- `GET /api/search?q=дпс&brand=incab&application=Грунт` — поиск
- `GET /api/cable/ДПС` — данные марки
- `GET /api/admin/leads` — список заявок (авторизация)
- `GET /api/admin/export` — выгрузка в CSV

## Публикация в интернете
На хостинге с Node.js и PostgreSQL (Timeweb, Beget, Render, Railway). Многие облачные платформы дают строку `DATABASE_URL` — впишите её в переменные окружения, backend её подхватит автоматически. Дам точную инструкцию под выбранный хостинг.

## Возможные ошибки
- **`ECONNREFUSED ... 5432`** — PostgreSQL не запущен или не установлен. Проверьте службу «postgresql» в «Службах» Windows.
- **`password authentication failed`** — неверный `PGPASSWORD`/`PGUSER` в `.env`.
- **`database "opticlink" does not exist`** — не создали базу (Часть 1).
