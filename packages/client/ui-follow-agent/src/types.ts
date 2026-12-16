/** Follow-the-agent configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Largest file the live view loads and redraws while the agent streams an edit. */
export interface FollowAgentLimits {
  /** Largest file size in bytes; a larger file shows a summary row instead of its text. */
  maxBytes: number
  /** Largest line count; a longer file shows a summary row instead of its text. */
  maxLines: number
}

/** Follow-the-agent settings; the browser reads each field when it opens a file. */
export interface FollowAgentConfig {
  /** Live-view size caps. */
  limits: Volatile<FollowAgentLimits>
}
