import type { Offer, Shipment } from '../api/schemas.ts';
import { useShipments } from '../api/client.ts';
import { useSend } from './sign-step.ts';
import { Badge, type BadgeTone, Fact, Help, Icon, Refusal, Tile } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { timeOfHeight, useFormat } from '../ui/format.ts';
import { type MessageId, T, useText } from '../ui/language.tsx';
import { daysEarly, openOffers } from '../ui/shipment.ts';
import { BlockTime, Confirmers, PaidWhen, Swap } from '../ui/terms.tsx';

/** Every offer side by side for the shipper. A forwarder sees only its own (HLD §6.8), though all are public on-chain. */
export function Quotes({ shipment }: { shipment: Shipment }) {
  const { me, nameOf } = useCast();
  const { list } = useFormat();
  const { send, sending, refusal } = useSend();
  const isShipper = me.role === 'shipper';
  const mine = shipment.offers.filter(({ forwarder }) => isShipper || forwarder === me.wallet);
  // Side by side, the ones that can be compared come first.
  const answered = mine.filter(({ terms, declined }) => terms !== null || declined);
  const waiting = mine.filter((offer) => !answered.includes(offer)).map(({ forwarder }) => nameOf(forwarder));
  if (shipment.status === 'Withdrawn') return null;
  return (
    <section className="stack" aria-labelledby="quotes">
      <h2 className="m-0" id="quotes"><T id="quotes.title" /></h2>
      {refusal && <Refusal error={refusal} />}
      {answered.length > 0 && (
        <div className="grid items-start">
          {answered.map((offer) => (
            <OfferCard key={offer.forwarder} offer={offer} shipment={shipment} sending={sending}
              accept={isShipper ? (terms, hash) => void send({
                kind: 'accept', shipment, forwarder: offer.forwarder, terms, body: { forwarder: offer.forwarder, terms_hash: hash },
              }) : undefined} />
          ))}
        </div>
      )}
      {isShipper && waiting.length > 0 && (
        <div className="card row flex-nowrap items-start">
          <Tile name="clock" tone="info" />
          <div>
            <strong><T id="quotes.waitingFor" values={{ companies: list(waiting) }} /></strong>
            <p className="muted m-0"><T id="quotes.waitingText" /></p>
          </div>
        </div>
      )}
      {isShipper && answered.length > 0 && (
        <div className="muted">
          <T id="quotes.all" />
          <Help id="h-fee" title="quotes.help">
            <p><T id="quotes.help.network" /></p>
            <p><T id="quotes.help.fee" /></p>
          </Help>
        </div>
      )}
    </section>
  );
}

interface OfferCardProps {
  offer: Offer;
  shipment: Shipment;
  sending: boolean;
  accept?: ((terms: NonNullable<Offer['terms']>, hash: string) => void) | undefined;
}

function OfferCard({ offer, shipment, sending, accept }: OfferCardProps) {
  const { nameOf } = useCast();
  const { gaju, deadline } = useFormat();
  const text = useText();
  const height = useShipments().data?.height;
  const { forwarder, terms, terms_hash: hash, valid_until: until, countered_price: asked } = offer;
  const isOpen = height !== undefined && openOffers(shipment, height).includes(offer);
  const [tone, state]: [BadgeTone, MessageId] =
    offer.declined ? ['', 'quotes.declined']
      : asked !== null ? ['pending', 'quotes.countered']
        : height !== undefined && !isOpen ? ['warn', 'quotes.expired'] : ['ok', 'quotes.open'];
  const early = terms ? daysEarly(terms, shipment.consignment) : 0;
  const name = nameOf(forwarder);
  return (
    <article className="card stack" aria-label={text('quotes.from', { company: name })}>
      <div className="row spread">
        <h3 className="m-0 text-lg">{name}</h3>
        <Badge tone={tone}><T id={state} values={{ amount: asked === null ? '' : gaju(asked) }} /></Badge>
      </div>
      {terms && !offer.declined && (
        <>
          <p className="figure">{gaju(terms.price)}</p>
          <dl className="facts">
            <Fact label="terms.paidWhen"><PaidWhen terms={terms} /></Fact>
            <Fact label="terms.deliverBy">
              <BlockTime height={terms.deadline} />
              {early > 0 && <small><T id="terms.early" values={{ days: early }} /></small>}
            </Fact>
            <Fact label="terms.confirmers"><Confirmers wallets={terms.attestors} /></Fact>
            <Swap terms={terms} />
            {until !== null && height !== undefined && (
              <Fact label="terms.validUntil"><T id="terms.about" values={{ time: deadline(timeOfHeight(until, height)) }} /></Fact>
            )}
          </dl>
          {accept && isOpen && hash && (
            <button className="btn primary" type="button" disabled={sending} onClick={() => accept(terms, hash)}>
              {sending ? <T id="sign.preparing" /> : <><Icon name="check" /> <T id="quotes.accept" values={{ price: gaju(terms.price) }} /></>}
            </button>
          )}
          {!accept && isOpen && <p className="muted m-0"><T id="quotes.sent" values={{ shipper: nameOf(shipment.shipper) }} /></p>}
        </>
      )}
    </article>
  );
}
