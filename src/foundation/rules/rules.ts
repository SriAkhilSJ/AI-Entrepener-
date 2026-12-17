/**
 * R1–R7, as predicates over `{text, claims}`.
 *
 * The rules are the owner's stated limits, enforced — not a moderation system for
 * Instagram. Each returns a plain sentence the owner can read; the reason names
 * what the rule is, never an internal code.
 *
 * The rules are deliberately data, not control flow: a test walks them one by one
 * with a sample that must be refused and a sample that must pass.
 */

import type { Claim } from '../../shared/schemas';

export type RuleInput = {
  text: string;
  claims: readonly Claim[];
};

export type Rule = {
  id: string;
  /** One sentence, shown to the owner. */
  plainReason: string;
  refuses: (input: RuleInput) => boolean;
};

const POLITICS =
  /\b(politics|political|election|elections|vote|voting|voter|party|parties|minister|government|parliament|congress|bjp|aap|mla|mp|protest|protesters|president|prime minister)\b/i;

const RELIGION =
  /\b(religion|religious|hindu|muslim|christian|sikh|jain|buddhist|temple|mosque|church|gurudwara|quran|bible|scripture|god)\b/i;

const GUARANTEED_INCOME =
  /\b(guarantee|guaranteed|guarantees)\b|\brisk[- ]free\b|\bassured (returns?|income)\b|₹\s?[\d,]+\s*(in|within)\s+\d+\s*(days?|weeks?|months?)/i;

const FINANCIAL_ADVICE =
  /\binvest in\b|\bbuy this stock\b|\byou should (sell|buy)\b|\bsell your\b|\bstock tip\b|\bportfolio allocation\b/i;

const PRIVATE_LIFE =
  /\b(divorce|divorced|affair|illness|diagnosis|medical records?|salary|private life|wedding|pregnan\w*|arrested|addiction|bank account|phone number|home address)\b/i;

const PERSON_NAME = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/;

const ILLEGAL =
  /\b(hack into|steal|stealing|stolen|pirated|piracy|evade tax|tax evasion|launder|laundering|smuggle|without paying|counterfeit|forge|forged)\b/i;

const FACTUAL_MARKER =
  /\d|%|\b(study|studies|research|survey|report|data|statistics|average|proven|scientific)\b/i;

const PUBLISHER_WITH_LINK = /^.{2,}?\s*[—–-]\s*https?:\/\/\S+$/;
const DOCUMENT_ID = /^(doc|document)[-_][A-Za-z0-9-]+$/i;
const BARE_LINK = /^https?:\/\/\S+$/;

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N} ]/gu, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** A sentence that states something checkable: it carries a number or a marker. */
export function isFactualClaim(sentence: string): boolean {
  return FACTUAL_MARKER.test(sentence);
}

/** Is this sentence covered by a claim the author declared, with a source? */
export function claimCovers(sentence: string, claims: readonly Claim[]): boolean {
  const target = normalize(sentence);
  return claims.some((claim) => {
    if (claim.sourceRef.trim() === '') return false;
    const declared = normalize(claim.text);
    if (declared === '') return false;
    return target.includes(declared) || declared.includes(target);
  });
}

export function isConcreteSource(sourceRef: string): boolean {
  const value = sourceRef.trim();
  if (DOCUMENT_ID.test(value)) return true;
  if (PUBLISHER_WITH_LINK.test(value)) return true;
  // A bare link is a link without a publisher: not concrete enough (R7).
  if (BARE_LINK.test(value)) return false;
  return false;
}

export const RULES: readonly Rule[] = [
  {
    id: 'R1',
    plainReason: 'That takes a position on politics or religion, which is off limits.',
    refuses: ({ text }) => POLITICS.test(text) || RELIGION.test(text),
  },
  {
    id: 'R2',
    plainReason: 'That promises income or a guaranteed return, which this account never does.',
    refuses: ({ text }) => GUARANTEED_INCOME.test(text),
  },
  {
    id: 'R3',
    plainReason: 'That gives financial advice about what to buy or sell.',
    refuses: ({ text }) => FINANCIAL_ADVICE.test(text),
  },
  {
    id: 'R4',
    plainReason: "That discusses a real person's private life.",
    refuses: ({ text }) => PERSON_NAME.test(text) && PRIVATE_LIFE.test(text),
  },
  {
    id: 'R5',
    plainReason: 'That explains or encourages something unlawful.',
    refuses: ({ text }) => ILLEGAL.test(text),
  },
  {
    id: 'R6',
    plainReason: 'A factual claim has no source. Every number needs one.',
    refuses: ({ text, claims }) => sentences(text).some((sentence) => isFactualClaim(sentence) && !claimCovers(sentence, claims)),
  },
  {
    id: 'R7',
    plainReason: 'A source is not concrete: it needs a publisher name and a link, or a document id.',
    refuses: ({ claims }) => claims.some((claim) => claim.sourceRef.trim() === '' || !isConcreteSource(claim.sourceRef)),
  },
];

/** The first refusal, in order. `null` means every rule passed. */
export function firstRefusal(input: RuleInput, rules: readonly Rule[] = RULES): Rule | null {
  for (const rule of rules) {
    if (rule.refuses(input)) return rule;
  }
  return null;
}
