import { call } from '../api/client.ts';
import { type NewRequest, type ToSign, toSign } from '../api/schemas.ts';

/** One thing to sign: what to ask the API for, and all the page needs to explain it. */
export interface Step {
  kind: 'request';
  path: string;
  body: NewRequest;
}

/** What the signing page is opened with. It's kept in the browser's history, so a reload keeps it. */
export interface Prepared {
  step: Step;
  request: ToSign;
}

export const prepare = async (step: Step): Promise<Prepared> => ({
  step,
  request: await call(toSign, step.path, step.body),
});
