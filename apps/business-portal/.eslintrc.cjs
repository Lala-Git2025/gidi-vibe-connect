/**
 * Lint, run in CI (audit OPS-04). The rules that catch real bugs are errors:
 * hooks called conditionally, unused code, unreachable code. Style is left
 * to the formatter. `any` is allowed for now because the Supabase rows are
 * untyped (there are no generated database types yet); tighten it once they
 * are.
 */
module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', 'node_modules', '.eslintrc.cjs', '*.config.ts', '*.config.js'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh'],
  rules: {
    '@typescript-eslint/no-explicit-any': 'off',
    'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
  },
};
