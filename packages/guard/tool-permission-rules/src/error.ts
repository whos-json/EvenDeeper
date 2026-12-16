/** Typed tool-permission-rule failures. @module */

import { HarnessError } from '@deepseek-ai/dsh-error'

/**
 * Every machine-routable failure:
 * - `INVALID_PERMISSION_RULE`: a configured rule is malformed; fix the plugin config.
 * - `PERMISSION_RULE_DENIED`: a deny rule matched the call; the call did not run.
 * - `READ_ONLY_MODE_DENIED`: read-only mode refused a tool or shell command that may mutate state; the call did not run.
 * - `PERMISSION_APPROVAL_REQUIRED`: an ask rule matched while the Session's approval policy is `never` outside
 *   `danger-full-access`; the call did not run and the agent should report it to the user.
 * - `MASKED_SECRET_IN_ARGUMENTS`: the call's arguments quote a masked-secret placeholder; the call did not run.
 * - `AMBIGUOUS_DELETE_UNCONFIRMED`: the call deletes files the user's vague request did not name; the call did
 *   not run and the agent should list the candidates and ask.
 */
export type ToolPermissionRulesErrorCode =
  | 'INVALID_PERMISSION_RULE'
  | 'PERMISSION_RULE_DENIED'
  | 'READ_ONLY_MODE_DENIED'
  | 'PERMISSION_APPROVAL_REQUIRED'
  | 'MASKED_SECRET_IN_ARGUMENTS'
  | 'AMBIGUOUS_DELETE_UNCONFIRMED'

/** Name recorded in the structured error identity of denied calls. */
export const TOOL_PERMISSION_RULES_ERROR_NAME = 'ToolPermissionRulesError'

/** Typed tool-permission-rule failure; `code` is one {@link ToolPermissionRulesErrorCode}. */
export class ToolPermissionRulesError extends HarnessError {
  override readonly code: ToolPermissionRulesErrorCode

  /**
   * @param message - reason and next step for the caller.
   * @param code - failure class.
   * @param options - standard `cause` chaining.
   */
  constructor(message: string, code: ToolPermissionRulesErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = TOOL_PERMISSION_RULES_ERROR_NAME
    this.code = code
  }
}
