/**
 * Shared u4-content test fixtures.
 *
 * One owner with two projects (A and B), a third project belonging to a second
 * owner (for tenancy/isolation), and real U3 strategy + creative brief rows for
 * each (content plans and items reference them by foreign key). A stub
 * ProviderHub and renderer seam let later steps test the pipeline with no live
 * provider, Canva or Instagram call.
 */

import type { Db } from '../../src/db/client';
import {
  creativeBriefs,
  lifecycleStates,
  projectSettings,
  projects,
  researchReports,
  strategies,
} from '../../src/foundation/db/schema';
import type {
  ModelRequest,
  ModelResponse,
  ProviderHub,
} from '../../src/foundation/provider/hub';
import type { ContentFormat } from '../../src/shared/contracts/v1';
import { resetU1 } from '../fixtures/u1';
import { NOW } from '../setup';
import { clearBrainTables, clearContentTables, clearU2Tables } from '../setup';

export { NOW };

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_OWNER_ID = '33333333-3333-4333-8333-333333333333';
export const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

export const NICHE = 'Personal finance for salaried Indians';

/**
 * Empties everything a content test can touch, including the U1 audit table
 * through the audited reset helper. Content tables go first so the strategy and
 * creative brief foreign keys never need a cascade to reach them.
 */
export async function resetContentDb(db: Db): Promise<void> {
  await clearContentTables(db);
  await clearBrainTables(db);
  await clearU2Tables(db);
  await resetU1(db);
}

export type ContentFixture = {
  ownerId: string;
  otherOwnerId: string;
  projectA: string;
  projectB: string;
  otherProject: string;
  strategyA: string;
  briefA: string;
  strategyB: string;
  briefB: string;
  otherStrategyId: string;
  otherBriefId: string;
  niche: string;
};

async function insertProject(
  db: Db,
  input: { projectId: string; ownerId: string; name: string; at: Date },
): Promise<void> {
  await db.insert(projects).values({
    projectId: input.projectId,
    ownerId: input.ownerId,
    name: input.name,
    niche: NICHE,
    businessModel: 'content',
    autonomyMode: 'Assisted',
    createdAt: input.at,
    updatedAt: input.at,
  });
  await db.insert(projectSettings).values({
    projectId: input.projectId,
    postingCadence: 'daily',
    approvalSlaHours: 24,
    updatedAt: input.at,
  });
  await db.insert(lifecycleStates).values({
    projectId: input.projectId,
    state: 'Active',
    reason: '',
    changedAt: input.at,
  });
}

async function insertStrategyAndBrief(
  db: Db,
  projectId: string,
  at: Date,
  index: number,
): Promise<{ strategyId: string; briefId: string }> {
  const [report] = await db
    .insert(researchReports)
    .values({
      projectId,
      niche: NICHE,
      status: 'Complete',
      provider: 'openai',
      model: 'gpt-a',
      createdAt: at,
    })
    .returning({ reportId: researchReports.reportId });
  if (!report) throw new Error('research_report insert returned no row');

  const [strategy] = await db
    .insert(strategies)
    .values({
      projectId,
      reportId: report.reportId,
      niche: NICHE,
      audience: 'Salaried Indians aged 25–35',
      offer: { kind: 'affiliate', proposition: 'A budgeting toolkit for salaried Indians' },
      angle: `Show the first salary-month budget (fixture ${index})`,
      alternatives: [
        { title: 'Own product', summary: 'Sell a budget kit', tradeoff: 'Needs manufacturing time' },
        { title: 'Content only', summary: 'Grow reach first', tradeoff: 'Slower to revenue' },
      ],
      sources: [
        { url: 'https://example.com/a', title: 'Example A', accessedAt: at.toISOString() },
      ],
      createdAt: at,
    })
    .returning({ strategyId: strategies.strategyId });
  if (!strategy) throw new Error('strategy insert returned no row');

  const [brief] = await db
    .insert(creativeBriefs)
    .values({
      strategyId: strategy.strategyId,
      projectId,
      format: index % 2 === 0 ? 'carousel' : 'single_image',
      objective: 'Get saves',
      keyMessage: 'One page budget',
      callToAction: 'Save this',
      mustInclude: ['the template'],
      mustAvoid: ['guaranteed returns'],
    })
    .returning({ briefId: creativeBriefs.briefId });
  if (!brief) throw new Error('creative_brief insert returned no row');

  return { strategyId: strategy.strategyId, briefId: brief.briefId };
}

