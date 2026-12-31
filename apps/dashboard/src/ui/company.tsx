import { type ReactNode, createContext, use, useState } from 'react';
import { useCompanies } from '../api/client.ts';
import type { Company } from '../api/schemas.ts';
import { Loading, Problem } from './basics.tsx';
import { type MessageId, knownMessage } from './language.tsx';
import { shortAddress } from './format.ts';

/** The companies with screens so far. */
const ROLES = ['shipper', 'forwarder', 'port', 'delivery', 'consignee'] as const;
export type Role = (typeof ROLES)[number];
export type Player = Company & { wallet: string; role: Role };

interface Cast {
  me: Player;
  players: Player[];
  companies: Company[];
  become: (id: string) => void;
  /** A company's name, or its shortened address if we don't know it. */
  nameOf: (wallet: string) => string;
}

const STORED = 'gf-company'; // for this tab only, so two tabs can be two companies
const CastContext = createContext<Cast | null>(null);

export const placeId = (code: string): MessageId => knownMessage(`place.${code}`, 'place.other');

function playersIn(companies: Company[]): Player[] {
  return companies.flatMap((company) => {
    const role = ROLES.find((known) => company.kinds.includes(known));
    return role && company.wallet ? [{ ...company, wallet: company.wallet, role }] : [];
  });
}

/** Stands in for sign-in: the demo lets anyone act as any company. */
export function CastProvider({ children }: { children: ReactNode }) {
  const { data: companies, error, refetch } = useCompanies();
  const [chosen, setChosen] = useState(() => sessionStorage.getItem(STORED));
  if (!companies) {
    return error ? <Problem error={error} retry={() => void refetch()} /> : <Loading id="loading.app" />;
  }
  const players = playersIn(companies);
  const me = players.find(({ id }) => id === chosen) ?? players.find(({ role }) => role === 'shipper');
  if (!me) return <Problem error={new Error('NO_COMPANIES')} retry={() => void refetch()} />;
  const names = new Map(companies.map(({ wallet, name }) => [wallet, name]));
  const cast: Cast = {
    me,
    players,
    companies,
    become: (id) => {
      sessionStorage.setItem(STORED, id);
      setChosen(id);
    },
    nameOf: (wallet) => names.get(wallet) ?? shortAddress(wallet),
  };
  return <CastContext value={cast}>{children}</CastContext>;
}

export function useCast(): Cast {
  const cast = use(CastContext);
  if (!cast) throw new Error('useCast outside CastProvider');
  return cast;
}
