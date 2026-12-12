/**
 * Static server for the webview frame-timing profile (docs/perf/2026-12-webview-drag-profile.md): serves a production
 * build (`npm run generate` -> `.output/public`, SPA fallback `200.html`) and injects `harness.js` as the first script
 * of every HTML page. The harness reads its plan from `/__perf/config` and posts results to `/__perf/report`, which
 * this server hands to the runner (`onReport`). The Tauri sandbox points its `devUrl` here, Chromium navigates here.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dropRules } from './dropRules.mjs'

const HARNESS = fileURLToPath(new URL('./harness.js', import.meta.url))
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json',
}

/** Starts the server; `state.config` is what the harness reads, `onReport(entry)` gets every posted entry. */
export function startServer({ root, port, state, onReport = () => {}, onLog = message => console.log(`[page] ${message}`) }) {
  const html = file => readFileSync(file, 'utf8').replace('<head>', '<head><script src="/__perf/harness.js"></script>')
  const body = request => new Promise((resolve) => {
    let data = ''
    request.on('data', chunk => (data += chunk))
    request.on('end', () => resolve(data ? JSON.parse(data) : {}))
  })
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    const path = url.pathname
    if (path === '/__perf/harness.js') {
      response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
      // `--drop-rules` (#1160): the function's source rides along, the harness calls it when the plan names a regex
      return response.end(`window.__perfDropRules = ${dropRules.toString()}\n${readFileSync(HARNESS, 'utf8')}`)
    }
    if (path === '/__perf/config') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      const config = state.config
      // a plan runs once per page load; a reload (the seed, a crash) gets nothing unless the runner re-arms it
      if (config && !config.repeat) state.config = null
      return response.end(JSON.stringify(config ?? {}))
    }
    if (path === '/__perf/report' && request.method === 'POST') {
      onReport(await body(request))
      response.writeHead(204)
      return response.end()
    }
    if (path === '/__perf/log' && request.method === 'POST') {
      onLog((await body(request)).message)
      response.writeHead(204)
      return response.end()
    }
    let file = normalize(join(root, decodeURIComponent(path)))
    if (!file.startsWith(root)) {
      response.writeHead(403)
      return response.end()
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) file = join(root, '200.html')
    const type = TYPES[extname(file)] ?? 'application/octet-stream'
    if (type.startsWith('text/html')) {
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
      return response.end(html(file))
    }
    response.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=3600' })
    createReadStream(file).pipe(response)
  })
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)))
}
