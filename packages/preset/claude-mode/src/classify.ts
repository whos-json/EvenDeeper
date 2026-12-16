/**
 * Deterministic per-turn routing for Claude mode: classifies one user request
 * as a question, a small direct change, or a large task that needs
 * coordination, without a model call.
 * @module @deepseek-ai/dsh-claude-mode/classify
 */

import { looksMultiDeliverable } from '@deepseek-ai/dsh-tool-todo'

/**
 * Turn route:
 * - `answer`: a question or explanation request; answer directly with read-only tools.
 * - `direct`: a small change, possibly with a few steps; act directly.
 * - `coordinate`: a multi-step, multi-file or long-horizon task; plan, delegate each step and verify reports.
 */
export type TurnRoute = 'answer' | 'direct' | 'coordinate'

/** One routing decision and the signals that produced it. */
export interface RouteDecision {
  readonly route: TurnRoute
  /** Short signal names, such as `list-items` or `question-mark`, for logs and tests. */
  readonly signals: readonly string[]
}

const alternatives = (words: readonly string[]): string => words.join('|')
const EDIT_VERBS = [
  'add', 'implement', 'build', 'create', 'write', 'fix', 'change', 'update', 'refactor', 'rename', 'remove', 'delete', 'replace',
  'migrate', 'port', 'convert', 'move', 'extract', 'split', 'merge', 'make', 'set up', 'wire', 'integrate', 'upgrade', 'bump',
  'edit', 'modify', 'rewrite', 'optimi[sz]e', 'generate',
]
const QUESTION_START = new RegExp(`^\\s*(?:${alternatives([
  'what', 'why', 'how', 'where', 'when', 'which', 'who', 'whose', 'is', 'are', 'was', 'were', 'does', 'do', 'did', 'can', 'could',
  'should', 'would', 'will', 'explain', 'describe', 'summari[sz]e', 'tell me', 'show me', 'list', 'compare', 'walk me through',
])})\\b`, 'i')
const POLITE_REQUEST = /^\s*(?:please\s+)?(?:can|could|would|will) you\b/i
const IMPERATIVE = new RegExp(`(?:^|[.!?]\\s+|\\n)\\s*(?:please\\s+)?(?:${alternatives(EDIT_VERBS)})\\b`, 'i')
const CHANGE_VERB = new RegExp(`\\b(?:${alternatives([...EDIT_VERBS, 'setup', 'hook up', 'support'])})\\b`, 'i')
const LARGE_SCOPE = new RegExp(`\\b(?:${alternatives([
  'refactor', 'migrate', 'port', 'end[- ]to[- ]end', 'across (?:the|all|every)', 'all (?:files|modules|packages|callers|tests)',
  'every (?:file|module|package|caller)', 'whole (?:repo|codebase|project)', 'feature', 'subsystem', 'multiple', 'several',
  'full (?:suite|implementation)', 'from scratch', 'and (?:also|then) (?:add|write|update|fix)',
])})\\b`, 'i')
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+\S/gm
const CONJOINED_ACTION = new RegExp(`(?:,|;|\\band\\b|\\bthen\\b)\\s+(?:also\\s+)?(?:${alternatives([
  'add', 'implement', 'build', 'create', 'write', 'fix', 'update', 'refactor', 'rename', 'remove', 'delete', 'replace', 'migrate',
  'test', 'document', 'wire', 'integrate',
])})\\b`, 'gi')

/**
 * Classify the text of one user request.
 * @param text - the user's request as typed.
 * @param largeTextChars - length at or above which a request with a change verb counts as large.
 * @returns the route and the matched signals.
 */
export function classifyTurn(text: string, largeTextChars = 600): RouteDecision {
  const trimmed = text.trim()
  const signals: string[] = []
  let score = 0
  const changes = CHANGE_VERB.test(trimmed)
  // Several listed deliverables or chained actions are weak signals alone: a short three-item request stays direct.
  if (looksMultiDeliverable(trimmed)) { signals.push('multi-deliverable'); score += 1 }
  if ((trimmed.match(CONJOINED_ACTION)?.length ?? 0) >= 2) { signals.push('conjoined-actions'); score += 1 }
  if ((trimmed.match(LIST_ITEM)?.length ?? 0) >= 5) { signals.push('long-list'); score += 2 }
  if (LARGE_SCOPE.test(trimmed) && changes) { signals.push('large-scope'); score += 2 }
  if (changes && trimmed.length >= largeTextChars) { signals.push('long-request'); score += 2 }
  if (score >= 2) return { route: 'coordinate', signals }
  const question = trimmed.endsWith('?') || QUESTION_START.test(trimmed)
  // "Can you fix X?" is a request; "How does X work?" and "How do I add X?" ask for an answer.
  const request = changes && (POLITE_REQUEST.test(trimmed) || IMPERATIVE.test(trimmed) || !question)
  if (question && !request) {
    return { route: 'answer', signals: [trimmed.endsWith('?') ? 'question-mark' : 'question-word'] }
  }
  return { route: 'direct', signals: [...signals, changes ? 'single-change' : 'default'] }
}
