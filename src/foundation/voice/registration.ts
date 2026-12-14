/**
 * What this unit registers with u1's Conductor (u2-voice, functional-spec §1).
 *
 * Exactly two handlers: `publish` and `read`. Nothing else — `run`,
 * `manufacture` and `missed_run` belong to u3, u4 and u1, and registering them
 * here would be this unit claiming work it does not do.
 *
 * Registration is a no-op for a kind that already has a handler, so a test can
 * keep its own stub and the app still gets the real one when nothing is set. That
 * is also what lets u1 ship alone: with nothing registered, the clock reports
 * "that part isn't ready yet".
 */

import { openDb } from '../../db/client';
import { hasJob, registerJob, registry, type Registry } from '../clock/registry';
import { createPublishHandler, voiceContextFor } from './publish';
import { createReadHandler } from './read';

export function registerVoice(target: Registry): void {
  if (!hasJob(target, 'publish')) {
    registerJob(
      target,
      'publish',
      createPublishHandler({
        openDb,
        context: voiceContextFor,
      }),
    );
  }
  if (!hasJob(target, 'read')) {
    registerJob(
      target,
      'read',
      createReadHandler({
        openDb,
        context: voiceContextFor,
      }),
    );
  }
}

/** Registers on the app's registry. Safe to call on every tick. */
export function ensureVoiceRegistered(target: Registry = registry()): void {
  registerVoice(target);
}
