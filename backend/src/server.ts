import express from 'express';
import { eventsRouter } from './routes/events.ts';
import { bookingsRouter, expireStaleBookings } from './routes/bookings.ts';

const app = express();
app.use(express.json());

app.use('/events', eventsRouter);
app.use('/bookings', bookingsRouter);

setInterval(() => expireStaleBookings().catch(console.error), 30_000);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`API on http://localhost:${port}`));
