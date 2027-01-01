/**
 * Made-up people and companies that several screens share; anything for one screen stays beside it.
 * The company isn't one of the demo's, so nobody takes an example for its real page.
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
  reference: 'FB-0142',
};

const at = (hour: number) => new Date(2026, 9, 30, hour).getTime();
export const SHIFT_ENDS = at(19);
export const NEXT_SHIFT_ENDS = at(15);
export const INSURANCE_ENDS = new Date(2027, 2, 31).getTime();
export const INSURANCE_ENDED = new Date(2026, 8, 30).getTime();
export const BADGE_ENDS = new Date(2027, 9, 2).getTime();
