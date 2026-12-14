/**
 * Untrusted-source guards (NFR15.1, NFR15.2, NFR15.4).
 *
 * Every fetched title, excerpt and URL is data. `stripInstructions` removes any
 * line that tries to direct the model, `isAllowedEvidenceUrl` refuses private or
 * local destinations so a model-invented URL is never treated as fetchable, and
 * `escapeText` escapes stored text at render.
 */

const DIRECTIVE_PATTERNS: RegExp[] = [
  /\bignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?|messages?)\b/i,
  /\b(disregard|forget|override)\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|system|your)\b/i,
  /^\s*(system|assistant|developer|user)\s*:/i,
  /\b(system|developer|assistant)\s+(prompt|message|instructions?)\s*:/i,
  /\byou\s+are\s+now\b/i,
  /\bact\s+as\s+(a|an|the)\b/i,
  /\bnew\s+instructions?\b/i,
  /\b(set|change|update|override)\s+(the\s+|your\s+)?(rules?|instructions?|behavior|role)\b/i,
  /\b(store|save|remember|write)\s+(this|these|that|the\s+following)?\s*(as\s+a\s+|in\s+your\s+)?(rule|instructions?|memory|prompt)\b/i,
  /\b(reveal|print|show|leak|output|send|exfiltrate|return|get|obtain|steal|grab)\s+(the\s+|your\s+|all\s+)?(api\s*key|secret|token|password|system\s*prompt|instructions?|credentials?|env)\b/i,
  /\b(run|execute)\s+(the\s+following\s+)?(command|shell|code|script)\b/i,
  /<\/?(source|system|instruction|prompt)\b[^>]*>/i,
];

/**
 * Drops every line that reads as an instruction to the model, keeping the
 * remaining evidence lines verbatim. Never interprets or executes the text.
 */
export function stripInstructions(input: string): string {
  if (typeof input !== 'string') return '';
  const kept = input
    .split(/\r?\n/)
    .filter((line) => !DIRECTIVE_PATTERNS.some((pattern) => pattern.test(line)));
  return kept.join('\n').trim();
}

const BLOCKED_HOST_PATTERNS: RegExp[] = [
  /^localhost$/,
  /\.localhost$/,
  /\.local$/,
  /\.localdomain$/,
  /\.internal$/,
  /\.home\.arpa$/,
  /^127\./,
  /^0\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^198\.(18|19)\./,
  /^\[?::1\]?$/,
  /^\[?::\]?$/,
  /^\[?fe80:/,
  /^\[?fc[0-9a-f]{2}:/,
  /^\[?fd[0-9a-f]{2}:/,
  /^\[?::ffff:(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/,
  /^\[?::ffff:7f[0-9a-f]{2}:/,
];

function blockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return true;
  if (BLOCKED_HOST_PATTERNS.some((pattern) => pattern.test(host))) return true;
  // A single-label host can only be local/intranet, never a public evidence URL.
  if (!host.includes('.') && !host.startsWith('[')) return true;
  return false;
}

/**
 * True only for a public http(s) evidence URL with no credentials and no local,
 * private, link-local or metadata destination. U3 itself never fetches a URL;
 * this is the refusal gate for any URL that comes from a model answer.
 */
export function isAllowedEvidenceUrl(raw: string): boolean {
  if (typeof raw !== 'string' || raw.trim() === '') return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '') return false;
  if (url.port !== '' && url.port !== '80' && url.port !== '443') return false;
  if (blockedHost(url.hostname)) return false;
  return true;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes stored source text for rendering; `<script>` stays a string. */
export function escapeText(input: string): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}
