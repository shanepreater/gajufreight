import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, call } from '../api/client.ts';
import {
  type Acceptance, type NewCheckpoint, type NewDelivery, type NewQuote, type NewRequest, type ShipmentSummary, type Terms, type ToSign, toSign,
} from '../api/schemas.ts';
import { TODO_PAGE } from '../ui/shipment.ts';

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
  /** `stake` is what the page said confirming costs. */
  | { kind: 'confirm'; confirmBy: number; stake: bigint }
  | { kind: 'scanIn'; body: NewCheckpoint } & Packed
  /** `proven` means the code and every package, which pays at once. */
  | { kind: 'deliver'; body: Pick<NewDelivery, 'signer' | 'packages'>; hasCode: boolean; proven: boolean; challenge: number } & Packed
);

interface Packed {
  /** What this pays, or will pay once it can no longer be challenged. */
  pays: bigint;
  /** How many packages there should be. */
  total: number;
}

/** Which words a delivery needs: it pays the rest, holds it back, or finds it all paid already. */
export const deliveryWords = (pays: bigint, proven: boolean) => (pays === 0n ? 'settled' : proven ? 'deliver' : 'held');
export const wordsFor = (step: Step) => (step.kind === 'deliver' ? deliveryWords(step.pays, step.proven) : step.kind);

/** What the signing page is opened with. It's kept in the browser's history, so a reload keeps it. */
export interface Prepared {
  step: Step;
  request: ToSign;
}

/** Sent, but not kept with the step: the browser's history would hold the customer's code and name. */
type Unkept = Pick<NewDelivery, 'note'> & { code?: string };

/** Who signs each step, and what they pay in by signing it. */
function expected(step: Step): { signer: string; amount: bigint } {
  switch (step.kind) {
    case 'accept': return { signer: step.shipment.shipper, amount: 0n };
    case 'book': return { signer: step.shipment.shipper, amount: step.terms.price };
    case 'confirm': return { signer: step.forwarder, amount: step.stake };
    case 'request':
    case 'quote':
    case 'scanIn':
    case 'deliver': return { signer: step.body.signer, amount: 0n };
  }
}

async function prepare(step: Step, unkept?: Unkept): Promise<Prepared> {
  const request = await call(
    toSign,
    step.kind === 'request' ? '/shipments' : `/shipments/${encodeURIComponent(step.shipment.id)}${step.kind === 'accept' ? '/accept' : TODO_PAGE[step.kind]}`,
    'body' in step ? { ...step.body, ...unkept } : {},
  );
  // The wallet shows only raw data, so an answer that isn't what was asked for stops here.
  // Whether the transaction itself matches the answer is #91.
  const { signer, amount } = expected(step);
  if (request.signer !== signer || request.amount !== amount) throw new ApiError('UNEXPECTED_ANSWER');
  return { step, request };
}

/** Asks for a step's transaction and opens the signing page, or keeps why it was refused. */
export function useSend({ replace = false } = {}) {
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const send = async (step: Step, unkept?: Unkept) => {
    setSending(true);
    setRefusal(null);
    try {
      await navigate('/sign', { state: await prepare(step, unkept), replace });
    } catch (error) {
      setRefusal(error as Error);
    }
    setSending(false);
  };
  return { send, sending, refusal, setRefusal };
}
