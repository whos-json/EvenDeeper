// --import preload for the measured dsh process: records peak RSS and session-log append cost, writes them on exit.
// no product code changes; it only wraps node:zlib zstdCompress and node:fs/promises open for *.jsonl.zstd appends.
import zlib from 'node:zlib'
import fsp from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const out = process.env.PERF_PROBE_OUT
const stats = { compressMs: 0, compressCalls: 0, compressInBytes: 0, appendMs: 0, appends: 0, appendBytes: 0 }
const realCompress = zlib.zstdCompress
zlib.zstdCompress = function (input, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {} }
  const t = performance.now()
  stats.compressCalls++
  stats.compressInBytes += Buffer.byteLength(input)
  return realCompress.call(this, input, opts, (err, res) => { stats.compressMs += performance.now() - t; cb(err, res) })
}
const realOpen = fsp.open
fsp.open = async function (path, flags, mode) {
  const t = performance.now()
  const handle = await realOpen.call(this, path, flags, mode)
  if (flags === 'a' && String(path).endsWith('.jsonl.zstd')) {
    const realWrite = handle.writeFile.bind(handle)
    handle.writeFile = (data, o) => { stats.appendBytes += Buffer.byteLength(data); return realWrite(data, o) }
    const realClose = handle.close.bind(handle)
    handle.close = async () => { await realClose(); stats.appends++; stats.appendMs += performance.now() - t }
  }
  return handle
}
syncBuiltinESMExports()
process.on('exit', () => {
  if (out) writeFileSync(out, JSON.stringify({ maxRssKb: process.resourceUsage().maxRSS, uptimeMs: process.uptime() * 1000, ...stats }))
})
