// one query() for both: Neon/Postgres if DATABASE_URL is set, else a local PGlite folder
let client;
if (process.env.DATABASE_URL) {
  const { default: pg } = await import('pg');
  client = new pg.Pool({ connectionString: process.env.DATABASE_URL });
} else {
  const { PGlite } = await import('@electric-sql/pglite');
  client = new PGlite(process.env.PGLITE_DIR || './.pgdata');
}
export const query = async (sql, params = []) => (await client.query(sql, params)).rows;
export const close = () => (client.end ? client.end() : client.close());

const tables = [
  `create table if not exists users (id serial primary key, email text unique not null, password_hash text, profile jsonb not null)`,
  `create table if not exists tokens (hash text primary key, user_id int references users(id), expires_at timestamptz not null)`,
  `create table if not exists restaurants (id text primary key, data jsonb not null)`,
  `create table if not exists dishes (id text primary key, restaurant_id text references restaurants(id), data jsonb not null)`,
  `create table if not exists carts (user_id int primary key references users(id), data jsonb not null)`,
  `create table if not exists confirmations (id text primary key, user_id int references users(id), cart_hash text not null, total int not null, expires_at timestamptz not null, used boolean default false)`,
  `create table if not exists orders (id text primary key, user_id int references users(id), data jsonb not null, cancelled boolean default false, created_at timestamptz default now())`,
];
for (const t of tables) await query(t);
