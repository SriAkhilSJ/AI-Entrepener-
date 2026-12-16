/**
 * U1 read-only owner identity port for U8 Console.
 * Reads only the AccessGate `account` row's id and email — never the password hash.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { accounts } from '../../db/schema';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OwnerIdentity = { ownerId: string; email: string };

export async function readOwnerIdentity(db: Db, ownerId: string): Promise<OwnerIdentity | null> {
  if (typeof ownerId !== 'string' || !UUID_RE.test(ownerId.trim())) return null;
  const [row] = await db
    .select({ ownerId: accounts.accountId, email: accounts.email })
    .from(accounts)
    .where(eq(accounts.accountId, ownerId.trim()))
    .limit(1);
  return row ? { ownerId: row.ownerId, email: row.email } : null;
}
