/**
 * Route/worker dependency seam for u5-instagram.
 *
 * Tests inject a stub InstagramClient, test app secret, clock, logger and
 * MetricsPort here; no test ever calls the live Meta/Instagram API.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { projects } from '../db/schema';
import { getSecret } from '../secret/store';
import type { MetricsPort } from '../brain/metricsPort';
import { createMetricsVaultPort } from '../learning/metricsVault';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { createInstagramClient, type InstagramClient } from './client';

export type InstagramRuntimeDeps = {
  client?: InstagramClient;
  appSecret?: string;
  now?: () => Date;
  logger?: Logger;
  metricsPort?: MetricsPort;
};

let testDeps: InstagramRuntimeDeps | null = null;

export function configureInstagramDepsForTests(deps: InstagramRuntimeDeps | null): void {
  testDeps = deps;
}

export function resetInstagramDepsForTests(): void {
  testDeps = null;
}

export type ResolvedInstagramRuntime = {
  client: InstagramClient;
  appSecret: string;
  now: () => Date;
  logger: Logger;
  metricsPort: MetricsPort;
};

function defaultClient(db: Db, now: () => Date): InstagramClient {
  return createInstagramClient({
    getToken: async (projectId) => {
      const [row] = await db
        .select({ ownerId: projects.ownerId })
        .from(projects)
        .where(eq(projects.projectId, projectId))
        .limit(1);
      if (!row) throw new Error('project not found for Instagram token');
      const secret = await getSecret(db, { ownerId: row.ownerId, projectId }, 'instagram_token');
      return secret.reveal();
    },
  });
}

export function resolveInstagramDeps(db: Db): ResolvedInstagramRuntime {
  const now = testDeps?.now ?? (() => new Date());
  return {
    client: testDeps?.client ?? defaultClient(db, now),
    appSecret: testDeps?.appSecret ?? process.env.META_APP_SECRET ?? process.env.INSTAGRAM_APP_SECRET ?? '',
    now,
    logger: testDeps?.logger ?? sharedLogger,
    metricsPort: testDeps?.metricsPort ?? createMetricsVaultPort(db, { now }),
  };
}
