/**
 * Sensitive-data detection, shared by the write path and `ai_check`.
 *
 * SECURITY.md §4 documents a broad keyword scan ("token", "密码", …). That is
 * the right rule for a pre-commit audit, but far too eager for the write path:
 * a summary like "减少固定 Token 税" is legitimate prose, not a leak. So there
 * are two tiers:
 *
 * - BROAD   — `ai_check -Sensitive`, matches the documented SECURITY.md rule.
 * - STRICT  — write path: only high-confidence shapes (real values after `=`,
 *             private-key headers, credential URLs), so normal words pass.
 */

export const BROAD_PATTERN =
  /password|passwd|pwd|token|secret|apikey|api[_-]?key|BEGIN [A-Z ]*PRIVATE KEY|密码|口令|密钥|:\/\/[^/\s:]+:[^/\s@]+@/i

const STRICT_PATTERNS = [
  /(?:password|passwd|pwd|secret|token|apikey|api[_-]?key|access[_-]?key|auth[_-]?token)\s*[:=]\s*\S/i,
  /(?:密码|口令|密钥)\s*[:=：]\s*\S/,
  /BEGIN [A-Z ]*PRIVATE KEY/,
  /:\/\/[^/\s:]+:[^/\s@]+@/,
]

/** True when `text` looks like it contains an actual secret value. */
export function strictSensitiveHits(text) {
  const value = String(text ?? '')
  return STRICT_PATTERNS.some((pattern) => pattern.test(value))
}

/** True on the documented SECURITY.md rule (audit mode, not the write path). */
export function broadSensitiveHits(text) {
  return BROAD_PATTERN.test(String(text ?? ''))
}
