import type { Booking } from '../../types';
import { OrderLines, type Line } from '../OrderLines';
import { Modal } from './Modal';

const REASON = {
  FAILED: { title: 'Payment cancelled', text: 'Your seats were released. You have not been charged.' },
  EXPIRED: { title: 'Your hold expired', text: 'The seats went back on sale. Please pick them again.' },
} as const;

export function FailureModal({ booking, lines, onDone }: { booking: Booking & { status: 'FAILED' | 'EXPIRED' }; lines: Line[]; onDone: () => void }) {
  const { title, text } = REASON[booking.status];
  return (
    <Modal title={title} tone="bad">
      <p>{text}</p>
      <OrderLines lines={lines} totalCents={booking.totalCents} />
      <button className="primary" onClick={onDone} autoFocus>Pick seats again</button>
    </Modal>
  );
}
