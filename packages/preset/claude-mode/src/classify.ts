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
 * - `direct`: one small change; act directly.
 * - `coordinate`: a multi-step, multi-file or long-horizon task; plan, delegate each step and verify reports.
 */
export type TurnRoute = 'answer' | 'direct' | 'coordinate'

/** One routing decision and the signals that produced it. */
export interface RouteDecision {
  readonly route: TurnRoute
  /** Short signal names, such as `list-items` or `question-mark`, for logs and tests. */
  readonly signals: readonly string[]
}

const QUESTION_START = /^\s*(?:what|why|how|where|when|which|who|whose|is|are|was|were|does|do|did|can|could|should|would|will|explain|describe|summari[sz]e|tell me|show me|list|compare|walk me through)\b/i
const POLITE_REQUEST = /^\s*(?:please\s+)?(?:can|could|would|will) you\b/i
const IMPERATIVE = /(?:^|[.!?]\s+|\n)\s*(?:please\s+)?(?:add|implement|build|create|write|fix|change|update|refactor|rename|remove|delete|replace|migrate|port|convert|move|extract|split|merge|make|set up|wire|integrate|upgrade|bump|edit|modify|rewrite|optimi[sz]e|generate)\b/i
const CHANGE_VERB = /\b(?:add|implement|build|create|write|fix|change|update|refactor|rename|remove|delete|replace|migrate|port|convert|move|extract|split|merge|make|set up|setup|wire|hook up|integrate|upgrade|bump|edit|modify|rewrite|optimi[sz]e|support|generate)\b/i
const LARGE_SCOPE = /\b(?:refactor|migrate|port|end[- ]to[- ]end|across (?:the|all|every)|all (?:files|modules|packages|callers|tests)|every (?:file|module|package|caller)|whole (?:repo|codebase|project)|feature|subsystem|multiple|several|full (?:suite|implementation)|from scratch|and (?:also|then) (?:add|write|update|fix))\b/i
const CONJOINED_ACTION = /(?:,|;|\band\b|\bthen\b)\s+(?:also\s+)?(?:add|implement|build|create|write|fix|update|refactor|rename|remove|delete|replace|migrate|test|document|wire|integrate)\b/gi

/**
 * Classify the text of one user request.
 * @param text - the user's request as typed.
 * @param largeTextChars - length at or above which a request with a change verb counts as large.
 * @returns the route and the matched signals.
 */
export function classifyTurn(text: string, largeTextChars = 600): RouteDecision {
  const trimmed = text.trim()
  const signals: string[] = []
  const changes = CHANGE_VERB.test(trimmed)
  if (looksMultiDeliverable(trimmed)) signals.push('multi-deliverable')
  if (LARGE_SCOPE.test(trimmed) && changes) signals.push('large-scope')
  if ((trimmed.match(CONJOINED_ACTION)?.length ?? 0) >= 2) signals.push('conjoined-actions')
  if (changes && trimmed.length >= largeTextChars) signals.push('long-request')
  if (signals.length > 0) return { route: 'coordinate', signals }
  const question = trimmed.endsWith('?') || QUESTION_START.test(trimmed)
  // "Can you fix X?" is a request; "How does X work?" and "How do I add X?" ask for an answer.
  const request = changes && (POLITE_REQUEST.test(trimmed) || IMPERATIVE.test(trimmed) || !question)
  if (question && !request) {
    return { route: 'answer', signals: [trimmed.endsWith('?') ? 'question-mark' : 'question-word'] }
  }
  return { route: 'direct', signals: [changes ? 'single-change' : 'default'] }
}
