import type { Tier } from '../types';
import { ROWS, TierBlock } from './TierBlock';

type Props = {
  tiers: Tier[];
  picks: Record<number, number[]>;
  locked: boolean; // an order is open: no new picks
  onToggle: (tier: Tier, seat: number) => void;
};

export function Hall({ tiers, picks, locked, onToggle }: Props) {
  let row = 0;
  return (
    <>
      <div className="stage">STAGE</div>
      <div className={`hall ${locked ? 'locked' : ''}`}>
        {/* Price order = venue order: VIP closest to the stage, GA at the back. Tiers differ by icon shape only. */}
        {[...tiers].sort((a, b) => b.priceCents - a.priceCents).map((t) => {
          const first = row;
          row += ROWS[t.name] ?? 3;
          return <TierBlock key={t.id} tier={t} firstRow={first} picks={locked ? [] : picks[t.id] ?? []} onToggle={(seat) => onToggle(t, seat)} />;
        })}
      </div>
      <div className="legend">
        <span><i className="dot avail" /> Available</span>
        <span><i className="dot held" /> Holding</span>
        <span><i className="dot taken" /> Taken</span>
      </div>
      <p className="muted hint">Hover a seat for details. Click a green seat to pick it, click a yellow one of yours to drop it.</p>
    </>
  );
}
