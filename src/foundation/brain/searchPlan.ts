/**
 * The search plan for one research run (BR3.2, BR3.4).
 *
 * Always five base queries — one per research section — plus at most three
 * follow-ups for sections still empty after the base pass. The hard cap is
 * eight search calls, which is what keeps one run inside the provider budget.
 */

import { RESEARCH_SECTIONS, type ResearchSection } from './brainRepo';

export const MAX_SEARCH_CALLS = 8;
export const MAX_FOLLOW_UP_SEARCHES = 3;

export type SearchQuery = {
  section: ResearchSection;
  query: string;
  followUp: boolean;
};

const BASE_TEMPLATES: Record<ResearchSection, (niche: string) => string> = {
  problems: (niche) => `${niche} problems people complain about`,
  demand: (niche) => `${niche} demand search interest buyers`,
  competitors: (niche) => `${niche} competitors creators products`,
  trends: (niche) => `${niche} trends 2026`,
  gaps: (niche) => `${niche} gaps underserved questions`,
};

/** Builds the five base queries plus up to three caller-named follow-ups. */
export function buildSearchPlan(
  rawNiche: string,
  followUpSections: readonly ResearchSection[] = [],
): SearchQuery[] {
  const niche = typeof rawNiche === 'string' ? rawNiche.trim() : '';
  const base: SearchQuery[] = RESEARCH_SECTIONS.map((section) => ({
    section,
    query: BASE_TEMPLATES[section](niche),
    followUp: false,
  }));

  const seen = new Set<ResearchSection>();
  const followUps: SearchQuery[] = [];
  for (const section of followUpSections) {
    if (!RESEARCH_SECTIONS.includes(section)) continue;
    if (seen.has(section)) continue;
    seen.add(section);
    followUps.push({
      section,
      query: `${niche} ${section} evidence follow-up`,
      followUp: true,
    });
    if (followUps.length >= MAX_FOLLOW_UP_SEARCHES) break;
  }

  return [...base, ...followUps].slice(0, MAX_SEARCH_CALLS);
}
