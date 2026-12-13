import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { WORKERS } from './workers.ts';

// One shared pool per process. Every server instance talks to the same Postgres,
// which is why locking lives in the database and not in Node memory.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/tickets',
  // node-postgres defaults to 10, which the load test saturated. Postgres allows 100 connections in total, so the
  // budget of 80 is split between the worker processes (20 are left for migrations, admin and other API instances).
  // Across several containers: containers x workers x max must stay under max_connections (or put PgBouncer in front).
  max: Number(process.env.PG_POOL_MAX ?? Math.max(5, Math.floor(80 / WORKERS))),
});

// ORM for everyday queries. The booking hot path uses raw SQL (see bookings.ts).
export const db = drizzle(pool);
