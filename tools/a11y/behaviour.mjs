// Opens the hosted page with a small made-up list in Chromium and uses it.
//
//   node tools/a11y/behaviour.mjs
import assert from 'node:assert/strict'
import { answers, base, browser, server } from './serve.mjs'

// Three categories of twelve tools over three weeks. Tool 0 has the most stars.
// In the last week ai/tool-5 climbed from rank 9, and ai/tool-11 is new.
const CATS = [['ai', 'AI & Productivity'], ['dev', 'Dev Tools & Libraries'], ['learn', 'Learning Resources']]
const LANGS = ['Python', 'Go', 'Rust']
const url = (cat, i) => `https://github.com/${cat}/tool-${i}`
function tools(cat, week) {
  const list = Array.from({ length: 12 }, (_, i) => ({
    id: `gh_${cat}_${i}`, name: `${cat}/tool-${i}`, description: `Description ${i} of a ${cat} thing`, url: url(cat, i),
    source: 'GitHub', score: (12 - i) * 1000 + week * 10, tags: [LANGS[i % 3]],
  }))
  if (cat === 'ai' && week < 2) { list[5].score = 3500; list.splice(11, 1) }
  if (cat === 'learn') Object.assign(list[11], { id: 'hn_4242', name: 'A guide shown on HN', url: 'https://guide.example/', source: 'HackerNews', score: 321, tags: [] })
  return list.sort((a, b) => b.score - a.score).map((t, i) => ({ ...t, rank: i + 1 }))
}
const WEEKS = [['2026-W51', '2026-12-17'], ['2026-W52', '2026-12-24'], ['2026-W53', '2026-12-31']]
const NOW = '2027-01-01T12:00:00Z'
function use() {
  const categories = CATS.map(([id, name], i) => ({ id, name, rank: i + 1, tools: tools(id, 2) }))
  answers.set('/tools.json', { last_updated: '2026-12-31T13:00:00+00:00', total_tools: 36, suggestion_of_the_day: categories[0].tools[0], categories })
  answers.set('/history.json', { weeks: WEEKS.map(([week, date], w) => ({ week, date, tools: Object.fromEntries(CATS.flatMap(([id]) =>
    tools(id, w).map(t => [t.url, [t.name, t.score, t.rank, id, t.tags[0] ?? null, t.source === 'HackerNews' ? 'points' : 'stars']]))) })) })
}

let failures = 0
async function check(name, run) {
  use()
  try {
    await run()
    console.log(`✓ ${name}`)
  } catch (error) {
    failures++
    console.log(`✗ ${name}\n    ${error.message}`)
  }
}

