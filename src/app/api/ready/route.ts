import { NextResponse } from 'next/server';
import { evaluateReadiness, createDefaultReadinessChecks, type ReadyChecks } from '@/foundation/operations/readiness';
import type { OpsLogger } from '@/foundation/operations/types';

const readinessLogger: OpsLogger = (record) => {
  console.info(JSON.stringify(record));
};

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

/** Test seam only: lets tests inject readiness checks without live storage/DB. */
let testChecksOverride: ReadyChecks | null = null;
export function __setReadyChecksForTest(checks: ReadyChecks | null): void {
  testChecksOverride = checks;
}

export async function GET(): Promise<Response> {
  try {
    const checks = testChecksOverride ?? createDefaultReadinessChecks();
    const result = await evaluateReadiness({ checks, logger: readinessLogger });
    return NextResponse.json(result, {
      status: result.status === 'ok' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    // evaluateReadiness never throws, but keep the endpoint closed/fail-safe.
    return NextResponse.json(
      { status: 'degraded', checks: { database: 'fail', storage: 'fail', queue: 'fail' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
