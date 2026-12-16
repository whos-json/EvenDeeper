// Fault-injecting loopback proxy for soak runs: forwards to the model server and, on command,
// refuses connections, answers 503, or cuts streaming responses mid-body.
// Standalone: node research/soak/fault-proxy.mjs --port 8092 --to http://127.0.0.1:8080
//   then POST http://127.0.0.1:<port+1>/fault {"mode":"refuse"|"503"|"drop","seconds":30}
// Library: import { startFaultProxy } from './fault-proxy.mjs'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

/**
 * Start the proxy.
 * @param {{ port: number, target: string, dropAfterBytes?: number, log?: (line: string) => void }} options
 * @returns {Promise<{ port: number, fault: (mode: 'refuse'|'503'|'drop', seconds: number) => Promise<void>, stats: object, close: () => Promise<void> }>}
 */
export async function startFaultProxy({ port, target, dropAfterBytes = 1500, log = () => {} }) {
  const upstreamBase = new URL(target)
  const stats = { requests: 0, refusedWindows: 0, served503: 0, dropped: 0, upstreamErrors: 0 }
  /** Active fault: mode plus the epoch ms it ends. */
  let active = { mode: 'none', until: 0 }
  const current = () => (Date.now() < active.until ? active.mode : 'none')

  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', async () => {
      stats.requests++
      const mode = current()
      if (mode === '503') {
        stats.served503++
        res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":{"message":"injected 503: model server overloaded"}}')
        return
      }
      const headers = { ...req.headers, host: upstreamBase.host }
      delete headers['content-length']
      try {
        const body = Buffer.concat(chunks)
        const upstream = await fetch(new URL(req.url, upstreamBase), {
          method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
        })
        res.writeHead(upstream.status, Object.fromEntries([...upstream.headers]
          .filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k))))
        let sent = 0
        if (upstream.body) {
          for await (const part of upstream.body) {
            res.write(part)
            sent += part.length
            // Decided per chunk so a stream already running when the window opens is cut too.
            if (current() === 'drop' && sent >= dropAfterBytes) {
              stats.dropped++
              log(`fault-proxy: dropped a stream after ${sent} bytes`)
              res.socket?.destroy()
              return
            }
          }
        }
        res.end()
      } catch (error) {
        stats.upstreamErrors++
        if (!res.headersSent) res.writeHead(502).end(String(error))
        else res.socket?.destroy()
      }
    })
  })
  server.keepAliveTimeout = 5_000

  const listen = () => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  await listen()

  /**
   * Open one fault window. `refuse` closes the listener and every open socket, so clients see
   * ECONNREFUSED until the window ends and the listener comes back on the same port.
   */
  async function fault(mode, seconds) {
    log(`fault-proxy: ${mode} for ${seconds}s`)
    active = { mode, until: Date.now() + seconds * 1000 }
    if (mode !== 'refuse') return
    stats.refusedWindows++
    await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() })
    setTimeout(() => {
      listen().then(() => log('fault-proxy: listening again'), (error) => log(`fault-proxy: relisten failed: ${error}`))
    }, seconds * 1000)
  }

  return {
    port,
    fault,
    stats,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name)
    return i < 0 ? fallback : process.argv[i + 1]
  }
  const port = Number(arg('--port', '8092'))
  const proxy = await startFaultProxy({ port, target: arg('--to', 'http://127.0.0.1:8080'), log: console.log })
  createServer((req, res) => {
    let text = ''
    req.on('data', c => { text += c })
    req.on('end', () => {
      try {
        const { mode, seconds } = JSON.parse(text || '{}')
        void proxy.fault(mode, Number(seconds))
        res.end(JSON.stringify(proxy.stats))
      } catch (error) {
        res.writeHead(400).end(String(error))
      }
    })
  }).listen(port + 1, '127.0.0.1')
  console.log(`fault proxy on 127.0.0.1:${port}, control on ${port + 1}`)
}
