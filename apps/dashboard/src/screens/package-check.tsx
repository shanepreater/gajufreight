import { useState } from 'react';
import type { Goods } from '../api/schemas.ts';
import { Icon } from '../ui/basics.tsx';
import { type MessageId, T, useText } from '../ui/language.tsx';

/** A typed label: `p2` and `2` both mean P2, as gloves and phone keyboards make them. */
export const labelFrom = (typed: string) => {
  const plain = typed.normalize('NFKC').replace(/\s/g, '').toUpperCase();
  return /^\d+$/.test(plain) ? `P${plain}` : plain;
};

interface PackageCheckProps {
  packages: Goods['packages'];
  here: string[];
  change: (here: string[]) => void;
}

/** Which packages are here: tick them off, or type the number on a label. */
export function PackageCheck({ packages, here, change }: PackageCheckProps) {
  const text = useText();
  const [typed, setTyped] = useState('');
  const [answer, setAnswer] = useState<{ id: MessageId; label: string; wrong: boolean } | null>(null);
  const add = () => {
    const label = labelFrom(typed);
    if (!label) return;
    const known = packages.some(({ id }) => id === label);
    const id = !known ? 'scan.notListed' : here.includes(label) ? 'scan.already' : 'scan.added';
    if (id === 'scan.added') change([...here, label]);
    if (known) setTyped('');
    setAnswer({ id, label, wrong: !known });
  };
  const toggle = (label: string) => {
    setAnswer(null);
    change(here.includes(label) ? here.filter((each) => each !== label) : [...here, label]);
  };
  return (
    <section className="card" aria-labelledby="check">
      <div className="row spread">
        <h2 className="m-0" id="check"><T id="scan.here" /></h2>
        {here.length < packages.length && (
          <button className="btn" type="button" onClick={() => { setAnswer(null); change(packages.map(({ id }) => id)); }}><T id="scan.all" /></button>
        )}
      </div>
      <p className="counter my-3" role="status">
        <T id="scan.count" values={{ here: here.length, count: packages.length, small: (words) => <small>{words}</small> }} />
      </p>
      <ul className="scan-list" aria-label={text('packages.title')}>
        {packages.map(({ id, contents }) => (
          <li key={id}>
            <label className="choice grow">
              <input className="size-6" type="checkbox" checked={here.includes(id)} onChange={() => toggle(id)} />
              <span><strong className="mono">{id}</strong><br />{contents}</span>
            </label>
          </li>
        ))}
      </ul>
      <form className="mt-4" noValidate onSubmit={(event) => { event.preventDefault(); add(); }}>
        <label htmlFor="label"><T id="scan.type" /></label>
        <div className="row flex-nowrap">
          <input id="label" autoComplete="off" autoCapitalize="characters" value={typed} aria-describedby="label-answer"
            aria-invalid={answer?.wrong || undefined} onChange={({ target }) => setTyped(target.value)} />
          <button className="btn" type="submit"><T id="scan.add" /></button>
        </div>
        <p id="label-answer" role="status" className={answer?.wrong ? 'field-error' : 'muted text-sm'}>
          {answer && <><Icon name={answer.wrong ? 'alert' : 'check'} /> <T id={answer.id} values={{ label: answer.label }} /></>}
        </p>
      </form>
    </section>
  );
}

/** One of a few answers, the whole row a target for a gloved hand. */
export function Choose<Answer extends MessageId>({ title, answers, chosen, choose }: {
  title: MessageId; answers: readonly Answer[]; chosen: Answer; choose: (answer: Answer) => void;
}) {
  return (
    <fieldset>
      <legend><T id={title} /></legend>
      {answers.map((answer) => (
        <label className="choice" key={answer}>
          <input className="size-5" type="radio" name={title} checked={answer === chosen} onChange={() => choose(answer)} /> <T id={answer} />
        </label>
      ))}
    </fieldset>
  );
}
