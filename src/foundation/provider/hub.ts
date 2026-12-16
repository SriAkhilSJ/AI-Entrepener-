/**
 * ProviderHub (C4, W2) — reserve → hard limit → operation row → dispatch → settle/release.
 *
 * The hub is the only caller of Ledger.reserve. No provider call is made
 * without a successful reservation; every response records provider, model,
 * quality evidence, actual cost and usage; and no failure silently falls back
 * to another provider.
 */

import { and, eq, isNull } from 'drizzle-orm';

import { logger as sharedLogger, type Logger } from '../../shared/logger';
import type { Db } from '../db/client';
import { projects } from '../db/schema';
import {
  moneyExceptions,
  operations,
  overages,
  settlements,
  type Capability,
} from '../db/u2-schema';
import { scope } from '../db/tenancy';
import {
  openException,
  release,
  reserve,
  settle,
  type Reservation,
} from '../ledger/ledger';
import { getSecret } from '../secret/store';
import { capabilityTimeoutMs, MAX_ATTEMPTS, reservationExpiresAt } from './capability';
import { choose } from './selection';
import type { OperationSnapshot } from './operations';
import { clientForConfigEntry } from './clients';
import {
  ProviderError,
  type ProviderCallResult,
  type ProviderClient,
  type ProviderUsage,
  type QualityEvidence,
  type QualityTarget,
} from './types';

export type ModelRequest = {
  projectId: string;
  capability: Capability;
  operationRef: string;
  qualityTarget: QualityTarget;
  costCeilingMinor: number;
  input: unknown;
  jobId?: string;
  override?: boolean | { approved: boolean; [key: string]: unknown } | null;
  /** W8 immutable confirmed-operation snapshot (additive U8 Console port). */
  confirmedOperation?: OperationSnapshot;
};

export type ModelResponse = {
  reservationId: string;
  provider: string;
  model: string;
  qualityEvidence: QualityEvidence;
  costActualMinor: number;
  overageMinor: number;
  hardLimitBreached: boolean;
  usage: ProviderUsage;
  output: unknown;
};

export interface ProviderHub {
  complete(request: ModelRequest): Promise<ModelResponse>;
  generate(request: ModelRequest): Promise<ModelResponse>;
}

export type ProviderHubOptions = {
  db: Db;
  now?: () => Date;
  clients?: Record<string, ProviderClient>;
  fetchImpl?: typeof fetch;
  logger?: Logger;
  getProviderKey?: (projectId: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
};

const CAPABILITIES: readonly Capability[] = [
  'reasoning',
  'copy',
  'image',
  'video',
  'search',
  'render',
];

async function defaultProviderKey(db: Db, projectId: string): Promise<string> {
  const [project] = await db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.projectId, projectId))
    .limit(1);
  if (!project) {
    throw new ProviderError({
      code: 'PROVIDER_REJECTED',
      message: 'Project not found for provider call.',
      retryable: false,
    });
  }
  const secret = await getSecret(db, { ownerId: project.ownerId, projectId }, 'provider_key');
  // Reveal into a local variable only; it is never placed on a request, log or response.
  return secret.reveal();
}

function validateRequest(request: ModelRequest): {
  projectId: string;
  operationRef: string;
  costCeilingMinor: number;
  qualityTarget: QualityTarget;
} {
  const projectId = scope(request.projectId).projectId;
  if (typeof request.operationRef !== 'string' || request.operationRef.trim() === '') {
    throw new ProviderError({
      code: 'PROVIDER_REJECTED',
      message: 'operationRef is required.',
      retryable: false,
    });
  }
  if (!CAPABILITIES.includes(request.capability)) {
    throw new ProviderError({
      code: 'PROVIDER_REJECTED',
      message: `Unknown capability ${String(request.capability)}.`,
      retryable: false,
    });
  }
  if (!Number.isInteger(request.costCeilingMinor) || request.costCeilingMinor < 0) {
    throw new ProviderError({
      code: 'PROVIDER_REJECTED',
      message: 'costCeilingMinor must be a non-negative integer in paise.',
      retryable: false,
    });
  }
  const qualityTarget: QualityTarget =
    request.qualityTarget === 'good' ? 'good' : 'best';
  return {
    projectId,
    operationRef: request.operationRef.trim(),
    costCeilingMinor: request.costCeilingMinor,
    qualityTarget,
  };
}

