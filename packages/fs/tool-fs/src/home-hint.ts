/**
 * The wrong-user home path hint appended to not-found failures: models copy a
 * plausible but wrong profile name into `C:\Users\<name>\…` or `/home/<name>/…`.
 * @module @deepseek-ai/dsh-tool-fs/src/home-hint
 */

import { homedir } from 'node:os'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** `<drive>:\Users\<name>`, `/home/<name>`, or `/Users/<name>`, then the rest of the path. */
const HOME_PATH = /^([A-Za-z]:[\\/]Users[\\/]|\/home\/|\/Users\/)([^\\/]+)(.*)$/s

/** Shared profile folders that are not another user's home. */
const SHARED_PROFILES = new Set(['public', 'default', 'default user', 'all users', 'shared'])

/**
 * The hint for a missing path under another user's home folder on this host.
 * @param path - the resolved absolute path that was not found.
 * @param exec - the tool execution; a call on an execution host gets no hint, since this host's home does not apply there.
 * @param home - the real home folder; defaults to `os.homedir()`.
 * @returns ` (the user's home folder is <home>; did you mean <path>?)`, or `''` when the path is not under another user's home.
 */
export function homePathHint(path: string, exec: Pick<ToolExecution, 'host'>, home: string = homedir()): string {
  if (exec.host !== undefined) return ''
  const match = HOME_PATH.exec(path)
  if (match === null) return ''
  const [, , name = '', rest = ''] = match
  // Split on both separators so a Windows home parses the same on every host platform.
  const realName = home.split(/[\\/]/).pop() ?? ''
  if (SHARED_PROFILES.has(name.toLowerCase()) || name.toLowerCase() === realName.toLowerCase()) return ''
  return ` (the user's home folder is ${home}; did you mean ${home}${rest}?)`
}
