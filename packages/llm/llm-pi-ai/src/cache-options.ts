/**
 * Choose pi-ai cache retention: an explicit profile value wins, the Anthropic Messages route defaults to short
 * retention, and every other route keeps its provider-native default.
 * @param api - the route's pi-ai wire protocol.
 * @param retention - the profile's explicit retention, if any.
 * @returns stream options carrying `cacheRetention`, or none.
 */
export function cacheOptions(api: string, retention?: 'none' | 'short' | 'long'): { cacheRetention?: 'none' | 'short' | 'long' } {
  const cacheRetention = retention ?? (api === 'anthropic-messages' ? 'short' : undefined)
  return cacheRetention === undefined ? {} : { cacheRetention }
}
