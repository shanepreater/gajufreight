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
);