function safeErrorCode(error: unknown): string {
  if (error instanceof ProviderError) return error.code;
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    const code = (error as { code: string }).code;
    return /^[A-Z0-9_]{1,48}$/.test(code) ? code : 'UNKNOWN';
  }
  return 'UNKNOWN';
}

export function createProviderHub(options: ProviderHubOptions): ProviderHub {
  const db = options.db;
  const nowFn = options.now ?? (() => new Date());
  const log = options.logger ?? sharedLogger;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const getKey =
    options.getProviderKey ??
    ((projectId: string) => defaultProviderKey(db, projectId));

  async function writeOperationDispatched(input: {
    projectId: string;
    operationRef: string;
    jobId?: string;
    provider: string;
    model: string;
    qualityEvidence: QualityEvidence;
    dispatchedAt: Date;
  }): Promise<void> {
    await db
      .insert(operations)
      .values({
        projectId: input.projectId,
        operationRef: input.operationRef,
        jobId: input.jobId ?? null,
        provider: input.provider,
        model: input.model,
        qualityEvidence: input.qualityEvidence as unknown as Record<string, unknown>,
        usage: null,
        state: 'dispatched',
        dispatchedAt: input.dispatchedAt,
      })
      .onConflictDoUpdate({
        target: [operations.projectId, operations.operationRef],
        set: {
          provider: input.provider,
          model: input.model,
          qualityEvidence: input.qualityEvidence as unknown as Record<string, unknown>,
          state: 'dispatched',
          dispatchedAt: input.dispatchedAt,
        },
      });
  }

  async function recordOperationOutcome(input: {
    projectId: string;
    operationRef: string;
    provider: string;
    model: string;
    qualityEvidence: QualityEvidence;
    usage: ProviderUsage;
  }): Promise<void> {
    await db
      .update(operations)
      .set({
        provider: input.provider,
        model: input.model,
        qualityEvidence: input.qualityEvidence as unknown as Record<string, unknown>,
        usage: input.usage as unknown as Record<string, unknown>,
      })
      .where(
        and(
          eq(operations.projectId, input.projectId),
          eq(operations.operationRef, input.operationRef),
        ),
      );
  }

  async function run(request: ModelRequest): Promise<ModelResponse> {
    const { projectId, operationRef, costCeilingMinor, qualityTarget } = validateRequest(request);
    const capability = request.capability;
    const startedAt = Date.now();
    const at = nowFn();

    const selection = await choose(db, {
      projectId,
      capability,
      costCeilingMinor,
      qualityTarget,
      now: at,
      override: request.override,
    });
    log.info('provider.selection', {
      projectId,
      capability,
      chosen: selection.provider,
      score: selection.qualityEvidence.score,
      basis: selection.qualityEvidence.basis,
      coldStart: selection.coldStart,
    });

    const confirmed = request.confirmedOperation;
    if (confirmed) {
      const operationMatches =
        request.operationRef === confirmed.operationRef ||
        request.operationRef.startsWith(`${confirmed.operationRef}:`);
      const evidenceMatches =
        confirmed.qualityEvaluation.score === selection.qualityEvidence.score &&
        confirmed.qualityEvaluation.basis === selection.qualityEvidence.basis &&
        confirmed.qualityEvaluation.evaluatedAt === selection.qualityEvidence.evaluatedAt;
      if (
        confirmed.projectId !== projectId ||
        confirmed.capability !== capability ||
        !operationMatches ||
        confirmed.provider !== selection.provider ||
        confirmed.model !== selection.model ||
        confirmed.estimateMinor !== selection.estimateMinor ||
        !evidenceMatches
      ) {
        throw new ProviderError({
          code: 'CONFIRMATION_STALE',
          message: 'The provider, model, quality or estimate changed since this operation was confirmed. Review the updated preview.',
          retryable: false,
          provider: selection.provider,
          capability,
        });
      }
    }

    const reserveMinor = Math.min(costCeilingMinor, selection.estimateMinor);
    const expiresAt = reservationExpiresAt(capability, at);
    let reservation: Reservation;
    try {
      reservation = await reserve(db, projectId, reserveMinor, operationRef, expiresAt, {
        capability,
        ceilingMinor: costCeilingMinor,
        now: nowFn,
        ...(confirmed?.overCapAuthorizationId
          ? {
              authorizationId: confirmed.overCapAuthorizationId,
              authorizedOperationRef: confirmed.operationRef,
              requireAuthorization: true,
            }
          : {}),
      });
    } catch (error) {
      // CAP_REACHED / OVERAGE_UNACKNOWLEDGED / MONEY_EXCEPTION_OPEN: no call is made.
      throw error;
    }
    if (!reservation || typeof reservation.reservationId !== 'string' || reservation.reservationId === '') {
      throw new ProviderError({
        code: 'RESERVATION_REQUIRED',
        message: 'A provider call requires a live reservation.',
        retryable: false,
        provider: selection.provider,
      });
    }

    // A closed reservation is never dispatched: a settled replay returns the
    // persisted Settlement, and a released reservation is refused.
    if (reservation.state === 'settled') {
      const [existingSettlement] = await db
        .select()
        .from(settlements)
        .where(eq(settlements.reservationId, reservation.reservationId))
        .limit(1);
      if (!existingSettlement) {
        throw new ProviderError({
          code: 'PROVIDER_REJECTED',
          message: 'Settled reservation has no persisted settlement.',
          retryable: false,
          provider: selection.provider,
          capability,
        });
      }
      const [operation] = await db
        .select()
        .from(operations)
        .where(
          and(eq(operations.projectId, projectId), eq(operations.operationRef, operationRef)),
        )
        .limit(1);
      const storedEvidence = operation?.qualityEvidence as Partial<QualityEvidence> | null | undefined;
      const qualityEvidence: QualityEvidence =
        storedEvidence &&
        typeof storedEvidence.score === 'number' &&
        typeof storedEvidence.basis === 'string' &&
        typeof storedEvidence.evaluatedAt === 'string'
          ? {
              score: storedEvidence.score,
              basis: storedEvidence.basis,
              evaluatedAt: storedEvidence.evaluatedAt,
            }
          : selection.qualityEvidence;
      const replayUsage: ProviderUsage =
        operation?.usage !== null && typeof operation?.usage === 'object'
          ? (operation.usage as ProviderUsage)
          : {};
      const replayProvider = operation?.provider ?? selection.provider;
      const replayModel = operation?.model ?? selection.model;
      log.info('provider.call.replay', {
        projectId,
        capability,
        provider: replayProvider,
        model: replayModel,
        actualMinor: existingSettlement.actualMinor,
        overageMinor: existingSettlement.overageMinor,
        outcome: 'settled',
      });
      return {
        reservationId: reservation.reservationId,
        provider: replayProvider,
        model: replayModel,
        qualityEvidence,
        costActualMinor: existingSettlement.actualMinor,
        overageMinor: existingSettlement.overageMinor,
        hardLimitBreached: existingSettlement.hardLimitBreached,
        usage: replayUsage,
        output: null,
      };
    }
    if (reservation.state === 'released') {
      throw new ProviderError({
        code: 'RESERVATION_CLOSED',
        message: 'The reservation for this operation was already released.',
        retryable: false,
        provider: selection.provider,
        capability,
      });
    }
    if (at.getTime() >= new Date(reservation.expiresAt).getTime()) {
      throw new ProviderError({
        code: 'RESERVATION_CLOSED',
        message: 'The reservation window has closed.',
        retryable: false,
        provider: selection.provider,
        capability,
      });
    }

    // An open money exception or unacknowledged overage blocks dispatch even
    // when an open reservation already exists (the ledger returns it unchanged).
    const [openExceptionRow] = await db
      .select({ exceptionId: moneyExceptions.exceptionId })
      .from(moneyExceptions)
      .where(
        and(eq(moneyExceptions.projectId, projectId), isNull(moneyExceptions.resolvedAt)),
      )
      .orderBy(moneyExceptions.openedAt, moneyExceptions.exceptionId)
      .limit(1);
    if (openExceptionRow) {
      throw new ProviderError({
        code: 'MONEY_EXCEPTION_OPEN',
        message: 'An open money exception blocks provider calls for this project.',
        retryable: false,
        provider: selection.provider,
        capability,
      });
    }
    const [unacknowledgedOverage] = await db
      .select({ overageId: overages.overageId })
      .from(overages)
      .where(and(eq(overages.projectId, projectId), isNull(overages.acknowledgedAt)))
      .orderBy(overages.openedAt, overages.overageId)
      .limit(1);
    if (unacknowledgedOverage) {
      throw new ProviderError({
        code: 'OVERAGE_UNACKNOWLEDGED',
        message: 'An unacknowledged overage blocks new provider calls for this project.',
        retryable: false,
        provider: selection.provider,
        capability,
      });
    }

    const client =
      options.clients?.[selection.provider] ??
      clientForConfigEntry(selection.config, {
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });

    // Before dispatch: the provider must be able to bound its own charge.
    if (!client.supportsHardLimit || !selection.config.supportsHardLimit) {
      await release(
        db,
        reservation.reservationId,
        'provider cannot enforce a hard cost ceiling',
        {
          kind: 'pre_send_failure',
          detail: 'refused before dispatch: provider exposes no hard output limit',
        },
        { now: nowFn },
      );
      throw new ProviderError({
        code: 'COST_CEILING_NOT_SUPPORTED',
        message: `Provider ${selection.provider} cannot enforce the cost ceiling for ${capability}.`,
        retryable: false,
        provider: selection.provider,
        capability,
        preSend: true,
      });
    }

    const hardLimit = { budgetMinor: reservation.reservedMinor };

    // The Operation row exists before the network call, so a killed process leaves evidence.
    await writeOperationDispatched({
      projectId,
      operationRef,
      ...(request.jobId === undefined ? {} : { jobId: request.jobId }),
      provider: selection.provider,
      model: selection.model,
      qualityEvidence: selection.qualityEvidence,
      dispatchedAt: at,
    });

    let apiKey: string;
    try {
      apiKey = await getKey(projectId);
    } catch (error) {
      await release(
        db,
        reservation.reservationId,
        'provider key unavailable before dispatch',
        { kind: 'pre_send_failure', detail: 'dispatch did not start: provider key could not be read' },
        { now: nowFn },
      );
      log.warn('provider.call', {
        projectId,
        capability,
        provider: selection.provider,
        model: selection.model,
        estimateMinor: selection.estimateMinor,
        actualMinor: 0,
        overageMinor: 0,
        durationMs: Date.now() - startedAt,
        outcome: safeErrorCode(error),
      });
      throw error;
    }

    let response: ProviderCallResult | undefined;
    let lastError: ProviderError | undefined;
    const totalAttempts = MAX_ATTEMPTS + 1;

    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      try {
        response = await client.call(
          {
            projectId,
            capability,
            operationRef,
            provider: selection.provider,
            model: selection.model,
            input: request.input,
            qualityEvidence: selection.qualityEvidence,
            hardLimit,
          },
          {
            apiKey,
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
            timeoutMs: capabilityTimeoutMs(capability),
          },
        );
        break;
      } catch (rawError) {
        const error =
          rawError instanceof ProviderError
            ? rawError
            : new ProviderError({
                code: 'PROVIDER_UNAVAILABLE',
                message: `Provider ${selection.provider} failed.`,
                retryable: false,
                provider: selection.provider,
              });
        lastError = error;
        const canRetry =
          error.code === 'PROVIDER_UNAVAILABLE' &&
          error.retryable &&
          attempt < totalAttempts - 1;
        if (!canRetry) break;
        const waitMs = 10 * (attempt + 1) + Math.floor(Math.random() * 10);
        await sleep(waitMs);
        // Every retry reuses the same operationRef and reservation; renew its window if needed.
        try {
          const retryAt = nowFn();
          const renewed = await reserve(
            db,
            projectId,
            reserveMinor,
            operationRef,
            reservationExpiresAt(capability, retryAt),
            {
              capability,
              ceilingMinor: costCeilingMinor,
              now: nowFn,
              ...(confirmed?.overCapAuthorizationId
                ? {
                    authorizationId: confirmed.overCapAuthorizationId,
                    authorizedOperationRef: confirmed.operationRef,
                    requireAuthorization: true,
                  }
                : {}),
            },
          );
          if (
            renewed.state !== 'open' ||
            retryAt.getTime() >= new Date(renewed.expiresAt).getTime()
          ) {
            lastError = new ProviderError({
              code: 'RESERVATION_CLOSED',
              message: 'The reservation closed before a retry could be dispatched.',
              retryable: false,
              provider: selection.provider,
              capability,
            });
            break;
          }
        } catch (renewError) {
          lastError =
            renewError instanceof ProviderError
              ? renewError
              : error;
          break;
        }
      }
    }

    if (!response) {
      const error =
        lastError ??
        new ProviderError({
          code: 'PROVIDER_UNAVAILABLE',
          message: `Provider ${selection.provider} failed.`,
          retryable: false,
          provider: selection.provider,
        });

      if (error.code === 'RESERVATION_CLOSED') {
        throw error;
      }
      if (error.preSend === true) {
        await release(
          db,
          reservation.reservationId,
          'provider call failed before reaching the provider',
          { kind: 'pre_send_failure', detail: `provider call refused before send: ${error.code}` },
          { now: nowFn },
        );
      } else if (error.confirmedNoCharge === true || error.code === 'PROVIDER_CONFIRMED_NO_CHARGE') {
        await release(
          db,
          reservation.reservationId,
          'provider confirmed no charge',
          {
            kind: 'provider_confirmation',
            reference: error.providerCode ?? `confirmed-no-charge:${operationRef}`,
          },
          { now: nowFn },
        );
      } else {
        // A timeout or unreadable cost is never released on assumption.
        await openException(db, projectId, operationRef, { now: nowFn });
      }

      log.warn('provider.call', {
        projectId,
        capability,
        provider: selection.provider,
        model: selection.model,
        estimateMinor: selection.estimateMinor,
        actualMinor: 0,
        overageMinor: 0,
        durationMs: Date.now() - startedAt,
        outcome: error.code,
      });
      throw error;
    }

    const costActualMinor = response.costActualMinor;
    if (
      typeof costActualMinor !== 'number' ||
      !Number.isFinite(costActualMinor) ||
      !Number.isInteger(costActualMinor) ||
      costActualMinor < 0
    ) {
      await openException(db, projectId, operationRef, { now: nowFn });
      const error = new ProviderError({
        code: 'COST_UNREADABLE',
        message: `Provider ${selection.provider} returned no readable cost; the operation is a money exception.`,
        retryable: false,
        provider: selection.provider,
      });
      log.warn('provider.call', {
        projectId,
        capability,
        provider: selection.provider,
        model: selection.model,
        estimateMinor: selection.estimateMinor,
        actualMinor: 0,
        overageMinor: 0,
        durationMs: Date.now() - startedAt,
        outcome: error.code,
      });
      throw error;
    }

    const provider = response.provider ?? selection.provider;
    const model = response.model ?? selection.model;
    const usage: ProviderUsage =
      response.usage !== null && typeof response.usage === 'object' ? response.usage : {};

    await recordOperationOutcome({
      projectId,
      operationRef,
      provider,
      model,
      qualityEvidence: selection.qualityEvidence,
      usage,
    });

    const settlement = await settle(
      db,
      reservation.reservationId,
      costActualMinor,
      response.providerRef ?? `${provider}:${operationRef}`,
      { now: nowFn },
    );

    log.info('provider.call', {
      projectId,
      capability,
      provider,
      model,
      estimateMinor: selection.estimateMinor,
      actualMinor: settlement.settledMinor,
      overageMinor: settlement.overageMinor,
      durationMs: Date.now() - startedAt,
      outcome: 'ok',
    });

    return {
      reservationId: reservation.reservationId,
      provider,
      model,
      qualityEvidence: selection.qualityEvidence,
      costActualMinor: settlement.settledMinor,
      overageMinor: settlement.overageMinor,
      hardLimitBreached: settlement.hardLimitBreached,
      usage,
      output: response.output,
    };
  }

  return {
    complete: (request) => run(request),
    generate: (request) => run(request),
  };
}
