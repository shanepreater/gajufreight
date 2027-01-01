/** Made-up people and companies, as in the approved designs. What someone typed stays in their language. */
export const EXAMPLE = {
  company: 'Brabant Road Haulage',
  legalName: 'Brabant Road Haulage B.V.',
  owner: 'Femke van Dijk',
  member: 'Jaap Bakker',
  person: 'Tama',
  area: 'Rotterdam, Antwerp → NL, BE',
  number: 'KvK 81234567',
  code: '7f3a…c912',
  first: 'GF-7K2M',
  second: 'GF-4Q8D',
  reference: 'FB-0142',
};

const at = (hour: number) => new Date(2026, 9, 30, hour).getTime();
export const SHIFT_ENDS = at(19);
export const NEXT_SHIFT_ENDS = at(15);
export const INSURANCE_ENDS = new Date(2027, 2, 31).getTime();
export const INSURANCE_ENDED = new Date(2026, 8, 30).getTime();
export const BADGE_ENDS = new Date(2027, 9, 2).getTime();
