/**
 * Operator helper: run the deployed application's own agent-generated Reel path
 * against whatever environment this process is given (production DB, live
 * model, Supabase Storage). It only creates a draft/review item; it NEVER
 * publishes, sends a DM or charges.
 *
 * Usage:
 *   npx tsx scripts/generate-reel.ts <projectId> "<business objective>" [--request-id <id>] [--out <file.mp4>]
 *
 * The caller supplies DATABASE_URL, MODEL_API_KEY/ENDPOINT/ID/MODEL_LIVE=1,
 * SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY/SUPABASE_MEDIA_BUCKET, APP_ORIGIN.
 */
import { writeFileSync } from 'node:fs';
import { openDb } from '../src/db/client';
import { generateReel } from '../src/foundation/reel/creator';
import { getMedia } from '../src/foundation/media/store';
import { mediaStorageFromEnv } from '../src/foundation/media/storage';
import { inspectMp4, isValidH264Mp4 } from '../src/foundation/content/renderer';

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const projectId = process.argv[2] ?? '';
  const objective = process.argv[3] ?? '';
  const requestId = argValue('--request-id');
  const outFile = argValue('--out');
  if (!projectId || !objective) {
    process.stderr.write('Usage: npx tsx scripts/generate-reel.ts <projectId> "<objective>" [--request-id <id>] [--out <file.mp4>]\n');
    process.exit(1);
  }
  const db = await openDb();
  const startedAt = Date.now();
  const result = await generateReel(db, projectId, {
    objective,
    ...(requestId ? { requestId } : {}),
  });
  const elapsedMs = Date.now() - startedAt;
  let video: { width: number | null; height: number | null; durationMs: number | null; frameCount: number | null; validH264: boolean; bytes: number } | null = null;
  if (result.mediaId) {
    const storage = mediaStorageFromEnv(process.env);
    const stored = await getMedia(db, projectId, result.mediaId, storage ? { storage } : {});
    const info = inspectMp4(stored.bytes);
    video = {
      width: info.width,
      height: info.height,
      durationMs: info.durationMs,
      frameCount: info.frameCount,
      validH264: isValidH264Mp4(stored.bytes),
      bytes: stored.bytes.byteLength,
    };
    if (outFile) writeFileSync(outFile, stored.bytes);
  }
  process.stdout.write(
    JSON.stringify(
      {
        elapsedMs,
        reused: result.reused ?? false,
        result,
        video,
      },
      null,
      2,
    ) + '\n',
  );
}

main().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERROR';
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(JSON.stringify({ ok: false, code, message }) + '\n');
  process.exit(1);
});
