/** Chat-owned approval detail resolving a correlated Tool call's command or file change. */
import { useMemo } from 'react'
import { CodeBlock, DiffBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DiffBlockLabels, DiffHunk } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-approval/client'
import type { ChatNode } from '../contract/chat-nodes.ts'

/** Body lines an approval diff shows before folding; the prompt scrolls beyond its own height cap. */
const APPROVAL_DIFF_MAX_LINES = 24

interface ApprovalToolCall {
  readonly callId: string
  readonly name: string
  readonly argsRaw: string
}

/** What the prompt shows about the call: the command it runs, the file change it makes, or the patch it applies. */
export type ApprovalDetail =
  | { readonly kind: 'command'; readonly command: string }
  | { readonly kind: 'diff'; readonly diffs: DiffHunk[] }
  | { readonly kind: 'patch'; readonly patch: string }

function argsOf(call: ApprovalToolCall): Record<string, unknown> | undefined {
  try {
    const args = JSON.parse(call.argsRaw) as unknown
    return typeof args === 'object' && args !== null && !Array.isArray(args) ? args as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/**
 * Extract the command line from a correlated Tool call: a shell `command`, or the text `terminal_send` types into a terminal.
 * @param call - Tool call name and arguments, when a correlated call exists.
 * @returns command text, or undefined for absent, empty, malformed, or unrelated arguments.
 */
export function commandOf(call: ApprovalToolCall | undefined): string | undefined {
  if (call === undefined) return undefined
  const args = argsOf(call)
  const command = call.name === 'terminal_send' ? args?.text : args?.command
  return typeof command === 'string' && command.length > 0 ? command : undefined
}

/**
 * Derive the prompt detail of a correlated Tool call: the diff of an `edit` or `write`, the patch of an
 * `apply_patch`, else its command line.
 * @param call - Tool call name and arguments, when a correlated call exists.
 * @returns the detail, or undefined when the call carries none.
 */
export function detailOf(call: ApprovalToolCall | undefined): ApprovalDetail | undefined {
  if (call === undefined) return undefined
  const args = argsOf(call)
  const path = args?.file_path
  if (call.name === 'edit' && typeof path === 'string' && typeof args?.old_string === 'string' && typeof args.new_string === 'string') {
    return { kind: 'diff', diffs: [{ path, oldText: args.old_string || null, newText: args.new_string }] }
  }
  if (call.name === 'write' && typeof path === 'string' && typeof args?.content === 'string') {
    return { kind: 'diff', diffs: [{ path, oldText: null, newText: args.content }] }
  }
  if (call.name === 'apply_patch' && typeof args?.input === 'string' && args.input.length > 0) {
    return { kind: 'patch', patch: args.input }
  }
  const command = commandOf(call)
  return command === undefined ? undefined : { kind: 'command', command }
}

/**
 * Render the command or file change of the Chat Tool node correlated with an approval.
 * @param props - Approval identity, Session-standard Chat selector hook, and Conversation copy.
 * @returns the detail when the correlated call carries one.
 */
export function ApprovalCommand({ callId, useChat, t }: PropsRuntime<'conversation.approval.detail'> & PropsLocale<'conversation'>) {
  const call = useChat((snapshot) => {
    for (const node of snapshot.nodes.values()) {
      const root = node.kind === 'tool-call' ? (node as ChatNode<'tool-call'>).data.root : undefined
      if (root !== undefined && root.callId === callId && !('kind' in root) && root.phase === 'start') return root
    }
    return undefined
  })
  const detail = useMemo(() => detailOf(call), [call])
  const labels = useMemo((): DiffBlockLabels => ({
    codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
    copy: t('copy'), copied: t('copied'), collapse: t('collapse'), collapseAria: t('diff.collapseAria'),
    expand: count => t('diff.expandRest', { count }), expandAria: count => t('diff.expandAria', { count }),
  }), [t])
  switch (detail?.kind) {
    case undefined: return null
    case 'command': return detail.command
    case 'diff': return <DiffBlock diffs={detail.diffs} labels={labels} maxLines={APPROVAL_DIFF_MAX_LINES} />
    case 'patch':
      return <CodeBlock code={detail.patch} lang="diff" copyLabel={labels.copy} copiedLabel={labels.copied} toolbarLabels={labels} />
  }
}
