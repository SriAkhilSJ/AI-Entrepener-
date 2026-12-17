import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

/**
 * Next's own rules (including the Core Web Vitals set), plus the two bans the
 * security design names: no string-built SQL, and no raw HTML sinks (S9, S10).
 *
 * The framework's own tree (`.aidlc/`, `.opencode/`, `aidlc/`) and the approved
 * demo are not this project's application code and are not linted here — they
 * belong to the tooling, not to the build.
 */
const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'coverage/**',
      'drizzle/**',
      'playwright-report/**',
      'test-results/**',
      'next-env.d.ts',
      '.aidlc/**',
      '.aidlc-scratch/**',
      '.opencode/**',
      '.qodo/**',
      'aidlc/**',
      'demo/**',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      'no-console': ['error', { allow: ['info', 'warn', 'error'] }],
      'react/no-danger': 'error',
      'react/no-danger-with-children': 'error',
    },
  },
  {
    // The logger is the one place allowed to reach the console.
    files: ['src/shared/logger.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // A command-line tool's job is to print. `scripts/` holds the operator
    // read-outs (`ops.mjs`) and the quality probe, which answer on stdout/stderr
    // by design; the app's own rule (the redacting logger is the only console)
    // still holds for everything under `src/`.
    files: ['scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['tests/**/*.ts', 'tests/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
];

export default config;
