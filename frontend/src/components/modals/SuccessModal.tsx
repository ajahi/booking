import type { Booking } from '../../types';
import { OrderLines, type Line } from '../OrderLines';
import { Modal } from './Modal';

export function SuccessModal({ booking, lines, onDone }: { booking: Booking; lines: Line[]; onDone: () => void }) {
  return (
    <Modal title="Payment successful" tone="ok">
      <p>Your seats are confirmed. Order <code>{booking.id.slice(0, 8)}</code></p>
      <OrderLines lines={lines} totalCents={booking.totalCents} />
      <button className="primary" onClick={onDone} autoFocus>Done</button>
    </Modal>
  );
}