/**
 * Seeds the deterministic content fixture: one owner with projects A and B,
 * one other owner with `otherProject`, and a real strategy + brief per project.
 */
export async function seedContent(
  db: Db,
  options: { now?: Date } = {},
): Promise<ContentFixture> {
  const at = options.now ?? NOW;
  await resetContentDb(db);

  await insertProject(db, { projectId: PROJECT_A, ownerId: OWNER_ID, name: 'Alpha', at });
  await insertProject(db, { projectId: PROJECT_B, ownerId: OWNER_ID, name: 'Beta', at });
  await insertProject(db, {
    projectId: PROJECT_OTHER,
    ownerId: OTHER_OWNER_ID,
    name: 'Gamma',
    at,
  });

  const a = await insertStrategyAndBrief(db, PROJECT_A, at, 0);
  const b = await insertStrategyAndBrief(db, PROJECT_B, at, 1);
  const other = await insertStrategyAndBrief(db, PROJECT_OTHER, at, 2);

  return {
    ownerId: OWNER_ID,
    otherOwnerId: OTHER_OWNER_ID,
    projectA: PROJECT_A,
    projectB: PROJECT_B,
    otherProject: PROJECT_OTHER,
    strategyA: a.strategyId,
    briefA: a.briefId,
    strategyB: b.strategyId,
    briefB: b.briefId,
    otherStrategyId: other.strategyId,
    otherBriefId: other.briefId,
    niche: NICHE,
  };
}

/* -------------------------------------------------------------------------- *
 * ProviderHub stub seam — no test ever calls a live provider.
 * -------------------------------------------------------------------------- */

export type StubHub = ProviderHub & { requests: ModelRequest[] };
export type HubHandler = (
  request: ModelRequest,
  index: number,
) => ModelResponse | Promise<ModelResponse>;

export function hubResponse(
  provider: string,
  model: string,
  output: unknown,
  overrides: Partial<ModelResponse> = {},
): ModelResponse {
  return {
    reservationId: 'res-test',
    provider,
    model,
    qualityEvidence: { score: 0.9, basis: 'test fixture', evaluatedAt: NOW.toISOString() },
    costActualMinor: 0,
    overageMinor: 0,
    hardLimitBreached: false,
    usage: {},
    output,
    ...overrides,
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

/* -------------------------------------------------------------------------- *
 * Renderer stub seam — later steps pass this where a renderer is configured.
 * -------------------------------------------------------------------------- */

export type RendererMediaStub = {
  bytes: Uint8Array;
  contentType: string;
  kind: 'image' | 'carousel_slide' | 'reel';
};

export type RendererResultStub = {
  media: RendererMediaStub[];
  metadata: {
    width: number;
    height: number;
    fps: number;
    frames: number;
    durationMs: number;
  };
};

export type RendererStubInput = {
  format: ContentFormat;
  caption: string;
  objective?: string;
  slideCount?: number;
};

export type RendererStub = {
  render(input: RendererStubInput): Promise<RendererResultStub>;
};

/** Minimal PNG signature bytes for a stubbed renderer result. */
export function pngStubBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}

export function stubRenderer(
  handler?: (input: RendererStubInput) => RendererResultStub | Promise<RendererResultStub>,
): RendererStub {
  return {
    async render(input) {
      if (handler) return handler(input);
      const media: RendererMediaStub[] = [
        { bytes: pngStubBytes(), contentType: 'image/png', kind: 'image' },
      ];
      return {
        media,
        metadata: { width: 1080, height: 1080, fps: 0, frames: 1, durationMs: 0 },
      };
    },
  };
}
