import { useGoods } from '../api/client.ts';
import { Icon } from '../ui/basics.tsx';
import { T } from '../ui/language.tsx';

export function Packages({ id }: { id: string }) {
  const { data: goods } = useGoods(id);
  if (!goods) return null; // requested somewhere else, so only its hash is known here
  return (
    <section className="card" aria-labelledby="packages">
      <h2 id="packages"><T id="packages.title" /></h2>
      <ul className="scan-list">
        {goods.packages.map((each) => (
          <li key={each.id}>
            <Icon name="box" />
            <span className="grow"><strong className="mono">{each.id}</strong><br />{each.contents}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm"><T id="packages.deliverTo" values={{ address: goods.deliver_to }} /></p>
    </section>
  );
}