// The page as on GitHub Pages, on 1 January 2027, closed again after use.
async function open(hash, act, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'UTC', ...options })
  await context.route(u => u.protocol !== 'blob:' && !u.href.startsWith(base), route => route.abort())
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.clock.setFixedTime(new Date(NOW))
  page.setDefaultTimeout(8000)
  try {
    await page.goto(`${base}?hosted${hash}`, { waitUntil: 'networkidle' })
    await act(page, context)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
const phone = { viewport: { width: 320, height: 640 }, hasTouch: true }
const text = (page, selector) => page.locator(selector).innerText()
const names = page => page.$$eval('#panel .list b', all => all.map(b => b.textContent))

await check('the page shows the list and fits a 320 px phone', async () => {
  await open('', async page => {
    assert.equal(await page.locator('#radarDots .pt').count(), 36)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  }, phone)
})

await check('numbers go from thousands to millions', async () => {
  await open('', async page => {
    assert.deepEqual(await page.evaluate(() => [999, 1000, 999949, 999950].map(fmtNum)), ['999', '1.0k', '999.9k', '1.0M'])
  })
})

await check('dates are the same day everywhere', async () => {
  for (const timezoneId of ['America/Los_Angeles', 'Asia/Shanghai']) {
    await open('#week=2026-W51', async page => {
      assert.match(await text(page, '#meta'), /collected on 17 December 2026/)
      assert.match(await text(page, '#weekLabel'), /17 Dec 2026/)
    }, { timezoneId })
  }
  await open('', async page => assert.match(await text(page, '#meta'), /31 December 2026 \(yesterday\)/))
})

await check('install commands are marked as guesses, and cloning is always offered', async () => {
  await open(`#tool=${encodeURIComponent(url('ai', 0))}`, async page => {
    assert.match(await text(page, '#drawerBody'), /git clone --depth=1 https:\/\/github.com\/ai\/tool-0.git/)
    assert.match(await text(page, '#drawerBody'), /Install, guessed from the name\s+pipx install tool-0/)
  })
  await open(`#tool=${encodeURIComponent(url('learn', 0))}`, async page => {
    assert.doesNotMatch(await text(page, '#drawerBody'), /pipx/)
    assert.match(await text(page, '#drawerBody'), /git clone/)
  })
})

await check('the web page has no buttons that only work in the desktop app', async () => {
  await open(`#tool=${encodeURIComponent(url('ai', 0))}`, async page => {
    assert.equal(await page.locator('#drawerBody button:disabled').count(), 0)
    assert.equal(await page.locator('#cloneBtn').count(), 0)
  })
})

await check('the keyboard stays on a category or language after choosing it', async () => {
  await open('', async page => {
    for (const button of ['#legend [data-cat="dev"]', '#langs [data-lang="Go"]']) {
      await page.focus(button)
      await page.keyboard.press('Enter')
      assert.ok(await page.$eval(button, b => b === document.activeElement), button)
    }
  })
})

await check('a language can be chosen inside a category', async () => {
  await open('#cat=ai', async page => {
    await page.click('#langs [data-lang="Go"]')
    assert.match(await text(page, '#panel'), /4 matches\s+for Go, in AI & Productivity/)
    assert.deepEqual(await names(page), ['ai/tool-1', 'ai/tool-4', 'ai/tool-7', 'ai/tool-10'])
    assert.match(page.url(), /cat=ai&lang=Go/)
    assert.match(await text(page, '#langs [data-lang="Go"]'), /4/)
  })
})

await check('every match can be reached', async () => {
  await open('#q=thing', async page => {
    assert.equal((await names(page)).length, 20)
    await page.click('#more')
    assert.equal((await names(page)).length, 36)
  })
})

await check('a search looks for every word, names first', async () => {
  await open('', async page => {
    await page.fill('#search', 'tool-3 rust')
    assert.match(await text(page, '#panel'), /0 matches/)
    await page.fill('#search', 'python productivity')
    assert.equal((await names(page)).length, 4)
    await page.fill('#search', '10')
    assert.ok((await names(page)).every(n => n.includes('10')))
    assert.equal(await page.textContent('#announce'), '3 matches')
  })
})

await check('a tool that returns after a break is not called new', async () => {
  const weeks = answers.get('/history.json').weeks
  delete weeks[1].tools[url('dev', 2)]
  await open('#cat=dev', async page => {
    const row = page.locator(`#panel [data-key="${url('dev', 2)}"] em`)
    assert.equal(await row.innerText(), 'back')
  })
  await open('', async page => assert.match(await text(page, '#panel'), /\n1 new since 24 December/))
})

await check('a tool shows the stars it gained', async () => {
  await open(`#tool=${encodeURIComponent(url('ai', 5))}`, async page => assert.match(await text(page, '.d-grid'), /7\.0k \+3\.5k/))
  await open(`#tool=${encodeURIComponent(url('ai', 0))}`, async page => assert.match(await text(page, '.d-grid'), /12\.0k \+10/))
})

await check('the overview lists what gained the most', async () => {
  await open('', async page => {
    const first = page.locator('#gaining button').first()
    assert.match(await first.innerText(), /ai\/tool-5[\s\S]*\+3\.5k/)
  })
})

await check('a category can be put in another order, and the address keeps it', async () => {
  await open('#cat=ai', async page => {
    await page.selectOption('#sort', 'gain')
    assert.equal((await names(page))[0], 'ai/tool-5')
    await page.reload()
    assert.equal((await names(page))[0], 'ai/tool-5')
    await page.selectOption('#sort', 'name')
    assert.deepEqual((await names(page)).slice(0, 3), ['ai/tool-0', 'ai/tool-1', 'ai/tool-10'])
  })
})

await check('the pick of the day changes every day and opens its tool', async () => {
  const picks = new Set()
  await open('', async page => {
    for (const day of ['01', '02', '03']) {
      await page.clock.setFixedTime(new Date(`2027-01-${day}T12:00:00Z`))
      await page.reload({ waitUntil: 'networkidle' })
      picks.add(await text(page, '.pick b'))
    }
    await page.click('.pick button')
    assert.ok(picks.has(await text(page, '#dTitle')))
  })
  assert.equal(picks.size, 3)
})

await check('a tool from Hacker News leads to its comments', async () => {
  await open(`#tool=${encodeURIComponent('https://guide.example/')}`, async page => {
    assert.equal(await page.getAttribute('#dTalk', 'href'), 'https://news.ycombinator.com/item?id=4242')
    assert.match(await text(page, '#drawerBody'), /321/)
  })
  await open(`#tool=${encodeURIComponent(url('ai', 0))}`, async page => assert.equal(await page.locator('#dTalk').count(), 0))
})

await check('one tool with few stars does not squeeze the others together', async () => {
  answers.get('/tools.json').categories[1].tools[11].score = 1
  await open('', async page => {
    const [lowest, middle, top] = await page.evaluate(() => [1, 4000, 12020].map(radial))
    assert.ok(lowest === 0.3 && middle > 0.4 && middle < 0.85 && top > 0.99, [lowest, middle, top].join())
  })
})

await check('names on the radar can be read on a phone', async () => {
  await open('#cat=ai', async page => {
    const heights = await page.$$eval('#radarNames text', all => all.map(t => t.getBoundingClientRect().height))
    assert.ok(heights.length > 2 && Math.min(...heights) > 9, heights.join())
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  }, phone)
})

await check('tools can be saved and found again, even when they left the list', async () => {
  await open(`#tool=${encodeURIComponent(url('ai', 3))}`, async page => {
    await page.click('#saveBtn')
    await page.click('#drawerClose')
    await page.evaluate(() => localStorage.setItem('toolradar-saved', JSON.stringify({ ...JSON.parse(localStorage.getItem('toolradar-saved')), 'https://github.com/x/old': 'x/old' })))
    await page.reload({ waitUntil: 'networkidle' })
    assert.equal(await text(page, '#savedBtn'), 'Saved 2')
    await page.click('#savedBtn')
    assert.deepEqual(await names(page), ['ai/tool-3'])
    assert.equal(await page.getAttribute('.gone', 'href'), 'https://github.com/x/old')
  })
})

await check('the Back button closes a tool or a category before it leaves the page', async () => {
  await open('', async page => {
    await page.click('#legend [data-cat="ai"]')
    await page.click('#panel .list button')
    await page.click('#cmpToggle')
    await page.goBack()
    await page.waitForFunction(() => document.getElementById('drawer').classList.contains('hidden'))
    assert.match(page.url(), /cat=ai&compare=/)
    await page.click('#panel .list button')
    await page.click('#drawerClose')
    await page.waitForFunction(() => !location.hash.includes('tool='))
    await page.goBack()
    await page.waitForFunction(() => !location.hash.includes('cat='))
    assert.equal(await text(page, '.pick small'), 'Pick of the day')
  })
  await open('', async page => {
    await page.click('#legend [data-cat="ai"]')
    await page.click('#backBtn')
    await page.waitForFunction(() => location.hash === '')
    await page.goBack()
    assert.equal(page.url(), 'about:blank')
  })
})

await check('the next tool of the list opens without closing the panel', async () => {
  await open('#cat=ai', async page => {
    await page.click('#panel .list button')
    assert.ok(await page.isDisabled('#prevTool'))
    await page.click('#nextTool')
    assert.equal(await text(page, '#dTitle'), 'ai/tool-1')
    await page.keyboard.press('Enter')
    assert.equal(await text(page, '#dTitle'), 'ai/tool-2')
    assert.match(await text(page, '.d-walk'), /3 of 10/)
    await page.click('#drawerClose')
    await page.waitForFunction(() => location.hash === '#cat=ai')
  })
})

await check('the title names what is open', async () => {
  await open('#cat=ai', async page => {
    assert.equal(await page.title(), 'AI & Productivity · ToolRadar')
    await page.click('#panel .list button')
    assert.equal(await page.title(), 'ai/tool-0 · ToolRadar')
  })
})

await check('the list on screen can be downloaded, and no cell runs as a formula', async () => {
  answers.get('/tools.json').categories[0].tools[0].description = '=HYPERLINK("https://evil.example")'
  await open('#cat=ai', async page => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#csv')])
    assert.equal(download.suggestedFilename(), 'toolradar-2026-W53-ai.csv')
    const { readFile } = await import('node:fs/promises')
    const lines = (await readFile(await download.path(), 'utf8')).split('\r\n')
    assert.equal(lines.length, 13)
    assert.ok(lines[1].endsWith(`"'=HYPERLINK(""https://evil.example"")"`), lines[1])
  })
})

