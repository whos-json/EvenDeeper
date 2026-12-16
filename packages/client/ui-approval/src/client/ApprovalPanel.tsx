/** Composer adapter for one pending tool-approval waterfall. */
import type { ApprovalComposerProps } from './contract/slots.ts'
import { EDIT_TOOLS } from './contract/slots.ts'

/**
 * Render the shared card for a tool approval: Allow once, a session grant, and Deny with optional feedback.
 * A file change without requester copy asks about the change; its diff renders through the detail slot.
 * @param props Selector-matched request and standard Slot props.
 * @returns The approval composer takeover.
 */
export function ApprovalPanel(props: ApprovalComposerProps) {
  const approval = props.matched
  const edit = EDIT_TOOLS.has(approval.toolName)
  const reason = approval.displayReason !== undefined ? props.resolveReason(approval.displayReason)
    : edit ? props.t('edit.title') : approval.reason
  return props.renderFactorySlot('conversation.approval.card', {
    requestKey: approval.key,
    title: reason ?? props.t('escalation', { toolName: approval.toolName }),
    ...(approval.callId === undefined ? {} : { callId: approval.callId }),
    canAnswer: () => approval.answerable,
    onAllow: () => approval.answer('allowed-once'),
    onReject: () => approval.answer('rejected'),
    session: {
      label: edit ? props.t('allowSession.edits') : props.t('allowSession.tool', { toolName: approval.toolName }),
      onAllow: () => props.allowForSession(approval),
    },
    onRejectWithFeedback: text => props.rejectWithFeedback(approval, text),
  })
}
