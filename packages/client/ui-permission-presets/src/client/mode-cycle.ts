/** Claude Code permission-mode cycle over the permission presets and plan mode. */
import type { SessionFace } from '@deepseek-ai/dsh-api-session-controller/client'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { FULL_ACCESS_PRESET } from './presentation.ts'

/** Mode value of plan mode beside the preset values in the cycle and the picker. */
export const PLAN_MODE = 'plan'

/** Plan projection fields the mode reads: the logged state and whether a switch awaits the next step. */
interface PlanState {
  readonly active: boolean
  readonly pending: boolean
}

/**
 * Read one Session's effective plan target.
 * @param session - the live Session.
 * @returns whether plan mode is on or entering, or undefined when the host has no plan mode.
 */
export function planTargetOf(session: SessionFace): boolean | undefined {
  const plan = session.projections.faceOf('plan').getSnapshot() as PlanState | undefined
  return plan === undefined ? undefined : plan.pending ? !plan.active : plan.active
}

/**
 * The mode the Session shows: plan while plan mode is on or entering, else the current preset.
 * @param preset - the current preset value.
 * @param planTarget - the effective plan target, or undefined without plan mode.
 * @returns the displayed mode value.
 */
export function currentMode(preset: string, planTarget: boolean | undefined): string {
  return planTarget === true ? PLAN_MODE : preset
}

/**
 * The next mode of Claude Code's Shift+Tab cycle: Ask permissions, Auto-accept in workspace, plan, then Bypass
 * permissions only for a Session where the user already confirmed it. A mode outside the cycle restarts it.
 * @param mode - the displayed mode.
 * @param presets - the catalog's selectable preset values.
 * @param planAvailable - whether the host offers plan mode.
 * @param fullAccessEnabled - whether the user confirmed Bypass permissions in this Session.
 * @returns the next mode, or undefined when the cycle has fewer than two modes.
 */
export function nextMode(
  mode: string, presets: readonly string[], planAvailable: boolean, fullAccessEnabled: boolean,
): string | undefined {
  const cycle = [
    ...['read-only', 'workspace-write'].filter(value => presets.includes(value)),
    ...planAvailable ? [PLAN_MODE] : [],
    ...fullAccessEnabled && presets.includes(FULL_ACCESS_PRESET) ? [FULL_ACCESS_PRESET] : [],
  ]
  if (cycle.length < 2) return undefined
  return cycle[(cycle.indexOf(mode) + 1) % cycle.length]
}

/**
 * Switch a Session to a mode through the existing `/plan` and `/permission` commands.
 * @param session - the live Session.
 * @param preset - the current preset value.
 * @param planTarget - the effective plan target, or undefined without plan mode.
 * @param mode - the requested mode.
 * @returns settlement after every command the switch needs was accepted.
 * @throws when a command fails or is unknown to the host.
 */
export async function switchMode(
  session: SessionFace, preset: string, planTarget: boolean | undefined, mode: string,
): Promise<void> {
  const run = async (line: string): Promise<void> => {
    const result = await session.command(line)
    if (!result.ok) throw new Error(`${line} failed: ${result.error.code}: ${result.error.message}`)
    if (!result.value.matched) throw new Error(`the host offers no ${line.split(' ')[0]} command`)
  }
  if (mode === PLAN_MODE) {
    if (planTarget !== true) await run('/plan')
    return
  }
  if (planTarget === true) await run('/plan off')
  if (mode !== preset) await run(`/permission ${mode}`)
}

/**
 * Cycle the focused composer's permission mode on Shift+Tab, after editor menus had the key.
 * @param shortcuts - window keyboard arbitration.
 * @param cycle - advances one Session's mode; returns whether a mode change started.
 * @returns disposer releasing the input subscription.
 */
export function installModeCycle(shortcuts: Shortcuts, cycle: (sessionId: SessionId) => boolean): () => void {
  return shortcuts.observeFixedInput((input) => {
    if (input.type === 'reset') return
    const { gesture, context } = input
    if (gesture.code !== 'Tab' || !gesture.shift || gesture.control || gesture.alt || gesture.meta
      || gesture.repeat || gesture.composing || gesture.defaultPrevented || context.modal !== null
      || context.region !== 'editable' || context.target === null) return
    const occurrence = context.target.closest<HTMLElement>('[data-conversation-session]')
    if (occurrence === null || context.target.closest('[data-conversation-region="composer"]') === null) return
    if (cycle(occurrence.dataset.conversationSession as SessionId)) input.consume()
  })
}