await check('a tap beside a dot opens the nearest tool', async () => {
  await open('#cat=ai', async page => {
    const spot = await page.evaluate(() => {
      const g = document.querySelector('#radarDots .pt'), b = g.querySelector('.dot').getBoundingClientRect()
      return [b.left + b.width / 2, b.top + b.height / 2 - 9, nearestDot(b.left + b.width / 2, b.top + b.height / 2 - 9)]
    })
    await page.touchscreen.tap(spot[0], spot[1])
    await page.waitForFunction(() => location.hash.includes('tool='))
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('tool'), spot[2])
  }, phone)
})

await check('a list that did not load can be asked for again', async () => {
  const list = answers.get('/tools.json')
  answers.set('/tools.json', null)
  await open('', async page => {
    assert.equal(await text(page, '#emptyTitle'), 'The list did not load')
    answers.set('/tools.json', list)
    await page.click('#retryBtn')
    await page.waitForSelector('#empty', { state: 'hidden' })
    assert.equal(await page.locator('#radarDots .pt').count(), 36)
  })
})

await check('without JavaScript the page says what is missing', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto(`${base}?hosted`)
  assert.ok(await page.isVisible('.nojs'))
  await context.close()
})

await check('the list is worked out once per collection, not on every key press', async () => {
  await open('', async page => {
    const same = await page.evaluate(() => {
      const before = shown()
      S.query = 'tool'; render()
      const typed = shown() === before
      setStep(0)
      return [typed, shown() === before]
    })
    assert.deepEqual(same, [true, false])
  })
})

