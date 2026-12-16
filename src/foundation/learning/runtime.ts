/**
 * Route/worker dependency seam for u7-learning.
 *
 * Tests inject clock, logger, owner resolver and tick clock here. Production
 * defaults read no paid secret and make no outbound call: U7 is deterministic,
 * local-only arithmetic over its own `learning_*` tables.
 */

import type { Db } from '../db/client';
import { findProjectOwnerId } from '../project/repo';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { LearningError } from './errors';

export type LearningRuntimeDeps = {
  now?: () => Date;
  logger?: Logger;
  ownerIdForProject?: (projectId: string) => Promise<string>;
  wallNow?: () => number;
};

let testDeps: LearningRuntimeDeps | null = null;

export function configureLearningRuntime(deps: LearningRuntimeDeps | null): void {
  testDeps = deps;
}

export function resetLearningRuntime(): void {
  testDeps = null;
}

export type ResolvedLearningRuntime = {
  now: () => Date;
  logger: Logger;
  ownerIdForProject: (projectId: string) => Promise<string>;
  wallNow: () => number;
};

async function defaultOwnerIdForProject(db: Db, projectId: string): Promise<string> {
  const ownerId = await findProjectOwnerId(db, projectId);
  if (ownerId === null) throw new LearningError('NOT_FOUND', 'That project was not found.');
  return ownerId;
}

export function resolveLearningRuntime(db: Db): ResolvedLearningRuntime {
  const now = testDeps?.now ?? (() => new Date());
  return {
    now,
    logger: testDeps?.logger ?? sharedLogger,
    ownerIdForProject:
      testDeps?.ownerIdForProject ?? ((projectId: string) => defaultOwnerIdForProject(db, projectId)),
    wallNow: testDeps?.wallNow ?? (() => Date.now()),
  };
}
