import express from 'express';
import { eventsRouter } from './routes/events.ts';

const app = express();
app.use(express.json());

app.use('/events', eventsRouter);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`API on http://localhost:${port}`));
