/** Honor explicit opt-outs. Leave non-Anthropic providers on native defaults. */
export function cacheOptions(api: string, retention?: 'none' | 'short' | 'long') {
  const cacheRetention = retention ?? (api === 'anthropic-messages' ? 'short' : undefined)
  return cacheRetention === undefined ? {} : { cacheRetention }
}
