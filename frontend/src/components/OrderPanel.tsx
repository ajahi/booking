import { OrderLines, type Line } from './OrderLines';

type Props = { lines: Line[]; totalCents: number; busy: boolean; disabled: boolean; onReserve: () => void };

// Right-hand panel: what you've picked so far, and the Reserve button that opens the payment modal.
export function OrderPanel({ lines, totalCents, busy, disabled, onReserve }: Props) {
  return (
    <section className="card">
      <h2>Your order</h2>
      {lines.length === 0 ? <p className="muted">Pick seats on the map to get started.</p> : <OrderLines lines={lines} totalCents={totalCents} />}
      <button className="primary wide" onClick={onReserve} disabled={busy || disabled || lines.length === 0}>
        {busy ? 'Reserving…' : 'Reserve seats'}
      </button>
    </section>
  );
}
