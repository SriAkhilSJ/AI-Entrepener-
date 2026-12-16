/**
 * Bounded plain-JSON payload validation for C7 MetricFact payloads (NFR38.4).
 *
 * The helper never logs the payload and returns a fresh copy. Any violation is
 * `LearningError('INVALID_INPUT')` before any database write.
 */

import { LearningError } from './errors';

export const MAX_PAYLOAD_BYTES = 4096;
export const MAX_PAYLOAD_DEPTH = 4;
export const MAX_STRING_LENGTH = 512;
export const MAX_TOTAL_KEYS = 32;
export const MAX_ARRAY_ITEMS = 50;
export const MAX_SAFE_NUMBER = Number.MAX_SAFE_INTEGER;

export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  'email',
  'name',
  'phone',
  'address',
  'card',
  'token',
  'secret',
  'rawbody',
  'raw_body',
  'caption',
  'message',
  'freetext',
  'free_text',
  'password',
]);

const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const SUMMED_FIELDS: ReadonlySet<string> = new Set(['value', 'revenueMinor', 'amountMinor']);

function invalid(message: string): never {
  throw new LearningError('INVALID_INPUT', message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function walk(value: unknown, depth: number, state: { keys: number }): unknown {
  if (value === null) return null;
  if (typeof value === 'string') {
    if (value.length > MAX_STRING_LENGTH) invalid('A metric payload string is too long.');
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value) || Math.abs(value) > MAX_SAFE_NUMBER) {
      invalid('A metric payload number must be a finite safe integer.');
    }
    return value;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'bigint' || typeof value === 'symbol') {
    invalid('The metric payload must contain only plain JSON values.');
  }
  if (Array.isArray(value)) {
    if (depth > MAX_PAYLOAD_DEPTH) invalid('The metric payload is nested too deeply.');
    if (value.length > MAX_ARRAY_ITEMS) invalid('A metric payload array is too long.');
    return value.map((entry) => walk(entry, depth + 1, state));
  }
  if (isPlainObject(value)) {
    if (depth > MAX_PAYLOAD_DEPTH) invalid('The metric payload is nested too deeply.');
    const out: Record<string, unknown> = {};
    const ownKeys = Object.getOwnPropertyNames(value);
    for (const key of ownKeys) {
      if (PROTOTYPE_KEYS.has(key)) invalid('The metric payload contains a forbidden prototype key.');
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
        invalid('The metric payload contains a forbidden key.');
      }
      if (key.length > MAX_STRING_LENGTH) invalid('A metric payload key is too long.');
      state.keys += 1;
      if (state.keys > MAX_TOTAL_KEYS) invalid('The metric payload has too many keys.');
      const child = (value as Record<string, unknown>)[key];
      if (typeof child === 'function') invalid('The metric payload must not contain functions.');
      if (SUMMED_FIELDS.has(key)) {
        if (typeof child !== 'number' || !Number.isSafeInteger(child) || child < 0) {
          invalid('A summed metric field must be a non-negative safe integer.');
        }
      }
      out[key] = walk(child, depth + 1, state);
    }
    return out;
  }
  invalid('The metric payload must be a plain JSON object.');
}

/**
 * Validates and copies a MetricFact payload. Limits: serialized UTF-8 JSON
 * <= 4,096 bytes, nesting depth <= 4, every string <= 512 chars, total keys
 * <= 32, any array <= 50 items, no forbidden PII/secret keys, no prototype
 * keys, no functions/NaN/Infinity; every number is a finite safe integer and
 * summed fields (`value`, `revenueMinor`, `amountMinor`) are non-negative.
 */
export function validateMetricPayload(payload: unknown): Record<string, unknown> {
  if (!isPlainObject(payload)) invalid('The metric payload must be a plain JSON object.');
  let clean: unknown;
  try {
    clean = walk(payload, 1, { keys: 0 });
  } catch (error) {
    if (error instanceof LearningError) throw error;
    invalid('The metric payload is not valid JSON.');
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(clean);
  } catch {
    invalid('The metric payload is not valid JSON.');
  }
  if (serialized === undefined) invalid('The metric payload must be a plain JSON object.');
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_BYTES) {
    invalid('The metric payload is too large.');
  }
  return clean as Record<string, unknown>;
}

/** A valid ISO-8601 timestamp string with a timezone designator. */
export function parseIsoTimestamp(value: unknown, field: string): Date {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new LearningError('INVALID_INPUT', `${field} must be an ISO-8601 timestamp.`, { field });
  }
  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
  if (!isoPattern.test(value)) {
    throw new LearningError('INVALID_INPUT', `${field} must be an ISO-8601 timestamp.`, { field });
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new LearningError('INVALID_INPUT', `${field} must be an ISO-8601 timestamp.`, { field });
  }
  return date;
}
