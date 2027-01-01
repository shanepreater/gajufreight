import type { ReactNode } from 'react';
import { type MessageId, useText } from './language.tsx';

/** A cell that carries its column's name, for phones, where each row becomes a list. */
export function Cell({ label, children }: { label: MessageId; children: ReactNode }) {
  const text = useText();
  return <td data-label={text(label)}><div>{children}</div></td>;
}
