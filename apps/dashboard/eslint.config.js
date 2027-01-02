import formatjs from 'eslint-plugin-formatjs';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'test-results', 'playwright-report'] },
  ...tseslint.configs.strict,
  {
    files: ['src/**/*.tsx'],
    plugins: { formatjs },
    // Every word is a message (ADR 0024).
    rules: { 'formatjs/no-literal-string-in-jsx': 'error' },
  },
  {
    files: ['tests/browser/**'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: ':matches(Property[key.name="fullPage"], Property[key.value="fullPage"])',
        message: "fullPage leaves the practice frame partway down the page. Use picture() from picture.ts.",
      }],
    },
  },
);
