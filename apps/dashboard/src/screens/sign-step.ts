import { useState } from 'react';
import { useNavigate } from 'react-router';
import { call } from '../api/client.ts';
import {
  type Acceptance, type NewQuote, type NewRequest, type ShipmentSummary, type Terms, type ToSign, toSign,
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
);

/** What the signing page is opened with. It's kept in the browser's history, so a reload keeps it. */
export interface Prepared {
  step: Step;
  request: ToSign;
}

const prepare = async (step: Step): Promise<Prepared> => ({
  step,
  request: await call(
    toSign,
    step.kind === 'request' ? '/shipments' : `/shipments/${encodeURIComponent(step.shipment.id)}/${step.kind}`,
    'body' in step ? step.body : {},
  ),
});

/** Asks for a step's transaction and opens the signing page, or keeps why it was refused. */
export function useSend({ replace = false } = {}) {
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const send = async (step: Step) => {
    setSending(true);
    setRefusal(null);
    try {
      await navigate('/sign', { state: await prepare(step), replace });
    } catch (error) {
      setRefusal(error as Error);
    }
    setSending(false);
  };
  return { send, sending, refusal, setRefusal };
}
