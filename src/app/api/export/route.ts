/**
 * GET /api/export — the owner's copy of everything (u5-face, functional-spec §6).
 *
 * Three controls, in this order: the database is opened, the session is read from
 * the cookie, and `requireOwner` decides. Nothing is streamed before that, so an
 * unauthenticated request receives a JSON refusal and not one row of the ledger.
 *
 * The body is a stream and the response is a download: the file is generated on
 * demand and stored nowhere (security-design §2). What is logged is the record
 * count and the byte count — never a row.
 */

import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import { failureResponse, sessionFromRequest } from '@/foundation/auth/request';
import { exportChunks, exportFilename } from '@/foundation/face/export';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const now = new Date();

    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const filename = exportFilename(now);
    const chunks = exportChunks(db, { now });
    const encoder = new TextEncoder();
    let records = 0;
    let bytes = 0;

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await chunks.next();
          if (next.done) {
            // The one line this route writes: how much, never what.
            logger.info('export.completed', { records, bytes });
            controller.close();
            return;
          }
          records += next.value.rows;
          const encoded = encoder.encode(next.value.text);
          bytes += encoded.byteLength;
          controller.enqueue(encoded);
        } catch (error) {
          // A read that fails mid-stream aborts the download; no partial file is
          // kept anywhere, because nothing was ever written down.
          logger.error('export.failed', { error, records });
          controller.error(error);
        }
      },
      async cancel() {
        await chunks.return?.();
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    logger.error('export.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
