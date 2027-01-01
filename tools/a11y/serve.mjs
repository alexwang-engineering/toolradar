// Serves the hosted web page (web/ plus data/*.json, the files the Pages workflow
// publishes) and starts Chromium, for the checks in this folder.
//
// CHROME_PATH=/path/to/chrome uses an installed browser instead.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize, resolve } from 'node:path'

const require = createRequire(new URL('./package.json', import.meta.url))
const { chromium } = require('playwright')
export const AXE = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8')

const REPO = resolve(new URL('../..', import.meta.url).pathname)
const FILES = { '/tools.json': 'data/tools.json', '/history.json': 'data/history.json' }
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' }

// A check can put other data in place of a file: answers.set('/tools.json', {...}).
export const answers = new Map()
export const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (path === '/') path = '/index.html'
  if (answers.has(path)) {
    const answer = answers.get(path)
    if (answer === null) { res.writeHead(503).end(); return }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
    return
  }
  const file = FILES[path] ? join(REPO, FILES[path]) : join(REPO, 'web', path)
  if (!file.startsWith(REPO)) { res.writeHead(403).end(); return }
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
export const base = `http://127.0.0.1:${server.address().port}/`
export const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
