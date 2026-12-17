/**
 * Shared u3-brain test fixtures: a stub ProviderHub seam and a complete
 * research run built through the real research desk and PGlite database.
 */

import type { Db } from '../../src/db/client';
import type { ResearchSection } from '../../src/foundation/brain/brainRepo';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import type {
  ModelRequest,
  ModelResponse,
  ProviderHub,
} from '../../src/foundation/provider/hub';
import { NOW } from '../setup';

export const ACCESSED_AT = '2026-12-10T09:00:00.000Z';
export const NICHE = 'Personal finance for salaried Indians';

export type StubHub = ProviderHub & { requests: ModelRequest[] };

export type HubHandler = (
  request: ModelRequest,
  index: number,
) => ModelResponse | Promise<ModelResponse>;

export function hubResponse(provider: string, model: string, output: unknown): ModelResponse {
  return {
    reservationId: 'res-test',
    provider,
    model,
    qualityEvidence: {
      score: 0.9,
      basis: 'test fixture',
      evaluatedAt: NOW.toISOString(),
    },
    costActualMinor: 0,
    overageMinor: 0,
    hardLimitBreached: false,
    usage: {},
    output,
  };
}

export function stubHub(handler: HubHandler): StubHub {
  const requests: ModelRequest[] = [];
  const complete = async (request: ModelRequest): Promise<ModelResponse> => {
    requests.push(request);
    return handler(request, requests.length - 1);
  };
  return { requests, complete, generate: complete };
}

export type SearchRequestInput = {
  reportId: string;
  niche: string;
  section: ResearchSection;
  query: string;
  followUp: boolean;
};

export function searchInput(request: ModelRequest): SearchRequestInput {
  return request.input as SearchRequestInput;
}

export type RawClaimFixture = {
  claim: string;
  url?: string;
  title?: string;
  excerpt?: string;
  accessedAt?: string;
};

export function aClaimFor(
  section: string,
  overrides: Partial<RawClaimFixture> = {},
): RawClaimFixture {
  return {
    claim: `Sourced claim about ${section}`,
    url: `https://example.org/${section}`,
    title: `${section} source`,
    excerpt: `Evidence for ${section}`,
    accessedAt: ACCESSED_AT,
    ...overrides,
  };
}

export function claimsForRequest(
  request: ModelRequest,
  extras: unknown[] = [],
): { claims: unknown[] } {
  const input = searchInput(request);
  const base = input.followUp
    ? aClaimFor(input.section, { url: `https://example.org/followup-${input.section}` })
    : aClaimFor(input.section);
  return { claims: [base, ...extras] };
}

/** Runs one full research run whose stub hub yields one sourced claim per section. */
export async function aCompleteResearch(
  db: Db,
  projectId: string,
  options: { niche?: string } = {},
): Promise<{ result: Awaited<ReturnType<typeof runResearch>>; hub: StubHub }> {
  const hub = stubHub((request) => hubResponse('openai', 'gpt-a', claimsForRequest(request)));
  const result = await runResearch(db, projectId, hub, {
    niche: options.niche ?? NICHE,
  });
  if (result.report.status !== 'Complete') {
    throw new Error(`fixture expected Complete research, got ${result.report.status}`);
  }
  return { result, hub };
}

/** A valid reasoning-hub strategy response in the C8 shape. */
export function strategyResponseOutput(): Record<string, unknown> {
  return {
    niche: NICHE,
    audience: 'Salaried Indians aged 25-35',
    offer: {
      kind: 'affiliate',
      proposition: 'A budgeting toolkit for salaried Indians',
    },
    angle: 'Show the first salary-month budget on one page',
    alternatives: [
      {
        title: 'Own product',
        summary: 'Sell an own budget kit',
        tradeoff: 'Needs manufacturing time',
      },
      {
        title: 'Content only',
        summary: 'Grow reach first',
        tradeoff: 'Slower to revenue',
      },
    ],
    brief: {
      format: 'carousel',
      objective: 'Get saves',
      keyMessage: 'One page budget',
      callToAction: 'Save this',
      mustInclude: ['the template'],
      mustAvoid: ['guaranteed returns'],
    },
  };
}

/** Creates a Complete report, Strategy and CreativeBrief for a project fixture. */
export async function aCompleteStrategy(
  db: Db,
  projectId: string,
): Promise<{
  report: Awaited<ReturnType<typeof createStrategy>>['report'];
  strategy: Awaited<ReturnType<typeof createStrategy>>['strategy'];
  brief: Awaited<ReturnType<typeof createStrategy>>['brief'];
  hub: StubHub;
}> {
  const { result } = await aCompleteResearch(db, projectId);
  const hub = stubHub(() => hubResponse('openai', 'gpt-a', strategyResponseOutput()));
  const created = await createStrategy(db, projectId, hub, result.report.reportId);
  return { report: created.report, strategy: created.strategy, brief: created.brief, hub };
}
