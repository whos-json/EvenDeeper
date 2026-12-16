/** Chromium browser tools from the pinned Playwright MCP server. @module */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { BrowserMcpConfig, mountSessionMcp, validateBrowserMcpConfig } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Cordis identity for the Playwright MCP browser provider. */
export const name = 'experimental-browser-use-playwright-mcp'

/** Services required for scoped MCP startup and prompt readiness checks. */
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

/**
 * Upstream tools withheld by default: arbitrary page script (`browser_evaluate`), Playwright code
 * execution (`browser_run_code_unsafe`), and local file transfer into pages (`browser_file_upload`,
 * `browser_drop`). Names match `@playwright/mcp` 0.0.80.
 */
export const DEFAULT_DENIED_TOOLS: readonly string[] = ['browser_evaluate', 'browser_run_code_unsafe', 'browser_file_upload', 'browser_drop']

/** Hardening settings layered over the launch or attach choice. */
export interface BrowserHardeningConfig {
  /** Upstream tool names withheld from the model and refused if called. */
  deniedTools: string[]
  /** Origins the browser may request (Playwright `--allowed-origins`); empty allows all. Not a security boundary: redirects are not checked. */
  allowedOrigins: string[]
  /** Origins the browser may not request (Playwright `--blocked-origins`), checked before `allowedOrigins`. */
  blockedOrigins: string[]
  /** Block service workers in launched browsers. */
  blockServiceWorkers: boolean
  /** Whether screenshots return image content to the model (`allow`) or only text (`omit`). */
  imageResponses: 'allow' | 'omit'
}

/** Fixed Chromium launch or existing-browser attachment settings plus hardening. */
export type Config = BrowserMcpConfig & BrowserHardeningConfig

const Hardening: Schema<Partial<BrowserHardeningConfig>, BrowserHardeningConfig> = Schema.object({
  deniedTools: Schema.array(String).default([...DEFAULT_DENIED_TOOLS]),
  allowedOrigins: Schema.array(Schema.string().pattern(/^[^;\s]+$/u)).default([]),
  blockedOrigins: Schema.array(Schema.string().pattern(/^[^;\s]+$/u)).default([]),
  blockServiceWorkers: Schema.boolean().default(true),
  imageResponses: Schema.union(['allow', 'omit'] as const).default('omit'),
})

/** Validate the launch or attachment configuration and hardening before activation. */
export const Config: Schema<unknown, Config> = Schema.intersect([BrowserMcpConfig, Hardening]) as Schema<unknown, Config>

/**
 * Expose Playwright's upstream tools in each live Session's scope, minus the denied ones.
 * The pinned npm server runs under the current Node executable behind a stdio filter that removes
 * denied tools; browser state is not persisted by DSH.
 * @param ctx - provider context supplying browser use, Agents, and tools.
 * @param config - validated browser choice, hardening, and optional tool timeout.
 */
export function apply(ctx: Context, config: Config): void {
  validateBrowserMcpConfig(config)
  const cli = join(dirname(fileURLToPath(import.meta.resolve('@playwright/mcp/package.json'))), 'cli.js')
  const filter = fileURLToPath(new URL('../tool-filter.mjs', import.meta.url))
  // Upstream environment options can otherwise replace the configured browser
  // mode or import an unrelated profile. Empty values mean absent to its parser.
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => key.toUpperCase().startsWith('PLAYWRIGHT_MCP_'))
    .map(key => [key, '']))
  const args = [filter, config.deniedTools.join(','), cli, '--browser', 'chromium']
  if (config.mode === 'attach') {
    args.push('--cdp-endpoint', config.endpoint)
  } else {
    args.push('--isolated')
    if (config.headless) args.push('--headless')
    if (config.executablePath !== undefined) args.push('--executable-path', config.executablePath)
    if (config.blockServiceWorkers) args.push('--block-service-workers')
  }
  args.push('--image-responses', config.imageResponses)
  if (config.allowedOrigins.length > 0) args.push('--allowed-origins', config.allowedOrigins.join(';'))
  if (config.blockedOrigins.length > 0) args.push('--blocked-origins', config.blockedOrigins.join(';'))
  mountSessionMcp(ctx, {
    name: 'playwright-mcp',
    exclusive: config.mode === 'attach',
    command: process.execPath,
    args,
    env,
    ...config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs },
  })
}
