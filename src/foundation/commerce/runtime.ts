/**
 * Route/worker dependency seam for u6-commerce.
 *
 * Tests inject a stub PaymentClient, MediaStore, MetricsPort, clock, logger and
 * owner resolver here; no test ever calls a live payment provider. Production
 * defaults read server env only (never client bundle/logs).
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { projects } from '../db/schema';
import type { MetricsPort } from '../brain/metricsPort';
import { createMetricsVaultPort } from '../learning/metricsVault';
import { createMediaStore, type MediaStore } from '../media/store';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import { createRazorpayPaymentClient, type PaymentClient } from './paymentClient';
import { paymentProviderEnv } from './config';

export type CommerceRuntimeDeps = {
  paymentClient?: PaymentClient;
  mediaStore?: MediaStore;
  metricsPort?: MetricsPort;
  now?: () => Date;
  logger?: Logger;
  ownerIdForProject?: (projectId: string) => Promise<string>;
};

let testDeps: CommerceRuntimeDeps | null = null;

export function configureCommerceRuntime(deps: CommerceRuntimeDeps | null): void {
  testDeps = deps;
}

export function resetCommerceRuntime(): void {
  testDeps = null;
}

export type ResolvedCommerceRuntime = {
  paymentClient: PaymentClient;
  mediaStore: MediaStore;
  metricsPort: MetricsPort;
  now: () => Date;
  logger: Logger;
  ownerIdForProject: (projectId: string) => Promise<string>;
};

async function defaultOwnerIdForProject(db: Db, projectId: string): Promise<string> {
  const [row] = await db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.projectId, projectId))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That project was not found.');
  return row.ownerId;
}

export function resolveCommerceRuntime(db: Db): ResolvedCommerceRuntime {
  const now = testDeps?.now ?? (() => new Date());
  const paymentClient =
    testDeps?.paymentClient ??
    createRazorpayPaymentClient({ db, env: paymentProviderEnv(), now });
  const mediaStore = testDeps?.mediaStore ?? createMediaStore({ db, now });
  const metricsPort = testDeps?.metricsPort ?? createMetricsVaultPort(db, { now });
  const logger = testDeps?.logger ?? sharedLogger;
  const ownerIdForProject =
    testDeps?.ownerIdForProject ?? ((projectId: string) => defaultOwnerIdForProject(db, projectId));
  return { paymentClient, mediaStore, metricsPort, now, logger, ownerIdForProject };
}
