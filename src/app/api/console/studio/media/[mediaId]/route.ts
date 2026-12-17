import { consoleGuard, jsonError, ownedProject } from '@/app/api/console/shared';
import { getMedia, MediaError } from '@/foundation/media/store';
import { mediaStorageFromEnv } from '@/foundation/media/storage';

export const dynamic = 'force-dynamic';

function parseRange(
  header: string | null,
  total: number,
): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const startText = match[1] ?? '';
  const endText = match[2] ?? '';
  let start: number;
  let end: number;
  if (startText === '' && endText === '') return 'invalid';
  if (startText === '') {
    const suffix = Number(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(startText);
    end = endText === '' ? total - 1 : Number(endText);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
    return 'invalid';
  }
  return { start, end: Math.min(end, total - 1) };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ mediaId: string }> },
): Promise<Response> {
  const access = await consoleGuard(request);
  if (!access.ok) return access.response;
  const { mediaId } = await context.params;
  const projectId = new URL(request.url).searchParams.get('projectId') ?? '';
  if (projectId.trim() === '') {
    return jsonError('INVALID_INPUT', 'projectId is required.', 400);
  }
  const owned = await ownedProject(access.db, access.owner.ownerId, projectId);
  if (!owned.ok) return owned.response;

  try {
    const storage = mediaStorageFromEnv(process.env);
    const stored = await getMedia(
      access.db,
      owned.projectId,
      mediaId,
      storage === undefined ? {} : { storage },
    );
    const bytes = stored.bytes;
    const total = bytes.byteLength;
    const noticed = parseRange(request.headers.get('range'), total);
    if (noticed === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { 'content-range': `bytes */${total}`, 'accept-ranges': 'bytes' },
      });
    }
    const contentType = stored.media.contentType || 'application/octet-stream';
    if (noticed !== null) {
      const chunk = bytes.slice(noticed.start, noticed.end + 1);
      return new Response(Buffer.from(chunk), {
        status: 206,
        headers: {
          'content-type': contentType,
          'content-length': String(chunk.byteLength),
          'content-range': `bytes ${noticed.start}-${noticed.end}/${total}`,
          'accept-ranges': 'bytes',
          'cache-control': 'private, max-age=60',
        },
      });
    }
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'content-type': contentType,
        'content-length': String(total),
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=60',
      },
    });
  } catch (error) {
    if (error instanceof MediaError && error.code === 'NOT_FOUND') {
      return jsonError('NOT_FOUND', 'That media item was not found in this project.', 404);
    }
    return jsonError('STORAGE_UNAVAILABLE', 'The media file could not be read right now.', 503);
  }
}
