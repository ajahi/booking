// How many Node processes serve requests. Node runs JavaScript on one thread, so one process uses one CPU core;
// several processes (the `cluster` module, see server.ts) use several cores. 1 = no cluster.
// Each process has its own database pool, so db.ts divides the connection budget by this number.
export const WORKERS = Math.max(1, Math.floor(Number(process.env.WEB_CONCURRENCY ?? 4)));
