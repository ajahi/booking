import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

// One shared pool per process. Every server instance talks to the same Postgres,
// which is why locking lives in the database and not in Node memory.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/tickets',
  // node-postgres defaults to 10, which the load test saturated. Postgres allows 100 in total, so keep room for
  // several API instances: instances x max must stay under max_connections (or put PgBouncer in front).
  max: Number(process.env.PG_POOL_MAX ?? 30),
});

// ORM for everyday queries. The booking hot path uses raw SQL (see bookings.ts).
export const db = drizzle(pool);
