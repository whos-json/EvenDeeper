/** Shared builders for the follow-agent specs. */
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { FollowCall, FollowPhase } from '../src/client/definition.ts'

/**
 * Arguments streamed up to `cut` characters of their JSON text, or settled when no cut is given.
 * @param value - the complete arguments object.
 * @param cut - streamed prefix length.
 * @returns the lazy argument view.
 */
export function streamed(value: object, cut?: number): PartialArguments {
  const text = JSON.stringify(value)
  if (cut === undefined) return PartialArguments.fromText(text)
  const args = new PartialArguments()
  args.append(text.slice(0, cut))
  return args
}

/**
 * A call as the target publishes it.
 * @param fields - the call id, tool, arguments, and optional phase, metadata, and sequence.
 * @returns the call.
 */
export function call(fields: { callId: string; name: string; args: PartialArguments; phase?: FollowPhase; meta?: unknown; seq?: number }): FollowCall {
  return { phase: 'streaming', meta: undefined, seq: 1, revision: 0, ...fields }
}

/**
 * Every prefix length of an argument object's JSON text, for streaming sweeps.
 * @param value - the complete arguments object.
 * @returns lengths 0 through the full length.
 */
export function cuts(value: object): number[] {
  return Array.from({ length: JSON.stringify(value).length + 1 }, (_, index) => index)
}
