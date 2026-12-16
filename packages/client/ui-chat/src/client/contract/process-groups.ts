/** Business data for Chat process groups; source Nodes remain in the Chat store. */

/** Process-group category ranked by distinct calls; `context` names a group whose members are all Context. */
export type ProcessActivity = 'read' | 'readImage' | 'search' | 'write' | 'edit' | 'commands' | 'code'
  | 'webSearch' | 'webFetch' | 'browser' | 'subagents' | 'plan' | 'questions' | 'tools' | 'context'

/** One kind of `browser_*` step, named by the step-group title. */
export type BrowserStepAction = 'open' | 'click' | 'type' | 'key' | 'scroll' | 'capture' | 'read' | 'find' | 'form' | 'tabs' | 'wait'

/** Steps of a group made only of `browser_*` calls. */
export interface BrowserStepSummary {
  /** Distinct actions in order of first appearance. */
  readonly actions: readonly BrowserStepAction[]
  /** Number of browser calls. */
  readonly steps: number
  /** Unix epoch ms of the first browser call. */
  readonly startedAt: number
}

/** Categories a live tool call can report. */
export type RunningProcessActivity = Exclude<ProcessActivity, 'context'>

/** Category ranking by distinct calls, or by member count for an all-Context group, and the current live task detail. */
export interface ProcessActivitySummary {
  readonly counts: readonly { readonly kind: ProcessActivity; readonly count: number }[]
  readonly running: RunningProcessActivity | undefined
  readonly runningDetail: string
  /** Present when every call in the group is a `browser_*` call. */
  readonly browser?: BrowserStepSummary
  /** Present only while the selected live activity has not reached tool/call. */
  readonly preparing?: true
}

/** Presentation facts for one group between independent replies or input. */
export interface ProcessGroupData {
  readonly turn: number
  readonly closed: boolean
  readonly summary: ProcessActivitySummary
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationGroupDataMap {
    chat: ProcessGroupData
  }
}
