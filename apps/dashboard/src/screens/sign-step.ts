import { useState } from 'react';
import { useNavigate } from 'react-router';
import { call } from '../api/client.ts';
import {
  type Acceptance, type NewCheckpoint, type NewDelivery, type NewQuote, type NewRequest, type ShipmentSummary, type Terms, type ToSign, toSign,
} from '../api/schemas.ts';

/** One thing to sign: what to ask the API for, and all the page needs to explain it. */
export type Step = { kind: 'request'; body: NewRequest } | DealStep;

/** A step on a shipment that already exists. */
export type DealStep = {
  shipment: ShipmentSummary;
  forwarder: string;
  /** Exactly what is offered or agreed, as the person saw it. */
  terms: Terms;
} & (
  | { kind: 'quote'; body: NewQuote }
  | { kind: 'accept'; body: Acceptance }
  | { kind: 'book' }
  | { kind: 'confirm'; confirmBy: number }
  | { kind: 'scanIn'; body: NewCheckpoint } & Packed
  /** `proven` means the code and every package, which pays at once. */
  | { kind: 'deliver'; body: NewDelivery; hasCode: boolean; proven: boolean; challenge: number } & Packed
);

interface Packed {
  /** What this pays, or will pay once it can no longer be challenged. */
  pays: bigint;
  /** How many packages there should be. */
  total: number;
}

/** Which words a step uses: a delivery that isn't proven reads quite differently. */
export const wordsFor = (step: Step) => (step.kind === 'deliver' && !step.proven ? 'held' : step.kind);

/** What the signing page is opened with. It's kept in the browser's history, so a reload keeps it. */
export interface Prepared {
  step: Step;
  request: ToSign;
}

/** The customer's code is sent but not kept with the step: the browser's history would hold it. */
const prepare = async (step: Step, code?: string): Promise<Prepared> => ({
  step,
  request: await call(
    toSign,
    step.kind === 'request' ? '/shipments' : `/shipments/${encodeURIComponent(step.shipment.id)}/${step.kind === 'scanIn' ? 'scan-in' : step.kind}`,
    'body' in step ? { ...step.body, ...(code !== undefined && { code }) } : {},
  ),
});

/** Asks for a step's transaction and opens the signing page, or keeps why it was refused. */
export function useSend({ replace = false } = {}) {
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const send = async (step: Step, code?: string) => {
    setSending(true);
    setRefusal(null);
    try {
      await navigate('/sign', { state: await prepare(step, code), replace });
    } catch (error) {
      setRefusal(error as Error);
    }
    setSending(false);
  };
  return { send, sending, refusal, setRefusal };
}
