import express from 'express';
import { eventsRouter } from './routes/events.ts';
import { bookingsRouter, expireStaleBookings } from './routes/bookings.ts';

const app = express();
app.use(express.json());

app.use('/events', eventsRouter);
app.use('/bookings', bookingsRouter);

setInterval(() => expireStaleBookings().catch(console.error), 10_000);

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => console.log(`API on http://localhost:${port}`));
// nginx reuses connections for up to 60 s. Node's default (5 s) would close them first and cause random 502s,
// so keep ours longer than nginx's. headersTimeout must be larger than keepAliveTimeout.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
