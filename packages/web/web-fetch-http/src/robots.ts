/**
 * Minimal robots.txt evaluation (RFC 9309): user-agent groups, `Allow` / `Disallow` with `*` and `$`
 * patterns, longest match wins and `Allow` wins a tie. Network handling and caching live in the
 * provider.
 * @module @deepseek-ai/dsh-web-fetch-http/robots
 */

/** One parsed rule. */
interface RobotsRule {
  readonly allow: boolean
  readonly pattern: string
}

/** Rules that apply to one product token. */
export interface RobotsPolicy {
  /** Whether the path (with query) may be fetched. */
  isAllowed(pathWithQuery: string): boolean
}

/** A policy that allows everything: no robots.txt, or a robots.txt answering 404 or another 4xx. */
export const ALLOW_ALL: RobotsPolicy = { isAllowed: () => true }

/** A policy that refuses everything: a robots.txt answering 401, 403 or 5xx. */
export const DISALLOW_ALL: RobotsPolicy = { isAllowed: () => false }

/**
 * Parse a robots.txt body for one product token. The group whose `User-agent` names the token
 * (case-insensitive substring of the token) applies; otherwise the `*` group; otherwise nothing.
 * @param body - the robots.txt text.
 * @param productToken - the crawler's product token, such as `EvenDeeper`.
 * @returns the evaluated policy.
 */
export function parseRobots(body: string, productToken: string): RobotsPolicy {
  const token = productToken.toLowerCase()
  const groups: { agents: string[]; rules: RobotsRule[] }[] = []
  let current: { agents: string[]; rules: RobotsRule[] } | undefined
  for (const rawLine of body.split(/\r\n|\r|\n/u)) {
    const line = rawLine.replace(/#.*$/u, '').trim()
    const separator = line.indexOf(':')
    if (separator === -1) continue
    const field = line.slice(0, separator).trim().toLowerCase()
    const value = line.slice(separator + 1).trim()
    if (field === 'user-agent') {
      if (current === undefined || current.rules.length > 0) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
    } else if ((field === 'allow' || field === 'disallow') && current !== undefined) {
      // An empty Disallow allows everything and contributes no rule.
      if (value !== '') current.rules.push({ allow: field === 'allow', pattern: value })
    }
  }
  const named = groups.filter(group => group.agents.some(agent => agent !== '*' && token.includes(agent)))
  const chosen = named.length > 0 ? named : groups.filter(group => group.agents.includes('*'))
  const rules = chosen.flatMap(group => group.rules)
  if (rules.length === 0) return ALLOW_ALL
  return {
    isAllowed(pathWithQuery) {
      let best: RobotsRule | undefined
      for (const rule of rules) {
        if (!patternMatches(rule.pattern, pathWithQuery)) continue
        if (best === undefined || rule.pattern.length > best.pattern.length
          || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule
      }
      return best?.allow ?? true
    },
  }
}

/**
 * Match a robots path pattern: `*` matches any run of characters and a trailing `$` anchors the end.
 * @param pattern - the rule value.
 * @param path - the URL path with query.
 * @returns whether the pattern matches from the start of the path.
 */
function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const source = body.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&')).join('.*')
  return new RegExp(`^${source}${anchored ? '$' : ''}`, 'u').test(path)
}
