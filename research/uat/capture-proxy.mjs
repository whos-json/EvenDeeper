// Loopback recording proxy: forwards every request to the model server and saves each request body,
// so the exact prompt, tools, reminders and parameters a harness sends can be diffed.
// Usage: node research/uat/capture-proxy.mjs --port 8091 --to http://127.0.0.1:8080 --dir <folder>
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const port = Number(arg('--port', '8091'))
const target = new URL(arg('--to', 'http://127.0.0.1:8080'))
const dir = arg('--dir', 'capture')
mkdirSync(dir, { recursive: true })
let seq = 0

createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', async () => {
    const body = Buffer.concat(chunks)
    const n = String(++seq).padStart(4, '0')
    let parsed
    try { parsed = JSON.parse(body.toString('utf8')) } catch (_notJson) { parsed = body.toString('utf8') }
    // Never record credentials: only the path, method and body are kept.
    writeFileSync(join(dir, `${n}.json`), JSON.stringify({ method: req.method, path: req.url, body: parsed }, null, 2))
    const headers = { ...req.headers, host: target.host }
    delete headers['content-length']
    try {
      const upstream = await fetch(new URL(req.url, target), { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body })
      res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k))))
      if (upstream.body) for await (const part of upstream.body) res.write(part)
      res.end()
    } catch (error) {
      res.writeHead(502).end(String(error))
    }
  })
}).listen(port, '127.0.0.1', () => console.log(`capture proxy on 127.0.0.1:${port} -> ${target.href}, writing ${dir}`))
