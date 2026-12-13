import { useEffect, useRef } from 'react';
import type { Tier } from '../types';
import { TierBlock } from './TierBlock';

type Props = {
  tiers: Tier[];
  picks: Record<number, number[]>;
  locked: boolean; // an order is open: no new picks
  onToggle: (tier: Tier, seat: number) => void;
};

export function Hall({ tiers, picks, locked, onToggle }: Props) {
  // On phones the hall is wider than the screen and scrolls sideways: start in the middle, facing the stage.
  const ref = useRef<HTMLDivElement>(null);
  const ready = tiers.length > 0;
  useEffect(() => {
    const el = ref.current;
    if (el && ready) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [ready]);
  return (
    <>
      <div className="stage">STAGE</div>
      <div ref={ref} className={`hall ${locked ? 'locked' : ''}`}>
        <div className="hall-inner">
        {/* Price order = venue order: VIP closest to the stage, GA at the back. Tiers differ by icon shape only. */}
        {[...tiers].sort((a, b) => b.priceCents - a.priceCents).map((t) => (
          <TierBlock key={t.id} tier={t} picks={locked ? [] : picks[t.id] ?? []} onToggle={(seat) => onToggle(t, seat)} />
        ))}
        </div>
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
