'use strict'
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    headless: true,
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const pixel = fs.readFileSync(path.resolve('assets/icon.png'))
    await page.route(/^art:\/\//, (r) => r.fulfill({ contentType: 'image/png', body: pixel }))
    await page.addInitScript(() => {
      const entries = Array.from({ length: 500 }, (_, i) => ({
        id: 'a' + i,
        width: 360 + (i % 3) * 100,
        height: 475 + (i % 7) * 22,
        format: 'PNG',
        title: 'Test work ' + i,
        artist: 'Painter ' + (i % 18),
        platform: 'Test',
        tags: ['rain', 'blue'],
        orientation: 'Portrait',
        mood: 'Gentle',
        curated: i !== 8,
        fandom: 'Series',
        added: '2020-01-01',
        source: 'https://example.com/post',
        profile: 'https://example.com',
        remote: false,
      }))
      let prefs,
        full = false
      window.downloads = []
      window.__TAURI__ = {
        core: {
          invoke: async (_, args) => {
            switch (args.action) {
              case 'load':
              case 'refresh':
                return { items: entries, prefs, defaultDownloadDir: '/default' }
              case 'learn':
                return {
                  predictions: Object.keys(args.value.votes).length
                    ? { a2: { score: 1, novelty: 0.4, reason: 'test' } }
                    : {},
                  indexed: 0,
                  signals: Object.keys(args.value.votes).length,
                }
              case 'pickDownloadDir':
                return '/chosen'
              case 'download':
                window.downloads.push(args.value)
                return '/chosen/test.png'
              case 'save':
                prefs = structuredClone(args.value)
                break
              case 'fullscreen':
                return (full = !full)
              case 'update':
                return Object.assign(
                  entries.find((x) => x.id === args.value.id),
                  args.value.patch,
                )
              default:
                return null
            }
          },
        },
        event: { listen: async () => {} },
      }
    })
    await page.goto(pathToFileURL(path.resolve('ui/index.html')).href)
    const find = (s) => page.locator(s).first()
    const click = async (s) => find(s).click({ timeout: 2500 })
    const act = async (a) => click('[data-act="' + a + '"]:visible')
    const input = async (s, v) => find(s).fill(v)
    const key = (k) => page.keyboard.press(k)
    const n = () => find('#count').innerText()
    const check = async (s) => assert.ok(await find(s).isVisible(), s)
    await check('article')
    assert.equal(await n(), '500 pictures')
    assert.ok((await page.locator('article').count()) < 60)
    const pageStart = await page.evaluate(() => layout.length)
    assert.equal(pageStart, 80)
    await page.evaluate(() => {
      sc.scrollTop = sc.scrollHeight
    })
    await page.waitForFunction(() => layout.length > 80)
    await page.evaluate(() => {
      sc.scrollTop = 0
    })
    await page.waitForFunction(() => wall.querySelector('article[data-id="a0"]'))
    await act('home')
    await act('download')
    assert.deepEqual(await page.evaluate(() => window.downloads), [{ id: 'a0', permission: false }])
    assert.deepEqual(await page.evaluate(() => s.saved), [])
    await act('like')
    await act('save')
    await act('saved')
    assert.equal(await n(), '1 picture')
    await act('liked')
    assert.equal(await n(), '1 picture')
    await act('dislike')
    assert.equal(await n(), '0 pictures')
    await act('disliked')
    await act('like')
    await act('home')
    await act('refresh')
    const first = await find('article').getAttribute('data-id')
    await key('Control+r')
    await page.waitForFunction((id) => document.querySelector('article').dataset.id !== id, first)
    assert.equal(await page.locator('#viewer').isVisible(), false)
    const before = await find('article').getAttribute('data-id')
    await act('open')
    await check('#viewer')
    await click('#vtop [data-act=download]')
    assert.equal(await page.evaluate(() => window.downloads.at(-1).id), before)
    await key('ArrowRight')
    await key('1')
    await key('0')
    await act('strip')
    await check('#strip')
    await click('#strip button')
    await act('mix')
    await click('#vbar [data-act="play"]')
    await check('#vbar [title="Pause slideshow"]')
    await key('Space')
    await click('#viewer [data-act=info]')
    await check('dialog')
    await key('Escape')
    await key('Escape')
    assert.equal(await find('article').getAttribute('data-id'), before)
    await page.evaluate(() => {
      current().remote = true
    })
    await click('#actions [data-act=download]')
    await check('dialog')
    await click('button[type=submit]')
    assert.equal(await page.evaluate(() => window.downloads.length), 2)
    await click('#form input[required]')
    await click('button[type=submit]')
    assert.deepEqual(await page.evaluate(() => window.downloads.at(-1)), { id: before, permission: true })
    await page.evaluate(() => {
      current().remote = false
    })
    await act('recent')
    assert.ok((await n()).startsWith('2') || (await n()).startsWith('3'))
    await act('all')
    await act('new')
    await input('[name=name]', 'First album')
    await click('button[type=submit]')
    await act('collect')
    await click('#form input')
    await click('button[type=submit]')
    await click('.navrow[title="First album"]')
    assert.equal(await n(), '1 picture')
    await act('rename')
    await input('[name=name]', 'New album')
    await click('button[type=submit]')
    await act('menu')
    await act('hide')
    await act('hidden')
    assert.equal(await n(), '1 picture')
    await act('menu')
    await act('hide')
    await act('all')
    await act('artists')
    await act('browse')
    assert.ok(parseInt(await n()) < 30)
    await act('clear')
    await act('tags')
    await act('browse')
    await act('clear')
    await act('filter')
    await page.selectOption('[name=mood]', 'Gentle')
    await click('button[type=submit]')
    await act('clear')
    await act('mine')
    await act('menu')
    await act('edit')
    await input('[name=title]', 'Edited')
    await page.selectOption('[name=contentReview]', 'Nonsexual')
    await click('button[type=submit]')
    await act('all')
    await key('Control+f')
    await key('e')
    await input('#search', 'Edited')
    assert.equal(await n(), '1 picture')
    await input('#search', 'invalidtitle')
    await check('.empty')
    await act('clear')
    await act('back')
    await act('forward')
    await act('sources')
    await key('Escape')
    await act('help')
    await key('Escape')
    await act('random')
    await key('Escape')
    await act('panel')
    await act('panel')
    await act('home')
    await act('discover')
    assert.equal(await page.locator('.discoveryQuery').count(), 4)
    await input('[name=query-en]', 'Edited')
    await act('searchHere')
    assert.equal(await n(), '1 picture')
    await act('clear')
    await act('menu')
    await act('favorite')
    await act('favorites')
    assert.equal(await n(), '1 picture')
    await act('home')
    await act('menu')
    await act('why')
    await check('#modal')
    await key('Escape')
    await act('menu')
    await act('moreLike')
    assert.equal(await page.evaluate(() => Object.values(s.hints)[0]), 1)
    await act('menu')
    await act('uninterested')
    assert.equal(await n(), '499 pictures')
    await act('settings')
    await click('[data-section="For you"]')
    await act('blocked')
    await act('unmute')
    await key('Escape')
    assert.equal(await n(), '500 pictures')
    await act('menu')
    await act('muteArtist')
    assert.ok(parseInt(await n()) < 499)
    await act('settings')
    await click('[data-section="For you"]')
    await act('blocked')
    await act('unmute')
    await key('Escape')
    await act('settings')
    await click('[data-section="For you"]')
    await page.locator('#axis0').fill('46')
    await click('button[type=submit]')
    assert.equal(await page.evaluate(() => s.weights[0]), 46)
    await act('settings')
    await click('[data-section="For you"]')
    await act('clearLearning')
    await click('button[type=submit]')
    assert.deepEqual(
      await page.evaluate(() => [
        s.hints,
        s.engagement,
        s.favorites.length,
        s.saved.length,
        s.ignoredSaves.length,
      ]),
      [{}, {}, 1, 1, 1],
    )

    await act('settings')
    await page.selectOption('[name=theme]', 'Dark Aero')
    assert.equal(await page.getAttribute('body', 'data-theme'), 'Dark Aero')
    await key('Escape')
    await page.waitForFunction(() => document.body.dataset.theme === 'Classic Aero')
    await act('settings')
    await click('[name=motion]')
    await click('[data-section=Downloads]')
    await act('pickDownloadDir')
    assert.equal(await find('#folderPath').textContent(), '/chosen')
    await act('defaultDir')
    assert.equal(await find('#folderPath').textContent(), '/default')
    await act('pickDownloadDir')
    await click('[name=askDownload]')
    await click('[data-section="For you"]')
    await click('[name=personalize]')
    await click('[data-section=Library]')
    await click('[name=private]')
    await click('button[type=submit]')
    assert.ok((await n()).includes('Private'))
    assert.deepEqual(await page.evaluate(() => [s.downloadDir, s.askDownload, s.personalize]), [
      '/chosen',
      true,
      false,
    ])
    const history = await page.evaluate(() => s.recent)
    await act('open')
    await key('ArrowRight')
    await key('Escape')
    assert.deepEqual(await page.evaluate(() => s.recent), history)
    for (const sort of ['added', 'personal', 'saved', 'date', 'title', 'resolution', 'random', 'artist'])
      await page.selectOption('#sort', sort)
    let cases = 0
    const sizes = [
      [1366, 768],
      [1920, 1080],
      [2560, 1440],
      [3840, 2160],
    ]
    for (const theme of [
      'Classic Aero',
      'Aquatic Dream',
      'Cloud Nine',
      'Sunset Aero',
      'Midnight Aqua',
      'Dark Aero',
    ]) {
      await act('settings')
      await page.selectOption('[name=theme]', theme)
      await click('button[type=submit]')
      for (const mode of ['grid', 'list', 'film', 'masonry']) {
        await act(mode)
        for (const [w, h] of sizes) {
          for (const scale of [1, 1.25, 1.5, 2]) {
            const width = Math.round(w / scale),
              height = Math.max(430, Math.round(h / scale))
            await page.setViewportSize({ width, height })
            const bad = await page.evaluate(async () => {
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
              return ['header', '#toolbar', '.section', 'footer', '#app', '.react'].filter((s) => {
                const el = document.querySelector(s)
                return el && el.scrollWidth > el.clientWidth + 1
              })
            })
            assert.deepEqual(bad, [], [theme, mode, width, height, bad].join(' '))
            cases++
          }
        }
      }
    }
    await page.setViewportSize({ width: 620, height: 430 })
    await page.evaluate(() => {
      const input = document.getElementById('size')
      input.value = '155'
      input.dispatchEvent(new Event('input'))
    })
    for (const mode of ['list', 'grid', 'masonry', 'film']) {
      await act(mode)
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('header,footer,.react,#toolbar,.section')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          .map((el) => el.className || el.id || el.nodeName),
      )
      assert.deepEqual(overflow, [], mode + ' at minimum window and picture size')
      cases++
    }
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
    const violations = await page.evaluate(async () =>
      (await axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } })).violations.map((v) => [
        v.id,
        v.nodes.slice(0, 2).map((x) => x.target),
      ]),
    )
    console.log(JSON.stringify({ cases, violations, errors }))
    assert.deepEqual(errors, [])
    assert.deepEqual(violations, [])
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
