import type { ReactNode } from 'react';

// Shared overlay for payment, success and failure. Only its own buttons close it, so a held order can't be abandoned by accident.
export function Modal({ title, tone, wide, children }: { title: string; tone: 'wait' | 'ok' | 'bad'; wide?: boolean; children: ReactNode }) {
  return (
    <div className="backdrop">
      <div className={`modal ${tone} ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className="no-print">{title}</h2>
        {children}
      </div>
    </div>
  );
}
