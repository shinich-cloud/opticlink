// ============================================================
//  Подключение к PostgreSQL (общий модуль)
// ============================================================
import pg from 'pg';
const { Pool } = pg;

// Приоритет: DATABASE_URL (часто даётся хостингом), иначе — отдельные PG* переменные.
export const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      // на многих облачных Postgres нужен SSL:
      ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false }
    })
  : new Pool({
      host: process.env.PGHOST || 'localhost',
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE || 'opticlink',
      user: process.env.PGUSER || 'opticlink',
      password: process.env.PGPASSWORD || ''
    });

export async function query(text, params) {
  return pool.query(text, params);
}
