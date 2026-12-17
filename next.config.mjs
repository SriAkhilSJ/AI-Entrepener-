/**
 * Next config for the single deployable (ADR-1).
 *
 * Telemetry: set NEXT_TELEMETRY_DISABLED=1 in the environment (see `.env.example`
 * and the CI workflow). It is an outbound call the owner did not ask for.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  /**
   * u5-face's browser suite needs two installs at once — the seeded one and an
   * empty one — so the second dev server is given its own build directory rather
   * than sharing `.next` with the first (playwright.config.ts).
   */
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // The R2 bucket serves post images and product files (tech-stack-decisions: Files).
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**.r2.cloudflarestorage.com' },
      { protocol: 'https', hostname: '**.r2.dev' },
    ],
  },
  // The database drivers load native or WASM binaries; they must not be bundled.
  serverExternalPackages: ['pg', '@electric-sql/pglite', '@node-rs/argon2'],
  env: {
    NEXT_TELEMETRY_DISABLED: '1',
  },
};

export default nextConfig;
