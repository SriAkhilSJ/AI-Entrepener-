/**
 * U9 Operations — shared closed vocabulary, contract shapes and hard limits.
 *
 * U9 owns no business record and no database table. These types are the
 * operational seams (C15/C16/C2 addendum): backup/restore shapes, artifact
 * storage, logical export, closed logs and the free-tier retention/cap
 * constants. Nothing here contains secrets or business data.
 */

export type Clock = () => Date;

export type OpsErrorCode =
  | 'INVALID_INPUT'
  | 'DB_UNAVAILABLE'
  | 'EXPORT_FAILED'
  | 'ENCRYPT_FAILED'
  | 'INTEGRITY_FAILED'
  | 'DECRYPT_FAILED'
  | 'OVERSIZE'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_FAILED'
  | 'SNAPSHOT_EXISTS'
  | 'AUDIT_FAILED'
  | 'TIMEOUT'
  | 'LOCKED'
  | 'UNAUTHORIZED'
  | 'INVALID_SNAPSHOT'
  | 'TARGET_REFUSED'
  | 'RESTORE_FAILED'
  | 'SCHEMA_MISMATCH'
  | 'ROW_COUNT_MISMATCH'
  | 'CHECKSUM_MISMATCH'
  | 'STORAGE_UNAVAILABLE'
  | 'QUEUE_UNAVAILABLE'
  | 'CHECK_TIMEOUT';

export const OPS_ERROR_CODES: readonly OpsErrorCode[] = [
  'INVALID_INPUT',
  'DB_UNAVAILABLE',
  'EXPORT_FAILED',
  'ENCRYPT_FAILED',
  'INTEGRITY_FAILED',
  'DECRYPT_FAILED',
  'OVERSIZE',
  'STORAGE_QUOTA_EXCEEDED',
  'STORAGE_FAILED',
  'SNAPSHOT_EXISTS',
  'AUDIT_FAILED',
  'TIMEOUT',
  'LOCKED',
  'UNAUTHORIZED',
  'INVALID_SNAPSHOT',
  'TARGET_REFUSED',
  'RESTORE_FAILED',
  'SCHEMA_MISMATCH',
  'ROW_COUNT_MISMATCH',
  'CHECKSUM_MISMATCH',
  'STORAGE_UNAVAILABLE',
  'QUEUE_UNAVAILABLE',
  'CHECK_TIMEOUT',
];

/** Fixed, plain sentences — never include SQL, stack traces, secrets or PII. */
export const OPS_ERROR_MESSAGES: Record<OpsErrorCode, string> = {
  INVALID_INPUT: 'The operations input is not valid.',
  DB_UNAVAILABLE: 'The database could not be reached for the operations job.',
  EXPORT_FAILED: 'The logical database export could not be completed.',
  ENCRYPT_FAILED: 'The backup encryption step could not be completed.',
  INTEGRITY_FAILED: 'The snapshot integrity check failed.',
  DECRYPT_FAILED: 'The snapshot could not be decrypted with the supplied key.',
  OVERSIZE: 'The dataset or snapshot is larger than the allowed limit.',
  STORAGE_QUOTA_EXCEEDED: 'The snapshot storage quota would be exceeded.',
  STORAGE_FAILED: 'The snapshot storage operation failed.',
  SNAPSHOT_EXISTS: 'A different snapshot already exists for this snapshot id.',
  AUDIT_FAILED: 'The operations audit entry could not be appended.',
  TIMEOUT: 'The operations call exceeded its time limit.',
  LOCKED: 'Another operations backup is already running.',
  UNAUTHORIZED: 'The owner restore token was not accepted.',
  INVALID_SNAPSHOT: 'The requested snapshot id is not valid for this restore.',
  TARGET_REFUSED: 'The restore target was refused by the safety guard.',
  RESTORE_FAILED: 'The restore could not be completed.',
  SCHEMA_MISMATCH: 'The restored schema does not match the snapshot format.',
  ROW_COUNT_MISMATCH: 'The restored row counts do not match the snapshot.',
  CHECKSUM_MISMATCH: 'The restored table checksum does not match the snapshot.',
  STORAGE_UNAVAILABLE: 'The media or product storage check failed.',
  QUEUE_UNAVAILABLE: 'The queue check failed.',
  CHECK_TIMEOUT: 'A readiness check exceeded its time limit.',
};

