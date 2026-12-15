// Runs axe on the hosted web page (web/ plus data/*.json, the same files the
// Pages workflow publishes) in Chromium at a phone and a desktop width, in
// the states people actually use: the radar, one category opened, a
// language picked, and a tool's panel open. Fails on any WCAG 2.x A/AA
// finding and on Label in Name (WCAG 2.5.3), which axe leaves off by default.
//
//   npm ci --prefix tools/a11y && (cd tools/a11y && npx playwright install chromium)
//   node tools/a11y/check.mjs
//
// CHROME_PATH=/path/to/chrome uses an installed browser instead.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize, resolve } from 'node:path'

const require = createRequire(new URL('./package.json', import.meta.url))
const { chromium } = require('playwright')
const AXE = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8')

const REPO = resolve(new URL('../..', import.meta.url).pathname)
const FILES = { '/tools.json': 'data/tools.json', '/history.json': 'data/history.json' }
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' }

const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (path === '/') path = '/index.html'
  const file = FILES[path] ? join(REPO, FILES[path]) : join(REPO, 'web', path)
  if (!file.startsWith(REPO)) { res.writeHead(403).end(); return }
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${server.address().port}/`

async function audit(page, state) {
  await page.addScriptTag({ content: AXE })
  return page.evaluate(async state => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'] },
      rules: { 'label-content-name-mismatch': { enabled: true } },
    })
    return result.violations.map(v => `${state}: ${v.id} (${v.impact}): ${v.help}\n      ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join('\n      ')}`)
  }, state)
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const found = []
for (const width of [390, 1280]) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.route(url => !url.href.startsWith(base), route => route.abort())
  const page = await context.newPage()
  page.on('pageerror', e => found.push(`${width} px: page error: ${e.message}`))
  // ?hosted runs the page as it runs on GitHub Pages (static JSON, no local server).
  await page.goto(base + '?hosted', { waitUntil: 'networkidle' })
  const states = [
    ['radar', async () => {}],
    ['a category', async () => page.locator('#legend button').first().click()],
    ['a language', async () => page.locator('#langs button').first().click()],
    ['a tool panel', async () => {
      await page.locator('#side button[data-key]').first().click()
      await page.locator('#drawer').waitFor({ state: 'visible' })
    }],
  ]
  for (const [state, act] of states) {
    await act()
    await page.waitForTimeout(400)
    const v = await audit(page, `${state} at ${width} px`)
    console.log(v.length ? `✗ ${state} at ${width} px` : `✓ ${state} at ${width} px`)
    found.push(...v)
  }
  await context.close()
}
await browser.close()
server.close()
if (found.length) {
  console.log('\n' + found.join('\n'))
  process.exit(1)
}
