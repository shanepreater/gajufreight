import { useGoods } from '../api/client.ts';
import { Fact } from '../ui/basics.tsx';

/** What only the parties see. Requested from another machine, only its hash is known here. */
export function GoodsFacts({ id }: { id: string }) {
  const { data: goods } = useGoods(id);
  if (!goods) return null;
  return (
    <>
      <Fact label="packages.title">
        {goods.packages.map((each) => <span className="block" key={each.id}><span className="mono">{each.id}</span> {each.contents}</span>)}
      </Fact>
      <Fact label="request.deliverTo">{goods.deliver_to}</Fact>
    </>
  );
}
