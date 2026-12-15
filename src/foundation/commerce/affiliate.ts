/**
 * W5 — Affiliate links and tracked /go redirects (BR6.6, NFR34.7).
 * Token minted with Node crypto.randomBytes (unguessable, globally unique).
 * Active token records one ClickOut source own_go_redirect + one Pending
 * outbox click row in one transaction and returns 302 stored targetUrl.
 */

import { randomBytes } from 'node:crypto';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import {
  appendCommerceAudit,
  createAffiliateLinkRow,
  findAffiliateLinkByToken,
  getOffer,
  insertClickOut,
  listAffiliateLinks,
} from './repo';
import { enqueueClickFact } from './outbox';

export type AffiliateServiceOptions = { now?: () => Date; logger?: Logger };

export function mintAffiliateToken(): string {
  return randomBytes(24).toString('base64url');
}

function validateTargetUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new CommerceError('INVALID_INPUT', 'targetUrl is required.', { field: 'targetUrl' });
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new CommerceError('INVALID_INPUT', 'targetUrl must be an absolute URL.', { field: 'targetUrl' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CommerceError('INVALID_INPUT', 'targetUrl must be http or https.', { field: 'targetUrl' });
  }
  if (url.username !== '' || url.password !== '') {
    throw new CommerceError('INVALID_INPUT', 'targetUrl must not contain credentials.', {
      field: 'targetUrl',
    });
  }
  for (const key of url.searchParams.keys()) {
    if (/secret|token|password|credential|api[_-]?key/i.test(key)) {
      throw new CommerceError('INVALID_INPUT', 'targetUrl must not carry a secret.', {
        field: 'targetUrl',
      });
    }
  }
  return url.toString();
}

export async function createAffiliateLinkService(
  db: Db,
  input: { projectId: string; offerId: string; targetUrl: string; program?: string | null },
  options: AffiliateServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const offer = await getOffer(db, input.projectId, input.offerId);
  if (offer.kind !== 'affiliate') {
    throw new CommerceError('INVALID_INPUT', 'An affiliate link needs an affiliate offer.', {
      field: 'offerId',
    });
  }
  const targetUrl = validateTargetUrl(input.targetUrl);
  const at = now();
  const program =
    typeof input.program === 'string' && input.program.trim() !== '' ? input.program.trim() : null;
  let token = mintAffiliateToken();
  let row;
  try {
    row = await transaction(async (tx) => {
      let created = null;
      for (let attempt = 0; attempt < 3 && created === null; attempt += 1) {
        try {
          created = await createAffiliateLinkRow(tx, {
            projectId: input.projectId,
            offerId: input.offerId,
            token,
            targetUrl,
            program,
            active: true,
            at,
          });
        } catch (error) {
          if (attempt === 2) throw error;
          token = mintAffiliateToken();
        }
      }
      if (!created) throw new CommerceError('INVALID_INPUT', 'The affiliate link was not stored.');
      await appendCommerceAudit(tx, {
        projectId: input.projectId,
        actor: 'owner',
        action: 'affiliate_link.created',
        reasonCode: null,
        subjectKind: 'affiliate_link',
        subjectId: created.linkId,
        details: { linkId: created.linkId, offerId: created.offerId },
        occurredAt: at,
      });
      return created;
    }, db);
  } catch (error) {
    if (error instanceof CommerceError) throw error;
    throw new CommerceError('INVALID_INPUT', 'The affiliate link could not be stored.');
  }
  return { linkId: row.linkId, token: row.token, goPath: `/go/${row.token}`, link: row };
}

export async function listAffiliateLinksService(
  db: Db,
  projectId: string,
  options: { limit?: number; cursor?: string } = {},
) {
  return listAffiliateLinks(db, projectId, options);
}

export const createAffiliateLink = createAffiliateLinkService;
export const listAffiliateLinksForProject = listAffiliateLinksService;
export { validateTargetUrl };

export type GoRedirectResult =
  | { handled: false; status: 404 }
  | { handled: true; status: 404 }
  | { handled: true; status: 302; location: string; linkId: string };

export async function resolveGoRedirect(
  db: Db,
  token: string,
  options: AffiliateServiceOptions = {},
): Promise<GoRedirectResult> {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  if (typeof token !== 'string' || token.trim() === '') return { handled: false, status: 404 };
  const link = await findAffiliateLinkByToken(db, token);
  if (!link) return { handled: false, status: 404 };
  if (!link.active) return { handled: true, status: 404 };
  const at = now();
  await transaction(async (tx) => {
    const click = await insertClickOut(tx, {
      projectId: link.projectId,
      linkId: link.linkId,
      token: link.token,
      occurredAt: at,
      source: 'own_go_redirect',
      referrerClass: null,
      utm: null,
    });
    await enqueueClickFact(tx, {
      projectId: link.projectId,
      clickId: click.clickId,
      linkId: link.linkId,
      occurredAt: at,
    });
    await appendCommerceAudit(tx, {
      projectId: link.projectId,
      actor: 'system',
      action: 'click.recorded',
      reasonCode: null,
      subjectKind: 'click',
      subjectId: click.clickId,
      details: { clickId: click.clickId, linkId: link.linkId, source: 'own_go_redirect' },
      occurredAt: at,
    });
  }, db);
  logger.info('shop.click', {
    projectId: link.projectId,
    linkId: link.linkId,
    source: 'own_go_redirect',
  });
  return { handled: true, status: 302, location: link.targetUrl, linkId: link.linkId };
}
