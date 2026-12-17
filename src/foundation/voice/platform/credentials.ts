/**
 * The token's short life (u2-voice, security-design.md §1).
 *
 * `encryptToken` runs once, on the request that pastes a token. `decryptToken`
 * runs inside this file and nowhere else: it is the only function in the codebase
 * that turns ciphertext back into a token, and its callers keep the value in a
 * local variable for the length of one call (S18).
 *
 * AES-256-GCM, because the tag makes a tampered ciphertext an error rather than a
 * wrong token — and a wrong token is a failed login attempt against the owner's
 * account.
 *
 * A changed `TOKEN_ENCRYPTION_KEY` makes the stored token undecryptable. That is
 * the designed behaviour: the app asks for the token again instead of quietly
 * storing it in plain text (security-design §1).
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { assertTokenEncryptionKey } from '../../../shared/env';
import { failWith, ok, type Result } from '../../../shared/result';
import type { PlatformClient } from './client';

export const CREDENTIAL_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyBytes(raw: string | undefined): Buffer {
  const material = raw ?? assertTokenEncryptionKey();
  if (material.trim() === '') throw new Error('The server is missing TOKEN_ENCRYPTION_KEY. Add it to the environment and restart.');
  // Any length of configured secret becomes 32 bytes; the value never leaves here.
  return createHash('sha256').update(material, 'utf8').digest();
}

/** `v1.<iv>.<tag>.<ciphertext>`, base64url — one text column, no separators to escape. */
export function encryptToken(token: string, keyMaterial?: string): Result<string> {
  if (token.trim() === '') return failWith('INVALID_INPUT', 'That does not look like an access token.');
  try {
    const key = keyBytes(keyMaterial);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const encoded = [
      CREDENTIAL_VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
    return ok(encoded);
  } catch {
    return failWith('SECRET_MISSING', 'The server is missing TOKEN_ENCRYPTION_KEY. Add it to the environment and restart.');
  }
}

export function decryptToken(stored: string, keyMaterial?: string): Result<string> {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== CREDENTIAL_VERSION) {
    return failWith('CREDENTIAL_UNREADABLE', 'The saved connection could not be read.');
  }
  try {
    const key = keyBytes(keyMaterial);
    const iv = Buffer.from(parts[1] ?? '', 'base64url');
    const tag = Buffer.from(parts[2] ?? '', 'base64url');
    const ciphertext = Buffer.from(parts[3] ?? '', 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      return failWith('CREDENTIAL_UNREADABLE', 'The saved connection could not be read.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    if (plain.trim() === '') return failWith('CREDENTIAL_UNREADABLE', 'The saved connection could not be read.');
    return ok(plain);
  } catch {
    // A wrong key, a tampered row, or a rotated key all land here on purpose.
    return failWith('CREDENTIAL_UNREADABLE', 'The saved connection could not be read.');
  }
}

/** Trimmed, quotes and a `Bearer ` prefix stripped — pasted tokens usually carry them. */
export function normalizeToken(raw: string): string {
  let token = raw.trim();
  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
    token = token.slice(1, -1).trim();
  }
  if (/^bearer\s+/i.test(token)) token = token.replace(/^bearer\s+/i, '').trim();
  return token;
}

/** The screen's rule (frontend-components.md): 40+ characters, no whitespace. */
export function looksLikeToken(raw: string): boolean {
  const token = normalizeToken(raw);
  return token.length >= 40 && !/\s/.test(token);
}

/**
 * One read call decides whether the token is real. A failure carries the
 * platform's own sentence, which is what the screen shows.
 */
export async function verifyToken(
  client: PlatformClient,
  rawToken: string,
): Promise<Result<{ accountRef: string; displayName?: string; expiresAt?: Date }>> {
  const token = normalizeToken(rawToken);
  if (token === '') return failWith('INVALID_INPUT', "That doesn't look like an access token.");
  const identity = await client.verifyToken({ token });
  if (!identity.ok) {
    if (identity.error.code === 'TOKEN_REJECTED') {
      return failWith(
        'TOKEN_REJECTED',
        'Instagram refused this token: the platform says it is not valid. Nothing was saved.',
      );
    }
    if (identity.error.code === 'PLATFORM_UNREACHABLE') {
      return failWith(
        'PLATFORM_UNREACHABLE',
        'Instagram did not answer, so nothing was saved. Try again in a minute.',
      );
    }
    return failWith(
      identity.error.code,
      `Instagram refused this token: ${scrubSecret(identity.error.message, token)} Nothing was saved.`,
    );
  }
  return ok(identity.value);
}

/** Long-lived tokens last about 60 days; an absent expiry gets that, not "never". */
export const DEFAULT_TOKEN_DAYS = 60;

/** Anything that carries the token is cut before it reaches a log, a card or a row. */
export const TOKEN_MARKER = '[masked]';

export function scrubSecret(text: string, secret: string): string {
  if (secret.trim() === '') return text;
  return text.split(secret).join(TOKEN_MARKER);
}

export function expiryFrom(expiresAt: Date | undefined, now: Date): Date {
  return expiresAt ?? new Date(now.getTime() + DEFAULT_TOKEN_DAYS * 24 * 60 * 60 * 1000);
}

export function hasExpired(expiresAt: Date | null | undefined, now: Date): boolean {
  return expiresAt !== null && expiresAt !== undefined && expiresAt.getTime() <= now.getTime();
}
