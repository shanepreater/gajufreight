/** What the API sends, checked as it arrives. Its docs (/docs) explain each field. */
import { z } from 'zod';

z.config({ jitless: true }); // its faster parser is built with eval, which our policy blocks

const puck = z.string().regex(/^\d+$/).transform(BigInt); // too large for a number

const company = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  kinds: z.array(z.enum(['shipper', 'forwarder', 'port', 'delivery', 'consignee', 'arbiter'])),
  place: z.string().nullable(),
  address: z.string().nullable(),
  wallet: z.string().nullable(),
});

const terms = z.object({
  price: puck,
  schedule: z.array(z.object({ location: z.string(), pct: z.int(), paid: z.boolean() })),
  deadline: z.int(),
  attestors: z.array(z.string()),
  replace: z.tuple([z.string(), z.string()]).nullable(),
});

const offer = z.object({
  forwarder: z.string(),
  terms: terms.nullable(),
  valid_until: z.int().nullable(),
  terms_hash: z.string().nullable(),
  countered_price: puck.nullable(),
  declined: z.boolean(),
});

const consignment = z.object({
  units: z.array(
    z.object({
      count: z.int(),
      length_mm: z.int(),
      width_mm: z.int(),
      height_mm: z.int(),
      weight_g: z.int(),
    }),
  ),
  origin: z.string(),
  destination: z.string(),
  incoterm: z.string(),
  deliver_by: z.int().nullable(),
});

const dispute = z.object({
  panel: z.array(z.string()),
  quorum: z.int(),
  window: z.int(),
  fallback: z.int(),
  challenge: z.int(),
});

const money = z.object({
  price: puck,
  held: puck,
  paid: puck,
  refunded: puck,
  arbiters: puck,
  fee: puck,
});

const timelineEntry = z.object({
  event: z.string(),
  details: z.record(z.string(), z.string()),
  caller: z.string(),
  tx_hash: z.string(),
  height: z.int(),
  time: z.int(),
  final: z.boolean(),
});

const STATUSES = [
  'Requested', 'Quoted', 'Agreed', 'Withdrawn', 'Unconfirmed', 'Funded', 'InTransit', 'Delivered',
  'DisputeFlagged', 'Disputed', 'Released', 'Refunded', 'Resolved',
] as const;

const summary = z.object({
  id: z.string(),
  code: z.string(),
  escrow: z.string().nullable(),
  status: z.enum(STATUSES),
  shipper: z.string(),
  forwarder: z.string().nullable(),
  consignment,
  offers: z.array(offer),
  agreed: terms.nullable(),
  money: money.nullable(),
  settled_money: money.nullable(),
  requested_at: z.int(),
  final: z.boolean(),
  latest: timelineEntry.nullable(),
});

export const companyList = z.array(company);
export const shipmentList = z.object({
  shipments: z.array(summary),
  height: z.int(),
  read_to: z.int(),
});
export const shipmentDetail = summary.extend({ dispute, timeline: z.array(timelineEntry) });
export const goods = z.object({
  packages: z.array(z.object({ id: z.string(), contents: z.string() })),
  deliver_to: z.string(),
});
export const toSign = z.object({
  id: z.string(),
  signer: z.string(),
  link: z.string().regex(/^grids?:\/\//), // opened as a link, so nothing else will do
  amount: puck,
  network_fee: puck,
  expires_at: z.int(),
});
export const signingStatus = z.object({
  state: z.enum(['waiting', 'submitted', 'included', 'final', 'replaced', 'expired', 'rejected']),
  tx_hash: z.string().nullable(),
  height: z.int().nullable(),
  succeeded: z.boolean().nullable(),
});

export type Company = z.output<typeof company>;
export type Terms = z.output<typeof terms>;
export type Consignment = z.output<typeof consignment>;
export type Status = (typeof STATUSES)[number];
export type ShipmentSummary = z.output<typeof summary>;
export type Shipment = z.output<typeof shipmentDetail>;
export type TimelineEntry = z.output<typeof timelineEntry>;
export type ToSign = z.output<typeof toSign>;
export type SigningStatus = z.output<typeof signingStatus>;

/** What the shipper sends to ask for quotes. */
export interface NewRequest {
  signer: string;
  invited: string[];
  consignment: Consignment;
  dispute: z.output<typeof dispute>;
  goods: { packages: string[]; deliver_to: string };
}
