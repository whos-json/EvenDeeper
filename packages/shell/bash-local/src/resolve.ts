/**
 * Bash executable resolution. On Windows a bare `bash` can resolve to the WSL
 * launcher (`System32\bash.exe`), which runs commands in a different Linux
 * filesystem, so the executor prefers the Git for Windows `bash.exe`.
 * @module @deepseek-ai/dsh-bash-local/resolve
 */

import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'

/**
 * Git for Windows `bash.exe` candidates: machine and per-user installs, then
 * the `bin\bash.exe` beside each PATH entry that is a Git `cmd` or `bin` folder.
 * @param env - the environment to probe.
 * @returns candidate paths in resolution order.
 */
export function candidateGitBashPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const candidates: string[] = []
  for (const root of [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']]) {
    if (root !== undefined && root.length > 0) candidates.push(win32.join(root, 'Git', 'bin', 'bash.exe'))
  }
  if (env.LOCALAPPDATA !== undefined && env.LOCALAPPDATA.length > 0) {
    candidates.push(win32.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'))
  }
  for (const entry of (env.PATH ?? env.Path ?? '').split(';')) {
    const trimmed = entry.trim().replace(/^"|"$/g, '')
    if (/[\\/]git[\\/](cmd|bin)[\\/]?$/i.test(trimmed)) candidates.push(win32.join(trimmed, '..', 'bin', 'bash.exe'))
  }
  return candidates
}

/** Whether a candidate path names an existing file. */
function isFile(candidate: string): boolean {
  try {
    return lstatSync(candidate).isFile()
  } catch (_missing) {
    // A missing or unreadable candidate is simply not usable.
    return false
  }
}

/**
 * Find the Git for Windows `bash.exe`.
 * @param env - the environment to probe; defaults to the process environment.
 * @param exists - the file probe; defaults to a synchronous `lstat`.
 * @returns the first existing candidate, or undefined when Git for Windows is not installed.
 */
export function findGitBash(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = isFile): string | undefined {
  return candidateGitBashPaths(env).find(exists)
}

/**
 * Resolve the bash executable the executor spawns.
 * @param configured - an explicit `bashPath` config value, trusted as-is.
 * @param env - the environment to probe on Windows; defaults to the process environment.
 * @param platform - the platform to resolve for; defaults to the process platform.
 * @returns the configured path, the Git for Windows `bash.exe` on Windows when installed, else `bash` for PATH resolution.
 */
export function resolveBashPath(
  configured?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (configured !== undefined && configured.length > 0) return configured
  return (platform === 'win32' ? findGitBash(env) : undefined) ?? 'bash'
}
