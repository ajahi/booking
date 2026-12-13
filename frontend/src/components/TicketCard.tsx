import { usd } from '../api';
import type { Ticket } from '../types';

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' });

// One printable ticket: event, seat position and tier, price, and the payment it was bought with.
export function TicketCard({ data, index }: { data: Ticket; index: number }) {
  const t = data.tickets[index];
  return (
    <article className="ticket">
      <div className="ticket-head">{data.event.name}</div>
      <div className="ticket-body">
        <dl>
          <dt>Event ID</dt><dd>{data.event.id}</dd>
          <dt>Date</dt><dd>{when(data.event.startsAt)}</dd>
          <dt>Tier</dt><dd>{t.tier}</dd>
          <dt>Ticket price</dt><dd>{usd(t.priceCents)}</dd>
          <dt>Order</dt><dd>{data.bookingId.slice(0, 8)}</dd>
        </dl>
        <div className="ticket-seat"><small>SEAT</small><strong>{t.label}</strong><span>{t.tier}</span></div>
      </div>
      <div className="ticket-foot">
        Payment: {data.payment.status} · {data.payment.method} · order total {usd(data.payment.totalCents)} · {when(data.payment.paidAt)}
        <br />Ticket {index + 1} of {data.tickets.length}
      </div>
    </article>
  );
}