export class OpsError extends Error {
  readonly code: OpsErrorCode;
  readonly field?: string;
  readonly retryable: boolean;

  constructor(code: OpsErrorCode, message?: string, field?: string, retryable?: boolean) {
    super(message ?? OPS_ERROR_MESSAGES[code]);
    this.name = 'OpsError';
    this.code = code;
    this.field = field;
    this.retryable =
      retryable ??
      (code === 'DB_UNAVAILABLE' || code === 'TIMEOUT');
  }
}

export type BackupKind = 'daily' | 'weekly';

export type BackupManifest = {
  snapshotId: string;
  createdAt: string;
  bytes: number;
  checksum: string;
  keyVersion: number;
  kind: BackupKind;
};

export type BackupRecord = {
  snapshotId: string;
  createdAt: string;
  bytes: number;
  checksum: string;
};

export type VerifyResult = {
  restorable: boolean;
  checkedAt: string;
};

export type RestoreResult = {
  restoredAt: string;
  tables: number;
};

export type RetainedEntry = {
  snapshotId: string;
  createdAt: string;
};

/** C15 exact contract methods. No extra method or field is added. */
export interface BackupContract {
  backup(snapshotId: string): Promise<BackupRecord>;
  verify(snapshotId: string): Promise<VerifyResult>;
  restore(snapshotId: string): Promise<RestoreResult>;
  listRetained(): Promise<RetainedEntry[]>;
}

export const LOGICAL_EXPORT_FORMAT = 'u9-logical-v1';

export type ExportedTable = {
  name: string;
  rowCount: number;
  checksum: string;
};

export type ExportedDatabase = {
  format: typeof LOGICAL_EXPORT_FORMAT;
  createdAt: string;
  tables: ExportedTable[];
  sql: string;
};

export type ImportLogicalOptions = {
  /** Runs inside the same target transaction before commit (verify + audit). */
  duringTransaction?: (tx: unknown) => Promise<void>;
};

export interface DatabaseExporter {
  exportLogical(): Promise<ExportedDatabase>;
  importLogical(target: unknown, sql: string, options?: ImportLogicalOptions): Promise<void>;
  prepareTarget?(): Promise<unknown>;
  verifyRestored?(
    target: unknown,
    expected: ExportedDatabase,
  ): Promise<{ tables: number; passed: boolean }>;
  cleanupTarget?(target: unknown): Promise<void>;
}

/** A descriptor for one stored encrypted snapshot; safe fields only. */
export type ArtifactDescriptor = {
  snapshotId: string;
  artifactName: string;
  kind: BackupKind;
  createdAt: string;
  bytes: number;
  checksum: string;
  retentionDays: number;
  expiresAt?: string;
};

export type ArtifactPutInput = {
  artifactName: string;
  manifest: BackupManifest;
  artifactBytes: Uint8Array;
  retentionDays?: number;
};

export type ArtifactPutResult = {
  reused: boolean;
  manifest: BackupManifest;
};

export type StoredSnapshot = {
  artifactName: string;
  manifest: BackupManifest;
  artifactBytes: Uint8Array;
  retentionDays: number;
};

export interface ArtifactStore {
  putIfAbsent(input: ArtifactPutInput): Promise<ArtifactPutResult>;
  get(snapshotId: string): Promise<StoredSnapshot | null>;
  list(): Promise<ArtifactDescriptor[]>;
  delete(snapshotId: string): Promise<void>;
  usageBytes(): Promise<number>;
}

export type AuditActor = 'owner' | 'system' | 'worker';

