/**
 * Route dependency seam for u4-content.
 *
 * Production uses U2's ProviderHub, the built-in local renderer, the shared
 * logger and the real evaluateItem. Tests inject stubbed hub/evaluator/renderer/
 * canva seam/clock/logger here so no route test ever calls a live provider,
 * Canva or other external service.
 */

import { createProviderHub, type ProviderHub } from '../provider/hub';
import type { Db } from '../db/client';
import { mediaStorageFromEnv, type MediaStorage } from '../media/storage';
import type { MediaStore } from '../media/store';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { evaluateItem } from './evaluator';
import { localRenderer, type ContentRenderer } from './renderer';
import type {
  CanvaHealth,
  GeminiBudget,
  RenderServiceDeps,
} from './renderService';

export type ContentRuntimeDeps = {
  hub?: ProviderHub;
  evaluator?: typeof evaluateItem;
  renderer?: ContentRenderer;
  canvaRenderer?: ContentRenderer;
  canva?: ContentRenderer;
  canvaHealth?: CanvaHealth;
  canvaHealthy?: CanvaHealth;
  geminiBudgetApproved?: GeminiBudget;
  budgetApproved?: GeminiBudget;
  geminiApproved?: boolean;
  now?: () => Date;
  logger?: Logger;
  storage?: MediaStorage;
  media?: MediaStore;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
};

let testDeps: ContentRuntimeDeps | null = null;

/** Test seam only: replace the runtime dependencies; pass null to reset. */
export function configureContentDepsForTests(deps: ContentRuntimeDeps | null): void {
  testDeps = deps;
}

export const configureContentRuntimeForTests = configureContentDepsForTests;

export function resetContentDepsForTests(): void {
  testDeps = null;
}

export type ResolvedContentRuntime = {
  hub: ProviderHub;
  evaluator: typeof evaluateItem;
  renderer: ContentRenderer;
  canvaRenderer?: ContentRenderer;
  canva?: ContentRenderer;
  canvaHealthy: CanvaHealth;
  geminiBudgetApproved?: GeminiBudget;
  budgetApproved?: GeminiBudget;
  geminiApproved?: boolean;
  now: () => Date;
  logger: Logger;
  storage?: MediaStorage;
  media?: MediaStore;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
  /** Ready-to-spread dependencies for startRender/runRenderJob. */
  renderDeps: RenderServiceDeps;
};

export function resolveContentDeps(db: Db): ResolvedContentRuntime {
  const now = testDeps?.now ?? (() => new Date());
  const hub = testDeps?.hub ?? createProviderHub({ db, now });
  const evaluator = testDeps?.evaluator ?? evaluateItem;
  const renderer = testDeps?.renderer ?? localRenderer;
  const logger = testDeps?.logger ?? sharedLogger;
  const canvaHealthy = testDeps?.canvaHealthy ?? testDeps?.canvaHealth ?? false;
  const canvaRenderer = testDeps?.canvaRenderer ?? testDeps?.canva;
  // Production stores rendered media in the Supabase private media bucket when
  // configured; tests inject a memory storage adapter through the test seam.
  const storage = testDeps?.storage ?? mediaStorageFromEnv(process.env);

  const renderDeps: RenderServiceDeps = {
    renderer,
    canvaHealthy,
    hub,
    now,
    logger,
    ...(canvaRenderer === undefined ? {} : { canvaRenderer }),
    ...(testDeps?.geminiBudgetApproved === undefined
      ? {}
      : { geminiBudgetApproved: testDeps.geminiBudgetApproved }),
    ...(testDeps?.budgetApproved === undefined
      ? {}
      : { budgetApproved: testDeps.budgetApproved }),
    ...(testDeps?.geminiApproved === undefined
      ? {}
      : { geminiApproved: testDeps.geminiApproved }),
    ...(storage === undefined ? {} : { storage }),
    ...(testDeps?.media === undefined ? {} : { media: testDeps.media }),
    ...(testDeps?.costCeilingMinor === undefined
      ? {}
      : { costCeilingMinor: testDeps.costCeilingMinor }),
    ...(testDeps?.qualityTarget === undefined
      ? {}
      : { qualityTarget: testDeps.qualityTarget }),
  };

  return {
    hub,
    evaluator,
    renderer,
    ...(canvaRenderer === undefined ? {} : { canvaRenderer, canva: canvaRenderer }),
    canvaHealthy,
    ...(testDeps?.geminiBudgetApproved === undefined
      ? {}
      : { geminiBudgetApproved: testDeps.geminiBudgetApproved }),
    ...(testDeps?.budgetApproved === undefined
      ? {}
      : { budgetApproved: testDeps.budgetApproved }),
    ...(testDeps?.geminiApproved === undefined
      ? {}
      : { geminiApproved: testDeps.geminiApproved }),
    now,
    logger,
    ...(storage === undefined ? {} : { storage }),
    ...(testDeps?.media === undefined ? {} : { media: testDeps.media }),
    ...(testDeps?.costCeilingMinor === undefined
      ? {}
      : { costCeilingMinor: testDeps.costCeilingMinor }),
    ...(testDeps?.qualityTarget === undefined
      ? {}
      : { qualityTarget: testDeps.qualityTarget }),
    renderDeps,
  };
}

export const resolveContentRuntime = resolveContentDeps;
