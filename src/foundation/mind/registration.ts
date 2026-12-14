/**
 * What this unit registers with u1's Conductor (u3-mind, functional-spec §1,
 * C10): exactly `run` and `missed_run`. Nothing else — `publish`, `read` and
 * `manufacture` belong to u2 and u4, and registering them here would be this unit
 * claiming work it does not do.
 *
 * Registration is a no-op for a kind that already has a handler, so a test can
 * keep its own stub and the app still gets the real one when nothing is set.
 */

import { openDb } from '../../db/client';
import { SOURCE_ALLOWLIST_ENV } from '../../shared/env';
import { hasJob, registerJob, registry, type Registry } from '../clock/registry';
import { parseAllowlist } from './drafts';
import { imageStoreFromEnv } from './image';
import {
  createMissedRunHandler,
  createRunHandler,
  defaultModelClient,
  type MindContext,
} from './run';

export function buildMindContext(db: MindContext['db'], now: Date): MindContext {
  return {
    db,
    now,
    model: defaultModelClient(),
    // R2 in production, the local directory only where a dev or test flag says so
    // (repair finding 3): a free host throws its disk away.
    imageStore: imageStoreFromEnv(),
    allowlist: parseAllowlist(process.env[SOURCE_ALLOWLIST_ENV]),
  };
}

/**
 * The one seam a test uses to swap the model, the image store and the source
 * checker. A setter rather than an import-time branch, so the production path
 * carries no test code. `null` restores the real builder.
 */
let contextFactory: ((db: MindContext['db'], now: Date) => MindContext) | null = null;

export function setMindContextFactory(factory: ((db: MindContext['db'], now: Date) => MindContext) | null): void {
  contextFactory = factory;
}

export function mindContextFor(db: MindContext['db'], now: Date): MindContext {
  return contextFactory === null ? buildMindContext(db, now) : contextFactory(db, now);
}

export function registerMind(target: Registry): void {
  if (!hasJob(target, 'run')) {
    registerJob(
      target,
      'run',
      createRunHandler({
        openDb,
        context: mindContextFor,
      }),
    );
  }
  if (!hasJob(target, 'missed_run')) {
    registerJob(
      target,
      'missed_run',
      createMissedRunHandler({ openDb }),
    );
  }
}

/** Registers on the app's registry. Safe to call on every tick. */
export function ensureMindRegistered(target: Registry = registry()): void {
  registerMind(target);
}
