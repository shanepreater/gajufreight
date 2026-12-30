import { T, useText } from '../ui/language.tsx';
import { PageHead } from '../ui/shell.tsx';

export function NotFound() {
  const text = useText();
  return (
    <>
      <PageHead title={text('notFound.title')} back />
      <p><T id="notFound.text" /></p>
    </>
  );
}
