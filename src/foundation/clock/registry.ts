/**
 * The Conductor's registry (C10).
 *
 * u1 knows no unit. A unit registers a handler; the clock calls what is
 * registered and reports `not_ready` for what is not. That is why u1 can ship
 * alone: with nothing registered, everything is `not_ready` and the app still
 * signs in, queues and approves.
 *
 * Ports are the same idea for reads: `due` and `state` are registered by the
 * queue, so `clock → queue` stays a registration rather than an import.
 */

import type { Result } from '../../shared/result';
import { failWith, ok } from '../../shared/result';

export const JOB_KINDS = ['run', 'publish', 'manufacture', 'read', 'missed_run'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export type JobPayload = Record<string, unknown>;
export type JobHandler = (payload: JobPayload) => Promise<Result<{ ok: boolean }>>;

export const PORT_NAMES = ['due', 'state', 'readiness', 'record', 'rules'] as const;
export type PortName = (typeof PORT_NAMES)[number];

export type Registry = {
  jobs: Map<JobKind, JobHandler>;
  ports: Map<PortName, unknown>;
};

export function createRegistry(): Registry {
  return { jobs: new Map(), ports: new Map() };
}

let current: Registry = createRegistry();

export function registry(): Registry {
  return current;
}

export function resetRegistry(): void {
  current = createRegistry();
}

export function registerJob(target: Registry, kind: JobKind, handler: JobHandler): Result<{ registered: boolean }> {
  if (!JOB_KINDS.includes(kind)) {
    return failWith('INVALID_INPUT', 'That is not a job the clock knows.');
  }
  target.jobs.set(kind, handler);
  return ok({ registered: true });
}

export function hasJob(target: Registry, kind: JobKind): boolean {
  return target.jobs.has(kind);
}

/**
 * Calls a registered handler. A missing handler is `not_ready` — never a crash
 * and never a silent success.
 */
export async function callJob(
  target: Registry,
  kind: JobKind,
  payload: JobPayload,
): Promise<Result<{ ok: boolean }>> {
  const handler = target.jobs.get(kind);
  if (!handler) return failWith('NOT_READY', "That part isn't ready yet.");
  try {
    return await handler(payload);
  } catch {
    return failWith('ENGINE_ERROR', 'That part failed while running.', true);
  }
}

export function registerPort(target: Registry, name: PortName, port: unknown): Result<{ registered: boolean }> {
  target.ports.set(name, port);
  return ok({ registered: true });
}

export function getPort<T>(target: Registry, name: PortName): T | null {
  return (target.ports.get(name) as T | undefined) ?? null;
}
