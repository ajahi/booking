import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { Booking, Ticket } from '../../types';
import { TicketCard } from '../TicketCard';
import { Modal } from './Modal';

export function SuccessModal({ booking, onDone }: { booking: Booking; onDone: () => void }) {
  const [ticket, setTicket] = useState<Ticket>();
  const [error, setError] = useState('');
  useEffect(() => {
    api<Ticket>(`/bookings/${booking.id}/ticket`).then(setTicket).catch((e) => setError(e.message));
  }, [booking.id]);

  return (
    <Modal title="Payment successful" tone="ok" wide>
      <p className="no-print">Your seats are confirmed. Here {ticket && ticket.tickets.length > 1 ? 'are your tickets' : 'is your ticket'}.</p>
      {error && <p className="error">{error}</p>}
      {/* Everything inside .print-area is what the browser prints. */}
      <div className="print-area">
        {ticket?.tickets.map((_, i) => <TicketCard key={i} data={ticket} index={i} />)}
      </div>
      <div className="row no-print">
        <button onClick={() => window.print()} disabled={!ticket}>Print</button>
        <a className="button" href={`/bookings/${booking.id}/ticket.pdf`} download>Download PDF</a>
        <button className="primary" onClick={onDone} autoFocus>Done</button>
      </div>
    </Modal>
  );
}
