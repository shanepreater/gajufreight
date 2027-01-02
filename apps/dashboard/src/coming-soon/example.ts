/**
 * Made-up people and companies that several screens share; anything for one screen stays beside it.
 * None of them is one of the demo's, so nobody takes an example for its real page.
 */
export const EXAMPLE = {
  company: 'Kempen Cargo',
  legalName: 'Kempen Cargo B.V.',
  number: 'KvK 70551298',
  area: 'Rotterdam, Antwerp → NL, BE',
  owner: 'Femke van Dijk',
  member: 'Jaap Bakker',
  handler: 'Tama',
  proofNumber: 'NL · KvK 70551298',
  proofCode: '7f3a…c912',
  firstShipment: 'GF-7K2M',
  secondShipment: 'GF-4Q8D',
  thirdShipment: 'GF-9T3W',
  reference: 'FB-0142',
  shipper: 'Kowhai Lamps',
  forwarder: 'Halden Forwarding',
  receiver: 'Vosmeer Wonen',
  port: 'Noordkade Port Services',
};

const at = (hour: number) => new Date(2026, 9, 30, hour).getTime();
export const SHIFT_ENDS = at(19);
export const NEXT_SHIFT_ENDS = at(15);
export const INSURANCE_ENDS = new Date(2027, 2, 31).getTime();
export const INSURANCE_ENDED = new Date(2026, 8, 30).getTime();
export const BADGE_ENDS = new Date(2027, 9, 2).getTime();

/** The shipment that the labels, charges and dispute are about; the refund's took the same route. */
export const ROUTE = { from: 'CNNGB', by: 'NLRTM', to: 'NLTLB' } as const;
export const PACKAGES = [
  { id: 'GF-7K2M-P1', contents: 'Table lamps', check: '7K4Q' },
  { id: 'GF-7K2M-P2', contents: 'Kitchenware', check: 'M2VD' },
  { id: 'GF-7K2M-P3', contents: 'Textiles', check: 'Q9TB' },
] as const;
export const AT_ORIGIN = new Date(2026, 9, 1, 16, 40).getTime();
export const AT_PORT = new Date(2026, 9, 28, 7, 55).getTime();

export const gajus = (whole: number) => BigInt(whole) * 10n ** 18n;
export const PAID = gajus(2_100);
export const HELD = gajus(900);
