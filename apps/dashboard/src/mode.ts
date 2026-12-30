import type { ComponentType } from 'react';
import type { ToSign } from './api/schemas.ts';

/** What differs between the live app and practice mode. The build picks one (`#mode`). */
export interface Mode {
  practice: boolean;
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Always in view: which mode this is. */
  Banner: ComponentType;
  /** How the person answers a signing request. */
  Wallet: ComponentType<{ request: ToSign }>;
  /** Changes the messages before they're shown, for testing. */
  adjust?: (messages: Record<string, string>) => Record<string, string>;
}
