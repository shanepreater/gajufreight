import { queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { mode } from '#mode';
import { companyList, feeTerms, goods, shipmentDetail, shipmentList, signingStatus } from './schemas.ts';

const REFRESH_MS = 5000;

/** Why a call failed: the API's own code, or UNREACHABLE when there was no answer from it. */
export class ApiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export async function call<T extends z.ZodType>(
  schema: T,
  path: string,
  body?: unknown,
): Promise<z.output<T>> {
  let response: Response;
  let answer: unknown;
  try {
    response = await mode.fetch(`/api${path}`, {
      signal: AbortSignal.timeout(30_000),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    answer = await response.json();
  } catch {
    throw new ApiError('UNREACHABLE');
  }
  if (!response.ok) {
    const code = (answer as { code?: unknown } | null)?.code;
    throw new ApiError(typeof code === 'string' ? code : 'UNREACHABLE');
  }
  const checked = schema.safeParse(answer);
  if (!checked.success) throw new ApiError('UNEXPECTED_ANSWER');
  return checked.data;
}

export const useCompanies = () =>
  useQuery({
    queryKey: ['companies'],
    queryFn: () => call(companyList, '/companies'),
    staleTime: Infinity,
  });

export const useShipments = () =>
  useQuery({
    queryKey: ['shipments'],
    queryFn: () => call(shipmentList, '/shipments'),
    refetchInterval: REFRESH_MS,
  });

const STALE_SECONDS = 60; // the chain is read every few seconds

/** When the chain was last read, if the API answers but has stopped reading it. */
export function useStaleSince(): number | null {
  const { data, error, dataUpdatedAt } = useShipments();
  return data && !error && data.seconds_since_read > STALE_SECONDS ? dataUpdatedAt - data.seconds_since_read * 1000 : null;
}

export const useShipment = (id: string) =>
  useQuery({
    queryKey: ['shipments', id],
    queryFn: () => call(shipmentDetail, `/shipments/${encodeURIComponent(id)}`),
    refetchInterval: REFRESH_MS,
  });

const goodsQuery = (id: string) => queryOptions({
  queryKey: ['goods', id],
  queryFn: () => call(goods, `/shipments/${encodeURIComponent(id)}/goods`),
  // Nothing changes but the customer's code, which comes with the booking.
  staleTime: ({ state: { data } }) => (data?.delivery_code ? Infinity : 0),
  refetchInterval: ({ state: { data } }) => (data && !data.delivery_code ? REFRESH_MS : false),
  // Requested on another machine, so its goods will never be known here.
  retry: (count, error) => count < 1 && !(error instanceof ApiError && error.code === 'UNKNOWN_DOCUMENT'),
});
export const useGoods = (id: string) => useQuery(goodsQuery(id));
export const useGoodsOf = (ids: string[]) => useQueries({ queries: ids.map(goodsQuery) });

/** What the forwarder's fee is worked out from. Fixed when the quote was requested. */
export const useFees = (id: string) =>
  useQuery({
    queryKey: ['fees', id],
    queryFn: () => call(feeTerms, `/shipments/${encodeURIComponent(id)}/fees`),
    staleTime: Infinity,
  });

const ENDED = new Set(['final', 'replaced', 'expired', 'rejected']);

/** Follows a signing request until nothing more can happen to it. */
export const useSigning = (id: string) =>
  useQuery({
    queryKey: ['signing', id],
    queryFn: () => call(signingStatus, `/signing-requests/${encodeURIComponent(id)}`),
    refetchInterval: ({ state: { data, error } }) => {
      const forgotten = error instanceof ApiError && error.code === 'UNKNOWN_REQUEST';
      return forgotten || ENDED.has(data?.state ?? '') ? false : 2000;
    },
  });
