import { useEffect, useState } from 'react';
import type { Booking } from '../../types';
import { OrderLines, type Line } from '../OrderLines';
import { Modal } from './Modal';

type Props = {
  booking: Booking; lines: Line[]; busy: boolean;
  onPay: () => void; onCancel: () => void; onExpire: () => void;
};

export function PaymentModal({ booking, lines, busy, onPay, onCancel, onExpire }: Props) {
  const [left, setLeft] = useState(() => secondsLeft(booking.expiresAt));
  useEffect(() => {
    const t = setInterval(() => {
      const s = secondsLeft(booking.expiresAt);
      setLeft(s);
      if (s === 0) onExpire(); // the server sweeper frees the seats; the UI just moves on
    }, 1000);
    return () => clearInterval(t);
  }, [booking.expiresAt]);

  return (
    <Modal title="Complete your payment" tone="wait">
      <OrderLines lines={lines} totalCents={booking.totalCents} />
      <p>Your seats are held for <strong>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</strong>.</p>
      <div className="row">
        <button className="primary" onClick={onPay} disabled={busy} autoFocus>Pay now</button>
        <button onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </Modal>
  );
}

const secondsLeft = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
