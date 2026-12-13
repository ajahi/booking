import { useEffect, useState } from 'react';
import { api, userId } from './api';
import type { Booking, Event, Tier } from './types';
import { Hall } from './components/Hall';
import { OrderPanel } from './components/OrderPanel';
import type { Line } from './components/OrderLines';
import { PaymentModal } from './components/modals/PaymentModal';
import { SuccessModal } from './components/modals/SuccessModal';
import { FailureModal } from './components/modals/FailureModal';

const EVENT_ID = 1; // single seeded event; a real app would list events

export default function App() {
  const [event, setEvent] = useState<Event>();
  const [tiers, setTiers] = useState<Tier[]>([]);
  // Exact seats the user clicked, per tier (seat number within the tier). One click = one seat.
  const [picks, setPicks] = useState<Record<number, number[]>>({});
  const [booking, setBooking] = useState<Booking>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // One key per "purchase intent": a double-click or network retry re-sends the SAME key, so the
  // server returns the same booking instead of creating a second one. Reset when the cart changes.
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  // `fresh` skips the edge cache (nginx/CDN may hold the seat map for up to 1 s), so buyers see their own change at once.
  const loadTiers = (fresh = false) =>
    api<Tier[]>(`/events/${EVENT_ID}/tiers${fresh ? `?fresh=${Date.now()}` : ''}`).then(setTiers).catch((e) => setError(e.message));

  useEffect(() => {
    api<Event>(`/events/${EVENT_ID}`).then(setEvent).catch((e) => setError(e.message));
    loadTiers();
    const t = setInterval(() => loadTiers(), 5000); // keep availability fresh (cacheable)
    return () => clearInterval(t);
  }, []);

  // If someone else takes a seat you picked, drop it from your selection.
  useEffect(() => {
    if (booking) return;
    setPicks((p) => {
      let changed = false;
      const next: Record<number, number[]> = {};
      for (const t of tiers) {
        const gone = new Set([...t.takenSeats, ...t.heldSeats]);
        const keep = (p[t.id] ?? []).filter((s) => !gone.has(s));
        if (keep.length !== (p[t.id] ?? []).length) changed = true;
        next[t.id] = keep;
      }
      return changed ? next : p;
    });
  }, [tiers, booking]);

  const toggle = (t: Tier, seat: number) => {
    setPicks((p) => {
      const cur = p[t.id] ?? [];
      const next = cur.includes(seat) ? cur.filter((x) => x !== seat) : cur.length < t.remaining ? [...cur, seat] : cur;
      return { ...p, [t.id]: next };
    });
    setIdemKey(crypto.randomUUID());
  };

  const items = tiers.filter((t) => picks[t.id]?.length).map((t) => ({ tierId: t.id, seats: picks[t.id] }));
  const pickedLines: Line[] = tiers.filter((t) => picks[t.id]?.length)
    .map((t) => ({ tierName: t.name, quantity: picks[t.id].length, unitPriceCents: t.priceCents }));
  const pickedTotal = pickedLines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
  // Once an order exists, show what the server recorded.
  const bookedLines: Line[] = (booking?.items ?? []).map((i) => ({
    tierName: tiers.find((t) => t.id === i.tierId)?.name ?? `Tier ${i.tierId}`, quantity: i.quantity, unitPriceCents: i.unitPriceCents,
  }));

  async function run(fn: () => Promise<Booking>) {
    setBusy(true); setError('');
    try { setBooking(await fn()); } catch (e) { setError((e as Error).message); }
    setBusy(false);
    loadTiers(true);
  }

  const reserve = () => run(() => api<Booking>('/bookings', { userId, idempotencyKey: idemKey, eventId: EVENT_ID, items }));
  const pay = (succeed: boolean) => run(() => api<Booking>(`/bookings/${booking!.id}/pay`, { succeed }));
  const startOver = () => { setBooking(undefined); setPicks({}); setError(''); setIdemKey(crypto.randomUUID()); };

  return (
    <main>
      <header>
        <h1>{event?.name ?? 'Loading…'}</h1>
        {event && <p className="muted">{new Date(event.startsAt).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })} · all prices in USD</p>}
      </header>
      {error && <p className="error banner" role="alert">{error}</p>}

      <div className="layout">
        <div><Hall tiers={tiers} picks={picks} locked={!!booking} onToggle={toggle} /></div>
        <aside className="panel">
          <OrderPanel lines={booking ? bookedLines : pickedLines} totalCents={booking ? booking.totalCents : pickedTotal}
            busy={busy} disabled={!!booking} onReserve={reserve} />
        </aside>
      </div>

      {booking?.status === 'PENDING' && (
        <PaymentModal booking={booking} lines={bookedLines} busy={busy}
          onPay={() => pay(true)} onCancel={() => pay(false)} onExpire={() => setBooking({ ...booking, status: 'EXPIRED' })} />
      )}
      {booking?.status === 'CONFIRMED' && <SuccessModal booking={booking} onDone={startOver} />}
      {(booking?.status === 'FAILED' || booking?.status === 'EXPIRED') && (
        <FailureModal booking={booking as Booking & { status: 'FAILED' | 'EXPIRED' }} lines={bookedLines} onDone={startOver} />
      )}
    </main>
  );
}
