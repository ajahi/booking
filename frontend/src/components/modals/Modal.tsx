import type { ReactNode } from 'react';

// Shared overlay for payment, success and failure. Only its own buttons close it, so a held order can't be abandoned by accident.
export function Modal({ title, tone, children }: { title: string; tone: 'wait' | 'ok' | 'bad'; children: ReactNode }) {
  return (
    <div className="backdrop">
      <div className={`modal ${tone}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
