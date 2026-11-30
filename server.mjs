// Servidor de producao na VPS (substitui a Vercel).
// Entrega o build do Vite (dist/) com fallback de SPA e roda as funcoes de api/
// com a mesma interface das funcoes Node da Vercel: req.query, req.body,
// res.status(), res.json(). Sem dependencias alem das que as funcoes ja usam.
import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'

const PORT = Number(process.env.PORT || 3000)
const DIST = join(process.cwd(), 'dist')
const MAX_BODY = 1024 * 1024

// Mesmos cabecalhos do vercel.json
const SECURITY_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.wasm': 'application/wasm',
}

// Rotas de API: caminho -> modulo (carregado sob demanda)
const API_ROUTES = { '/api/tarefas': './api/tarefas/index.js' }
const apiCache = new Map()

function vercelLikeResponse(res) {
  res.status = (code) => { res.statusCode = code; return res }
  res.json = (body) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
    return res
  }
  res.send = (body) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return res }
  return res
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) throw Object.assign(new Error('payload_too_large'), { code: 413 })
    chunks.push(c)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return undefined
  const type = req.headers['content-type'] || ''
  if (type.includes('application/json')) {
    try { return JSON.parse(raw) } catch { throw Object.assign(new Error('invalid_json'), { code: 400 }) }
  }
  return raw
}

async function handleApi(req, res, url, modPath) {
  vercelLikeResponse(res)
  try {
    if (!apiCache.has(modPath)) apiCache.set(modPath, (await import(modPath)).default)
    req.query = Object.fromEntries(url.searchParams)
    req.body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : undefined
    await apiCache.get(modPath)(req, res)
  } catch (err) {
    const code = err.code === 413 || err.code === 400 ? err.code : 500
    if (code === 500) console.error('[api]', url.pathname, err)
    if (!res.headersSent) res.status(code).json({ success: false, data: null, error: err.message, message: null })
  }
}

async function serveFile(res, filePath, method) {
  const body = await readFile(filePath)
  const isAsset = filePath.startsWith(join(DIST, 'assets'))
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Length': body.length,
  })
  res.end(method === 'HEAD' ? undefined : body)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname

  if (path === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok') }

  const apiPath = path.replace(/\/+$/, '')
  if (API_ROUTES[apiPath]) return handleApi(req, res, url, API_ROUTES[apiPath])
  if (path.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"not_found"}') }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end() }

  try {
    const safe = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '')
    const candidate = join(DIST, safe)
    if (candidate.startsWith(DIST)) {
      const s = await stat(candidate).catch(() => null)
      if (s?.isFile()) return await serveFile(res, candidate, req.method)
    }
    // SPA: tudo cai no index.html (igual ao rewrite da Vercel)
    return await serveFile(res, join(DIST, 'index.html'), req.method)
  } catch (err) {
    console.error('[static]', path, err)
    res.writeHead(500); res.end()
  }
})

server.listen(PORT, '0.0.0.0', () => console.log(`totum-system ouvindo na porta ${PORT}`))
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)))
