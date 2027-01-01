import { Link, useParams } from 'react-router';
import { useShipment, useShipments } from '../api/client.ts';
import { Loading, OutOfDate, Problem } from '../ui/basics.tsx';
import { useCast } from '../ui/company.tsx';
import { useFormat } from '../ui/format.ts';
import { T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';
import { type Todo, todo } from '../ui/shipment.ts';
import { Book, Confirm } from './booking.tsx';
import { Deliver, ScanIn } from './moving.tsx';
import { QuoteFormPage } from './quote-form.tsx';

/** A step on a shipment. It opens only for the company whose turn it is. */
export function StepPage({ step }: { step: Exclude<Todo, 'quotesIn'> }) {
  const { id = '' } = useParams();
  const { me } = useCast();
  const text = useText();
  const format = useFormat();
  const { data: shipment, error, refetch, dataUpdatedAt } = useShipment(id);
  const list = useShipments();
  const height = list.data?.height;
  if (!shipment || height === undefined) {
    const problem = error ?? list.error;
    const retry = () => { void refetch(); void list.refetch(); };
    return (
      <>
        <PageHead title={text('shipment.title')} back />
        {problem ? <Problem error={problem} retry={retry} /> : <Loading id="loading.shipment" />}
      </>
    );
  }
  if (todo(shipment, me, height) !== step) {
    return (
      <>
        <PageHead title={shipment.code} back />
        <div className="alert info" role="status">
          <p className="grow"><T id="step.notNow" values={{ company: me.name }} /></p>
          <Link className="btn" to={`/shipments/${id}`}><T id="action.view" /></Link>
        </div>
      </>
    );
  }
  const terms = shipment.agreed;
  return (
    <>
      {error && <OutOfDate since={format.time(dataUpdatedAt)} retry={() => void refetch()} />}
      {/* A new company or shipment starts the form afresh. */}
      {step === 'quote' && <QuoteFormPage key={`${id}-${me.id}`} shipment={shipment} height={height} />}
      {step === 'book' && terms && <Book shipment={shipment} terms={terms} />}
      {step === 'confirm' && terms && <Confirm shipment={shipment} terms={terms} height={height} />}
      {step === 'scanIn' && terms && <ScanIn key={`${id}-${me.id}`} shipment={shipment} terms={terms} />}
      {step === 'deliver' && terms && <Deliver key={`${id}-${me.id}`} shipment={shipment} terms={terms} />}
    </>
  );
}
