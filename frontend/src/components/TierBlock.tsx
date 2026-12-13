import { usd } from '../api';
import type { Tier } from '../types';
import { seatFor } from './seats';
import type { SeatState } from './seats/Seat';

// Hall layout: rows per tier, front to back. Row r holds 14 + 2r seats, so the hall fans out like a real one.
// Every icon is one real seat: VIP 3 rows = 48 seats, Front Row 4 rows = 92, GA 6 rows = 198 (the seeded capacities).
export const ROWS: Record<string, number> = { VIP: 3, 'Front Row': 4, GA: 6 };
const seatsInRow = (r: number) => 14 + 2 * r;

type Props = { tier: Tier; firstRow: number; picks: number[]; onToggle: (seat: number) => void };

export function TierBlock({ tier, firstRow, picks, onToggle }: Props) {
  const Seat = seatFor(tier.name);
  const rows = Array.from({ length: ROWS[tier.name] ?? 3 }, (_, i) => seatsInRow(firstRow + i));
  const taken = new Set(tier.takenSeats), held = new Set(tier.heldSeats);
  const price = usd(tier.priceCents);
  const tip: Record<SeatState, string> = {
    avail: `${tier.name} · ${price} · Available (${tier.remaining} of ${tier.capacity} left)`,
    held: `${tier.name} · ${price} · On hold (reserved by a buyer, may free up)`,
    taken: `${tier.name} · ${price} · Taken`,
    mine: `${tier.name} · ${price} · Your pick (${picks.length} selected in ${tier.name})`,
  };

  let i = 0;
  return (
    <section className="tier">
      {rows.map((n, r) => (
        <div className="seat-row" key={r}>
          {Array.from({ length: n }, (_, c) => {
            const seat = i++;
            const x = n > 1 ? (c / (n - 1)) * 2 - 1 : 0; // -1 (left edge) .. 1 (right edge)
            const base: SeatState = taken.has(seat) ? 'taken' : held.has(seat) ? 'held' : 'avail';
            const state: SeatState = base === 'avail' && picks.includes(seat) ? 'mine' : base; // your pick shows as "holding"
            return (
              <Seat key={c} state={state} tip={tip[state]} aisle={c === n / 2}
                style={{ transform: `translateY(${(-x * x * 14).toFixed(1)}px)` }} // curve the row around the stage
                onClick={() => onToggle(seat)} />
            );
          })}
        </div>
      ))}
    </section>
  );
}
