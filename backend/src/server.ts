import cluster from 'node:cluster';
import express from 'express';
import { eventsRouter } from './routes/events.ts';
import { bookingsRouter, expireStaleBookings } from './routes/bookings.ts';
import { WORKERS } from './workers.ts';

const port = Number(process.env.PORT ?? 3000);

function serve() {
  const app = express();
  app.use(express.json());
  app.use('/events', eventsRouter);
  app.use('/bookings', bookingsRouter);

  const server = app.listen(port, () => console.log(`worker ${process.pid} on http://localhost:${port}`));
  // nginx reuses connections for up to 60 s. Node's default (5 s) would close them first and cause random 502s,
  // so keep ours longer than nginx's. headersTimeout must be larger than keepAliveTimeout.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

if (WORKERS === 1) {
  serve();
  setInterval(() => expireStaleBookings().catch(console.error), 10_000);
} else if (cluster.isPrimary) {
  // The primary does no request handling. It starts the workers (they all share the one port, and the OS spreads
  // connections between them), restarts any that crash, and runs the expiry sweeper once instead of once per worker.
  console.log(`primary ${process.pid}: starting ${WORKERS} workers`);
  for (let i = 0; i < WORKERS; i++) cluster.fork();

  cluster.on('exit', (worker, code) => {
    console.error(`worker ${worker.process.pid} exited (code ${code}), starting a new one`);
    setTimeout(() => cluster.fork(), 1000);
  });

  const broadcast = (msg: { type: string }) => Object.values(cluster.workers ?? {}).forEach((w) => w?.send(msg));
  // A worker changed seats: tell all workers to drop their cached seat map.
  cluster.on('message', (_worker, msg) => { if (msg?.type === 'invalidate-tiers') broadcast(msg); });

  setInterval(() => {
    expireStaleBookings().then((n) => { if (n) broadcast({ type: 'invalidate-tiers' }); }).catch(console.error);
  }, 10_000);
} else {
  serve();
}
