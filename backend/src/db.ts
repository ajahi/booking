import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

// One shared pool per process. Every server instance talks to the same Postgres,
// which is why locking lives in the database and not in Node memory.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/tickets',
});

// ORM for everyday queries. The booking hot path uses raw SQL (see bookings.ts).
export const db = drizzle(pool);
