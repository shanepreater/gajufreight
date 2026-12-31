import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  // jsdom has no popovers; the browser tests cover them.
  localStorage.setItem('gf-language', 'en-GB');
});
afterEach(cleanup);
