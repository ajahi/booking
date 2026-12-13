import type { CSSProperties, ReactNode } from 'react';

export type SeatState = 'avail' | 'mine' | 'held' | 'taken';

// What every tier-specific seat receives from the hall.
export type SeatProps = {
  state: SeatState;
  tip: string; // hover tooltip: tier, price, availability
  aisle: boolean;
  style: CSSProperties;
  onClick: () => void;
};

// The clickable square shared by all seat types. Taken and held seats can't be clicked.
export function SeatButton({ state, tip, aisle, style, onClick, children }: SeatProps & { children: ReactNode }) {
  return (
    <button className={`seat ${state} ${aisle ? 'aisle' : ''}`} disabled={state === 'taken' || state === 'held'}
      data-tip={tip} aria-label={tip} style={style} onClick={onClick}>
      {children}
    </button>
  );
}

// Draws either your own icon file (tinted by CSS, single-colour works best) or the built-in SVG shapes.
export function Glyph({ file, children }: { file: string; children: ReactNode }) {
  if (file) return <span className="icon-mask" style={{ maskImage: `url(${file})`, WebkitMaskImage: `url(${file})` }} />;
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{children}</svg>;
}
