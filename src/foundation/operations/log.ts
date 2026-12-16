/**
 * Closed operations log vocabulary.
 *
 * Every ops log line carries only the keys in OPS_LOG_FIELDS and only closed
 * event/state/errorCode values. The validator throws before a logger sees an
 * unknown field or value, so payload bytes, row values, URLs, tokens or keys
 * cannot ride along on an ops event.
 */

import { UUID_PATTERN, closedErrorCode, opsError } from './errors';
import {
  OPS_EVENT_NAMES,
  OPS_LOG_FIELDS,
  type OpsEventName,
  type OpsLogRecord,
  type OpsLogState,
  type OpsLogger,
  type OpsOperation,
} from './types';

const OPERATIONS: readonly OpsOperation[] = [
  'backup',
  'restore',
  'restore_drill',
  'monitor',
  'alert',
  'ready',
];

const STATES: readonly OpsLogState[] = [
  'started',
  'completed',
  'failed',
  'degraded',
  'opened',
  'resolved',
  'ok',
  'cold_start',
  'retry',
];

const EVENT_OPERATION: Record<OpsEventName, OpsOperation> = {
  'ops.backup_started': 'backup',
  'ops.backup_completed': 'backup',
  'ops.backup_failed': 'backup',
  'ops.restore_started': 'restore',
  'ops.restore_completed': 'restore',
  'ops.restore_failed': 'restore',
  'ops.drill_started': 'restore_drill',
  'ops.drill_completed': 'restore_drill',
  'ops.drill_failed': 'restore_drill',
  'ops.monitor_check': 'monitor',
  'ops.alert_opened': 'alert',
  'ops.alert_resolved': 'alert',
  'ops.ready_failed': 'ready',
};

const EVENT_STATES: Partial<Record<OpsEventName, readonly OpsLogState[]>> = {
  'ops.alert_opened': ['opened'],
  'ops.alert_resolved': ['resolved'],
  'ops.ready_failed': ['degraded'],
  'ops.monitor_check': ['ok', 'failed', 'cold_start', 'retry'],
};

function validateEventName(value: unknown): OpsEventName {
  if (typeof value !== 'string' || !(OPS_EVENT_NAMES as readonly string[]).includes(value)) {
    throw opsError('INVALID_INPUT', 'event');
  }
  return value as OpsEventName;
}

function validateRecord(record: OpsLogRecord): OpsLogRecord {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw opsError('INVALID_INPUT', 'record');
  }
  const input = record as unknown as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!OPS_LOG_FIELDS.includes(key)) {
      throw opsError('INVALID_INPUT', 'logField');
    }
  }

  const event = validateEventName(input['event']);
  if (input['operation'] === undefined) throw opsError('INVALID_INPUT', 'operation');
  if (!(OPERATIONS as readonly unknown[]).includes(input['operation'])) {
    throw opsError('INVALID_INPUT', 'operation');
  }
  if (input['operation'] !== EVENT_OPERATION[event]) {
    throw opsError('INVALID_INPUT', 'operation');
  }

  const out: OpsLogRecord = {
    event,
    operation: input['operation'] as OpsOperation,
  };

  if (input['snapshotId'] !== undefined) {
    const snapshotId = input['snapshotId'];
    if (
      typeof snapshotId !== 'string' ||
      (snapshotId !== 'unauthorized' && !UUID_PATTERN.test(snapshotId))
    ) {
      throw opsError('INVALID_INPUT', 'snapshotId');
    }
    out.snapshotId = snapshotId;
  }

  if (input['state'] !== undefined) {
    if (!(STATES as readonly unknown[]).includes(input['state'])) {
      throw opsError('INVALID_INPUT', 'state');
    }
    const allowed = EVENT_STATES[event];
    if (allowed !== undefined && !allowed.includes(input['state'] as OpsLogState)) {
      throw opsError('INVALID_INPUT', 'state');
    }
    out.state = input['state'] as OpsLogState;
  }

  if (input['errorCode'] !== undefined) {
    if (!closedErrorCode(input['errorCode'])) {
      throw opsError('INVALID_INPUT', 'errorCode');
    }
    out.errorCode = input['errorCode'];
  }

  if (input['attempt'] !== undefined) {
    const attempt = input['attempt'];
    if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1) {
      throw opsError('INVALID_INPUT', 'attempt');
    }
    out.attempt = attempt;
  }

  if (input['durationMs'] !== undefined) {
    const durationMs = input['durationMs'];
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
      throw opsError('INVALID_INPUT', 'durationMs');
    }
    out.durationMs = durationMs;
  }

  return out;
}

/** Validates and delivers one closed ops log record. Unknown fields throw. */
export function emitOpsLog(logger: OpsLogger | undefined, record: OpsLogRecord): void {
  const safe = validateRecord(record);
  if (logger) logger(safe);
}

/** Wraps a sink with the closed validator (the returned function always validates). */
export function createOpsLogger(sink?: OpsLogger): OpsLogger {
  return (record) => emitOpsLog(sink, record);
}

export { validateRecord as validateOpsLogRecord };

export const noopOpsLogger: OpsLogger = () => undefined;
