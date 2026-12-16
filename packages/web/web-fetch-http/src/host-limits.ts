/**
 * Per-host request pacing and a bounded time-to-live cache for the local fetch provider. Both are
 * process-local and owned by one provider instance.
 * @module @deepseek-ai/dsh-web-fetch-http/host-limits
 */

/** Token-bucket state of one host. */
interface Bucket {
  tokens: number
  updatedAt: number
  /** Epoch ms before which no request may start, set from a server's `Retry-After`. */
  blockedUntil: number
}

/** Hosts tracked before idle buckets are dropped. */
const MAX_TRACKED_HOSTS = 1024

/**
 * Token bucket per host: `perSecond` tokens refill each second up to `burst`. A server's
 * `Retry-After` blocks the host until that time.
 */
export class HostRateLimiter {
  private readonly buckets = new Map<string, Bucket>()

  /**
   * @param perSecond - sustained requests per second per host.
   * @param burst - requests a host may receive back to back.
   * @param now - clock in epoch ms.
   */
  constructor(private readonly perSecond: number, private readonly burst: number, private readonly now: () => number) {}

  /**
   * Milliseconds the next request to `host` must wait; zero means it may start now and the token
   * has been taken.
   * @param host - the URL host (with port).
   * @returns the wait in milliseconds; zero when a token was consumed.
   */
  take(host: string): number {
    const now = this.now()
    const bucket = this.bucketOf(host, now)
    bucket.tokens = Math.min(this.burst, bucket.tokens + ((now - bucket.updatedAt) / 1000) * this.perSecond)
    bucket.updatedAt = now
    if (bucket.blockedUntil > now) return bucket.blockedUntil - now
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1
      return 0
    }
    return Math.ceil(((1 - bucket.tokens) / this.perSecond) * 1000)
  }

  /**
   * Block `host` until `until`, keeping a later existing block.
   * @param host - the URL host (with port).
   * @param until - epoch ms.
   */
  block(host: string, until: number): void {
    const bucket = this.bucketOf(host, this.now())
    bucket.blockedUntil = Math.max(bucket.blockedUntil, until)
  }

  private bucketOf(host: string, now: number): Bucket {
    let bucket = this.buckets.get(host)
    if (bucket === undefined) {
      if (this.buckets.size >= MAX_TRACKED_HOSTS) this.dropIdle(now)
      bucket = { tokens: this.burst, updatedAt: now, blockedUntil: 0 }
      this.buckets.set(host, bucket)
    }
    return bucket
  }

  /** Drop buckets that are full and unblocked; they carry no state a new bucket lacks. */
  private dropIdle(now: number): void {
    for (const [host, bucket] of this.buckets) {
      const refilled = bucket.tokens + ((now - bucket.updatedAt) / 1000) * this.perSecond
      if (refilled >= this.burst && bucket.blockedUntil <= now) this.buckets.delete(host)
    }
  }
}

/** A least-recently-used map whose entries expire `ttlMs` after insertion. */
export class TtlCache<V> {
  private readonly entries = new Map<string, { value: V; expiresAt: number }>()

  /**
   * @param maxEntries - entries kept; the least recently used is evicted first.
   * @param ttlMs - lifetime of an entry; zero disables the cache.
   * @param now - clock in epoch ms.
   */
  constructor(private readonly maxEntries: number, private readonly ttlMs: number, private readonly now: () => number) {}

  /**
   * Read a live entry and mark it most recently used.
   * @param key - cache key.
   * @returns the live value, or `undefined` when absent or expired.
   */
  get(key: string): V | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    this.entries.delete(key)
    if (entry.expiresAt <= this.now()) return undefined
    this.entries.set(key, entry)
    return entry.value
  }

  /**
   * Store an entry, evicting the least recently used ones beyond `maxEntries`.
   * @param key - cache key.
   * @param value - value to keep until it expires or is evicted.
   */
  set(key: string, value: V): void {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return
    this.entries.delete(key)
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs })
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      /* v8 ignore next -- size > maxEntries > 0 guarantees an oldest key */
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }
}

/**
 * Parse a `Retry-After` header: delay seconds or an HTTP date.
 * @param header - the raw header, or `null`.
 * @param now - current epoch ms.
 * @returns the delay in milliseconds (never negative), or `undefined` when absent or malformed.
 */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (header === null) return undefined
  const trimmed = header.trim()
  if (/^\d+$/u.test(trimmed)) return Number(trimmed) * 1000
  const date = Date.parse(trimmed)
  return Number.isNaN(date) ? undefined : Math.max(0, date - now)
}
