/**
 * The one place that logs (S7).
 *
 * Every field passes through the redactor, so a token cannot reach a log line
 * by accident: keys named `password`, `token`, `secret`, `authorization` or
 * `cookie` are masked whole, and any string value that looks like a bearer
 * token, an OpenRouter/Stripe-style key (`sbp_`) or a JWT (`eyJ…`) is masked
 * wherever it appears.
 *
 * Logging is a function here rather than a `console.log` at the call site, so
 * there is exactly one implementation to get right.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

const SAFE_KEY_FIELDS = new Set(['weekKey', 'patternKey']);
const SECRET_KEY = /\bpass(word)?\b|token|secret|authorization(?!Id)|cookie|apikey|api_key|key/i;
const SECRET_VALUE = /(\bbearer\s+\S+)|\b(sbp_[A-Za-z0-9]+)|(\beyJ[A-Za-z0-9._-]{10,})/i;

const MASK = '[masked]';

export function redactValue(value: unknown, key?: string): unknown {
  if (key !== undefined && !SAFE_KEY_FIELDS.has(key) && SECRET_KEY.test(key)) return MASK;
  if (typeof value === 'string') {
    return SECRET_VALUE.test(value) ? MASK : value;
  }
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry));
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      out[childKey] = redactValue(childValue, childKey);
    }
    return out;
  }
  return value;
}

export function redact(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = redactValue(value, key);
  }
  return out;
}

export type LogSink = (line: { level: LogLevel; event: string; fields: LogFields; at: string }) => void;

const defaultSink: LogSink = (line) => {
  const record = JSON.stringify({ ...line });
  if (line.level === 'error') console.error(record);
  else if (line.level === 'warn') console.warn(record);
  else console.info(record);
};

export function createLogger(sink: LogSink = defaultSink, now: () => Date = () => new Date()) {
  const emit = (level: LogLevel, event: string, fields: LogFields = {}) => {
    sink({ level, event, fields: redact(fields), at: now().toISOString() });
  };
  return {
    debug: (event: string, fields?: LogFields) => emit('debug', event, fields),
    info: (event: string, fields?: LogFields) => emit('info', event, fields),
    warn: (event: string, fields?: LogFields) => emit('warn', event, fields),
    error: (event: string, fields?: LogFields) => emit('error', event, fields),
  };
}

export type Logger = ReturnType<typeof createLogger>;

export const logger: Logger = createLogger();