await check('after a longer break the overview counts from your last visit', async () => {
  for (const week of answers.get('/history.json').weeks) if (week.week !== '2026-W53') delete week.tools[url('dev', 4)]
  answers.get('/history.json').weeks[1].tools[url('dev', 4)] = ['dev/tool-4', 8000, 5, 'dev', 'Go', 'stars']
  await open('', async page => {
    assert.match(await text(page, '#panel'), /\n1 new since 24 December/)
    await page.evaluate(() => localStorage.setItem('toolradar-seen', '2026-W51'))
    await page.reload({ waitUntil: 'networkidle' })
    assert.match(await text(page, '#panel'), /\n2 new since your last visit \(17 December\)/)
    await page.reload({ waitUntil: 'networkidle' })
    assert.match(await text(page, '#panel'), /\n1 new since 24 December/)
  })
})

await check('tools from Hacker News can be seen on their own', async () => {
  await open('', async page => {
    await page.click('#hnBtn')
    assert.deepEqual(await names(page), ['A guide shown on HN'])
    await page.reload({ waitUntil: 'networkidle' })
    assert.deepEqual(await names(page), ['A guide shown on HN'])
  })
})

await check('high contrast still shows what is chosen', async () => {
  await open('#cat=ai', async page => {
    await page.emulateMedia({ forcedColors: 'active' })
    const colour = s => page.$eval(s, e => getComputedStyle(e).backgroundColor)
    assert.notEqual(await colour('#legend [data-cat="ai"]'), await colour('#legend [data-cat="dev"]'))
  })
})

await check('the list prints without the radar and the buttons', async () => {
  await open('#cat=ai', async page => {
    await page.emulateMedia({ media: 'print' })
    assert.equal(await page.isVisible('#radar'), false)
    assert.equal(await page.isVisible('#search'), false)
    assert.ok(await page.isVisible('#panel .list'))
    assert.equal(await page.$eval('#panel .list b', e => getComputedStyle(e).color), 'rgb(0, 0, 0)')
  })
})

await check('a link can open a comparison', async () => {
  await open(`#compare=${encodeURIComponent(url('ai', 0) + ' ' + url('dev', 1))}`, async page => {
    await page.click('#compareBtn')
    const link = page.url()
    await page.click('#drawerClose')
    await page.waitForFunction(() => !location.hash.includes('show='))
    await page.goto('about:blank')
    await page.goto(link, { waitUntil: 'networkidle' })
    assert.equal(await text(page, '#dTitle'), 'Comparing 2 tools')
  })
})

// --- end of checks ---
await browser.close()
server.close()
process.exit(failures ? 1 : 0)
