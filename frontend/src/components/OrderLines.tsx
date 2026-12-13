import { usd } from '../api';
import { TierIcon } from './seats';

export type Line = { tierName: string; quantity: number; unitPriceCents: number };

// "2 × VIP  $200.00" rows, shared by the order panel and all three modals.
export function OrderLines({ lines, totalCents }: { lines: Line[]; totalCents: number }) {
  return (
    <>
      <ul className="lines">
        {lines.map((l) => (
          <li key={l.tierName}>
            <span className="mini"><TierIcon tier={l.tierName} /></span>
            <span>{l.quantity} × {l.tierName}</span>
            <span className="muted">{usd(l.quantity * l.unitPriceCents)}</span>
          </li>
        ))}
      </ul>
      <p className="total">Total {usd(totalCents)}</p>
    </>
  );
}
