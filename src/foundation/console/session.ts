/** Server-side owner-session gate for U8 Console pages and layouts. */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { openDb, type Db } from '../../db/client';
import { requireOwner, readOwnerSession, type OwnerSession } from '../auth/owner-session';
import { SESSION_COOKIE } from '../auth/session';

export async function requireConsoleOwner(
  returnPath: string,
): Promise<{ db: Db; owner: OwnerSession }> {
  const store = await cookies();
  const cookieValue = store.get(SESSION_COOKIE)?.value;
  const secret = process.env.SESSION_SECRET;
  if (!cookieValue || !secret) {
    redirect(`/signin?next=${encodeURIComponent(returnPath)}`);
  }
  const db = await openDb();
  const session = await readOwnerSession(db, cookieValue, { secret });
  if (!session.ok || !session.value) {
    redirect(`/signin?next=${encodeURIComponent(returnPath)}`);
  }
  const owner = requireOwner(session.value);
  if (!owner.ok) {
    redirect(`/signin?next=${encodeURIComponent(returnPath)}`);
  }
  return { db, owner: owner.value };
}