export type OpsAuditEntry = {
  projectId: null;
  actor: AuditActor;
  action: string;
  subjectKind: 'ops';
  subjectId: string;
  details: Record<string, unknown>;
};

export interface AuditSink {
  append(entry: OpsAuditEntry): Promise<void>;
  /**
   * Optional transaction-aware append used by restore so the completion audit
   * commits or rolls back with the restored data. `createAuditSink` supplies it.
   */
  appendTo?(handle: unknown, entry: OpsAuditEntry): Promise<void>;
}

export type OpsEventName =
  | 'ops.backup_started'
  | 'ops.backup_completed'
  | 'ops.backup_failed'
  | 'ops.restore_started'
  | 'ops.restore_completed'
  | 'ops.restore_failed'
  | 'ops.drill_started'
  | 'ops.drill_completed'
  | 'ops.drill_failed'
  | 'ops.monitor_check'
  | 'ops.alert_opened'
  | 'ops.alert_resolved'
  | 'ops.ready_failed';

export const OPS_EVENT_NAMES: readonly OpsEventName[] = [
  'ops.backup_started',
  'ops.backup_completed',
  'ops.backup_failed',
  'ops.restore_started',
  'ops.restore_completed',
  'ops.restore_failed',
  'ops.drill_started',
  'ops.drill_completed',
  'ops.drill_failed',
  'ops.monitor_check',
  'ops.alert_opened',
  'ops.alert_resolved',
  'ops.ready_failed',
];

export type OpsOperation = 'backup' | 'restore' | 'restore_drill' | 'monitor' | 'alert' | 'ready';

export type OpsLogState =
  | 'started'
  | 'completed'
  | 'failed'
  | 'degraded'
  | 'opened'
  | 'resolved'
  | 'ok'
  | 'cold_start'
  | 'retry';

export type OpsLogRecord = {
  event: OpsEventName;
  operation: OpsOperation;
  snapshotId?: string;
  state?: OpsLogState;
  errorCode?: OpsErrorCode;
  attempt?: number;
  durationMs?: number;
};

export const OPS_LOG_FIELDS: readonly string[] = [
  'event',
  'operation',
  'snapshotId',
  'state',
  'errorCode',
  'attempt',
  'durationMs',
];

/** A logger seam that only ever receives validated closed records. */
export type OpsLogger = (record: OpsLogRecord) => void;

export type OpsAlertCategory =
  | 'backup-failed'
  | 'backup-audit-failed'
  | 'backup-missed'
  | 'drill-failed'
  | 'drill-audit-failed'
  | 'restore-failed'
  | 'storage-quota'
  | 'health-monitor';

export const OPS_ALERT_CATEGORIES: readonly OpsAlertCategory[] = [
  'backup-failed',
  'backup-audit-failed',
  'backup-missed',
  'drill-failed',
  'drill-audit-failed',
  'restore-failed',
  'storage-quota',
  'health-monitor',
];

/* -------------------------------------------------------------------------- *
 * Hard limits — the free-tier envelope (NFR45–NFR49).
 * -------------------------------------------------------------------------- */

export const MAX_SNAPSHOT_BYTES = 40 * 1024 * 1024;
export const MAX_RETENTION_DAILY = 7;
export const MAX_RETENTION_WEEKLY = 4;
export const MAX_TOTAL_SNAPSHOTS = 12;
export const QUOTA_ALERT_BYTES = 400 * 1024 * 1024;
export const SNAPSHOT_BYTES_HARD_CAP = 500 * 1024 * 1024;
export const BACKUP_TIMEOUT_MS = 10 * 60 * 1000;
export const BACKUP_HARD_TIMEOUT_MS = 30 * 60 * 1000;
export const RESTORE_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_V1_ROWS = 100_000;
export const MAX_V1_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_MEMORY_BYTES = 256 * 1024 * 1024;

export const DAILY_RETENTION_DAYS = 7;
export const WEEKLY_RETENTION_DAYS = 30;
export const READINESS_TIMEOUT_MS = 10_000;
export const HEALTH_TIMEOUT_MS = 10_000;
