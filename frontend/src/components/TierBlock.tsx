import { usd } from '../api';
import type { Tier } from '../types';
import { seatFor } from './seats';
import type { SeatState } from './seats/Seat';

type Props = { tier: Tier; picks: number[]; onToggle: (seat: number) => void };

// Every icon is one real seat. The rows (how many seats in each) come from the server, so the hall layout lives in one place.
export function TierBlock({ tier, picks, onToggle }: Props) {
  const Seat = seatFor(tier.name);
  const rows = tier.rowSizes;
  const taken = new Set(tier.takenSeats), held = new Set(tier.heldSeats);
  const price = usd(tier.priceCents);
  const status: Record<SeatState, string> = {
    avail: `Available (${tier.remaining} of ${tier.capacity} left)`,
    held: 'On hold (reserved by a buyer, may free up)',
    taken: 'Taken',
    mine: `Your pick (${picks.length} selected in ${tier.name})`,
  };
  const tip = (state: SeatState, seat: number) => `${tier.name} · Seat ${tier.labels[seat] ?? seat + 1} · ${price} · ${status[state]}`;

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
              <Seat key={c} state={state} tip={tip(state, seat)} aisle={c === n / 2}
                style={{ transform: `translateY(calc(var(--s) * ${(-x * x * 0.7).toFixed(3)}))` }} // curve the row around the stage; scales with seat size
                onClick={() => onToggle(seat)} />
            );
          })}
        </div>
      ))}
    </section>
  );
}
