/**
 * Destination policy for anonymous fetches: classifies IP addresses as public or non-public,
 * matches the `allowedHosts` escape hatch, and builds the connect-time DNS lookup that refuses a
 * host when any resolved address is non-public. The lookup runs inside the socket connect, so the
 * address that passed the check is the address the socket uses: a later DNS answer (rebinding)
 * cannot swap it.
 * @module @deepseek-ai/dsh-web-fetch-http/netguard
 */

import net from 'node:net'
import type { LookupAddress } from 'node:dns'
import type { BlockList, LookupFunction } from 'node:net'
import { WebError } from '@deepseek-ai/dsh-web'

/** IPv4 ranges that are not globally reachable unicast destinations (RFC 6890 and successors). */
const NON_PUBLIC_V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]

/** IPv6 ranges that are not globally reachable unicast destinations; IPv4-mapped forms use the IPv4 table. */
const NON_PUBLIC_V6: readonly (readonly [string, number])[] = [
  ['::', 96], ['100::', 64], ['2001:2::', 48], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10],
  ['fec0::', 10], ['ff00::', 8],
]


/**
 * Prefixes whose addresses embed an IPv4 destination in their low 32 bits (NAT64 and 6to4);
 * the embedded address decides.
 */
const EMBEDDED_V4_PREFIXES: readonly (readonly [string, number])[] = [['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16]]

/** The range tables as block lists, built on first use so module load needs no socket API. */
let blockLists: { readonly nonPublic: BlockList; readonly embeddedV4: BlockList } | undefined

/** @returns the non-public and embedded-IPv4 block lists. */
function lists(): { readonly nonPublic: BlockList; readonly embeddedV4: BlockList } {
  if (blockLists !== undefined) return blockLists
  const nonPublic = new net.BlockList()
  for (const [network, prefix] of NON_PUBLIC_V4) nonPublic.addSubnet(network, prefix, 'ipv4')
  for (const [network, prefix] of NON_PUBLIC_V6) nonPublic.addSubnet(network, prefix, 'ipv6')
  const embeddedV4 = new net.BlockList()
  for (const [network, prefix] of EMBEDDED_V4_PREFIXES) embeddedV4.addSubnet(network, prefix, 'ipv6')
  blockLists = { nonPublic, embeddedV4 }
  return blockLists
}

/**
 * Expand an IPv6 address to its eight 16-bit groups.
 * @param address - a valid IPv6 address, possibly with an embedded dotted IPv4 tail.
 * @returns the eight groups.
 */
function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase()
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/u.exec(text)
  if (dotted !== null) {
    const [a, b, c, d] = dotted[1]!.split('.').map(Number) as [number, number, number, number]
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head = '', tail] = text.split('::')
  const left = head === '' ? [] : head.split(':')
  const right = tail === undefined || tail === '' ? [] : tail.split(':')
  const fill = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0')
  return [...left, ...fill, ...right].map(group => Number.parseInt(group, 16))
}

/**
 * Whether an IP address is a globally reachable unicast destination. IPv4-mapped, NAT64 and 6to4
 * IPv6 forms are judged by the IPv4 address they carry.
 * @param address - an IPv4 or IPv6 address literal without brackets.
 * @returns true for a public address; false for a non-public address or a non-address string.
 */
export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address)
  const { nonPublic, embeddedV4 } = lists()
  if (family === 4) return !nonPublic.check(address, 'ipv4')
  if (family !== 6) return false
  if (nonPublic.check(address, 'ipv6')) return false
  if (embeddedV4.check(address, 'ipv6')) {
    const groups = ipv6Groups(address)
    const high = groups[6]!
    const low = groups[7]!
    const v4 = address.toLowerCase().startsWith('2002:')
      ? `${groups[1]! >> 8}.${groups[1]! & 255}.${groups[2]! >> 8}.${groups[2]! & 255}`
      : `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
    return !nonPublic.check(v4, 'ipv4')
  }
  return true
}

/**
 * The host of a URL as an address literal, with IPv6 brackets removed, or `undefined` for a name.
 * WHATWG URL parsing already normalizes decimal, octal and hexadecimal IPv4 spellings.
 * @param url - a parsed HTTP(S) URL.
 * @returns the address literal, or `undefined` when the host is a DNS name.
 */
export function addressLiteralOf(url: URL): string | undefined {
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname
  return net.isIP(host) === 0 ? undefined : host
}

/**
 * Whether a URL's host is listed in `allowedHosts`. An entry names a host (`localhost`, `10.0.0.5`,
 * `[::1]`) or a host with port (`localhost:5173`); matching ignores case, and a hostless port
 * defaults by scheme.
 * @param url - a parsed HTTP(S) URL.
 * @param allowedHosts - configured entries.
 * @returns true when an entry matches the host, or the host and effective port.
 */
export function isAllowedHost(url: URL, allowedHosts: readonly string[]): boolean {
  const hostname = url.hostname.toLowerCase()
  const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port
  return allowedHosts.some((entry) => {
    const normalized = entry.trim().toLowerCase()
    return normalized === hostname || normalized === `${hostname}:${port}`
  })
}

/**
 * Refuse a URL whose host is visibly non-public before any connection: a non-public address
 * literal, or `localhost` and its subdomains. DNS names are checked at connect time by
 * {@link guardedLookup}.
 * @param url - a parsed HTTP(S) URL that `allowedHosts` does not list.
 * @throws WebError `WEB_BLOCKED_URL` for a visibly non-public host.
 */
export function assertVisiblyPublic(url: URL): void {
  const literal = addressLiteralOf(url)
  const hostname = url.hostname.toLowerCase().replace(/\.$/u, '')
  if ((literal !== undefined && !isPublicAddress(literal)) || hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw blockedDestination(url.hostname)
  }
}

/**
 * The refusal for a non-public destination, naming the opt-ins.
 * @param host - the refused host or address.
 * @returns the `WEB_BLOCKED_URL` error.
 */
export function blockedDestination(host: string): WebError {
  return new WebError(
    `refusing to fetch ${host}: it is a loopback, private, link-local or other non-public address. `
    + 'web_fetch only reaches public hosts; an operator can list the host in web-fetch-http allowedHosts or set allowPrivateNetwork.',
    'WEB_BLOCKED_URL',
  )
}

/** The callback form of `dns.lookup` that {@link guardedLookup} wraps; tests pass a stub. */
export type DnsLookup = (hostname: string, options: { all: true }, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void

/**
 * Build a socket `lookup` that resolves every address of a host and fails when any of them is
 * non-public. Passing it as the connector's `lookup` makes the checked answer the connected one.
 * @param resolve - the resolver, normally `dns.lookup`.
 * @returns a lookup for `net.connect` / `tls.connect` options.
 */
export function guardedLookup(resolve: DnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, addresses) => {
      if (error !== null) {
        callback(error, '', 0)
        return
      }
      const family = options.family === 'IPv4' ? 4 : options.family === 'IPv6' ? 6 : options.family
      const candidates = family === 4 || family === 6 ? addresses.filter(entry => entry.family === family) : addresses
      if (addresses.some(entry => !isPublicAddress(entry.address))) {
        callback(blockedDestination(hostname), '', 0)
        return
      }
      const [first] = candidates
      if (first === undefined) {
        callback(Object.assign(/* plain-error: mirrors the dns error shape the transport-failure classifier reads. */ new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), '', 0)
        return
      }
      if (options.all === true) callback(null, candidates)
      else callback(null, first.address, first.family)
    })
  }
}
