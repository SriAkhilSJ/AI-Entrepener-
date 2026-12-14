import { defineConfig } from 'drizzle-kit';

/**
 * Migration generator. It produces plain SQL in `drizzle/`, which the same
 * migration runner applies to Postgres in production and to PGlite in tests —
 * one schema, two engines (see `src/db/client.ts`).
 */
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://placeholder@localhost:5432/placeholder',
  },
  strict: true,
  verbose: false,
});
