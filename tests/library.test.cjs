'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')
const { createLibrary } = require('../library.cjs')

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'data')
  const file = path.join(dir, 'pattern.png')
  const width = 400,
    height = 280
  const raw = Buffer.alloc(width * height * 3)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const i = (x + y * width) * 3
      raw[i] = Math.round(127 + 90 * Math.sin(x / 17 + y / 30))
      raw[i + 1] = ((x * y) % 129) + (x > y ? 108 : 0)
      raw[i + 2] = y % 255
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toFile(file)
  return { dir, root, file, lib: createLibrary(root) }
}

test('new library, local original, cached thumbnail and persistent metadata', async (t) => {
  const { lib, root, file } = await fixture(t)
  assert.deepEqual(await lib.list(), [])
  const progress = []
  const result = await lib.importFiles(
    [
      {
        file,
        title: 'Pattern',
        tags: ['blue', 'blue'],
        date: '',
        artist: 'Test',
        id: 'test1',
      },
    ],
    (...args) => progress.push(args),
  )
  assert.deepEqual(result, { added: 1, duplicates: 0, errors: [], near: [] })
  assert.deepEqual(progress, [[1, 1]])
  const fresh = createLibrary(root)
  const [image] = await fresh.list()
  assert.equal(image.available, true)
  assert.equal(image.title, 'Pattern')
  assert.equal(image.descriptive, false)
  assert.deepEqual(image.tags, ['blue'])
  assert.equal(image.width, 400)
  assert.equal(image.orientation, 'Landscape')
  assert.equal(image.path, fresh.pathFor('test1', 'full'))
  assert.deepEqual(await fs.readFile(image.path), await fs.readFile(file))
  assert.equal((await sharp(fresh.pathFor('test1', 'thumb')).metadata()).format, 'webp')
  assert.equal(fresh.pathFor('../bad', 'full'), null)
  assert.equal(fresh.pathFor('test1', '../bad'), null)
})

test('content hash, mirrored, resized, recolored and cropped copies are excluded', async (t) => {
  const { dir, lib, file } = await fixture(t)
  const variants = [
    sharp(file).flop(),
    sharp(file).resize(213).jpeg({ quality: 86 }),
    sharp(file).modulate({ brightness: 1.05, saturation: 0.71 }),
    sharp(file).extract({ top: 28, left: 40, width: 320, height: 224 }),
    sharp(file).extract({ top: 42, left: 20, width: 320, height: 224 }).flop(),
  ]
  const files = await Promise.all(
    variants.map(async (variant, i) => {
      const target = path.join(dir, 'variant' + i + '.jpg')
      await variant.toFile(target)
      return target
    }),
  )
  const result = await lib.importFiles([file, file, ...files])
  assert.deepEqual(result.errors, [])
  assert.equal(result.duplicates, 1)
  assert.equal(result.near.length, variants.length)
  assert.equal(result.added, 1)
  assert.equal((await lib.report()).unresolvedNearDuplicates, 0)
})

test('do not mark two distinct illustrations from a shared source as copies', async (t) => {
  const { dir, lib, file } = await fixture(t)
  const second = path.join(dir, 'solid.png')
  await sharp({ create: { width: 100, height: 100, channels: 3, background: 'navy' } })
    .png()
    .toFile(second)
  const info = { source: 'https://example.com/gallery', artist: 'Test', evidence: 'Fixture' }
  const { added } = await lib.importFiles([
    { ...info, file },
    { ...info, file: second },
  ])
  assert.equal(added, 2)
  const report = await lib.report()
  assert.equal(report.artists, 1)
  assert.equal(report.sourceLinks, 1)
  assert.equal(report.unique, 2)
  assert.equal(report.loaded, 2)
  assert.equal(report.local, 2)
  assert.equal(report.exactDuplicates, 0)
  assert.equal(report.unverified, 2)
})

test('refuse invalid input, unreadable files, unsafe metadata links and unsafe restore paths', async (t) => {
  const { dir, lib, file } = await fixture(t)
  const broken = path.join(dir, 'broken.png')
  await fs.writeFile(broken, (await fs.readFile(file)).subarray(0, 240))
  const result = await lib.importFiles([
    broken,
    'relative.png',
    { file, source: 'file:///tmp/unsafe' },
    file,
  ])
  assert.equal(result.errors.length, 3)
  assert.equal(result.added, 1)
  const [image] = await lib.list()
  await assert.rejects(lib.update(image.id, { profile: 'javascript:void(0)' }))
  const backup = await lib.backup()
  backup.items[0].file = '../../escape.png'
  await assert.rejects(lib.restore(backup))
  assert.deepEqual(await lib.list(), [image])
})

test('restore metadata without granting file access or changing curated status', async (t) => {
  const { lib, file, root } = await fixture(t)
  await lib.importFiles([file])
  const [image] = await lib.list()
  assert.equal(image.descriptive, true)
  const before = await lib.backup()
  const changed = await lib.update(image.id, {
    artist: 'Changed',
    tags: ['a'],
    id: 'other',
    curated: true,
    file: 'bogus',
    width: 123,
  })
  assert.equal(changed.artist, 'Changed')
  assert.equal(changed.id, image.id)
  assert.equal(changed.curated, false)
  assert.equal(changed.width, 400)
  assert.equal(changed.path, image.path)
  await lib.restore(before)
  assert.deepEqual(await createLibrary(root).list(), [image])
  await fs.unlink(image.path)
  assert.equal((await lib.list())[0].available, false)
  assert.equal((await lib.report()).missing, 1)
  await lib.importFiles([file])
  assert.deepEqual(await lib.list(), [image])
  await fs.writeFile(image.path, 'corrupt')
  assert.equal((await lib.report()).corrupted, 1)
})

test('concurrent imports serialize and EXIF orientation is applied to dimensions', async (t) => {
  const { dir, lib, file } = await fixture(t)
  const rotated = path.join(dir, 'rotated.jpg')
  await sharp(file).withMetadata({ orientation: 6 }).jpeg().toFile(rotated)
  const imports = await Promise.all([lib.importFiles([rotated]), lib.importFiles([rotated])])
  assert.equal(
    imports.reduce((n, r) => n + r.added, 0),
    1,
  )
  const [image] = await lib.list()
  assert.equal(image.orientation, 'Portrait')
  assert.equal(image.width, 280)
  assert.equal(image.height, 400)
})
const { createRemote } = require('../library-remote.cjs')

test('public posts require the reviewed author, image and unlabelled source on every refresh', async (t) => {
  const { dir, file } = await fixture(t)
  const did = 'did:plc:test'
  const row = {
    width: 400,
    height: 280,
    artist: 'Test',
    evidence: 'Test-only record',
    uri: 'at://' + did + '/app.bsky.feed.post/abc',
    thumb: 'https://cdn.bsky.app/img/feed_thumbnail/plain/' + did + '/test',
    fullsize: 'https://cdn.bsky.app/img/feed_fullsize/plain/' + did + '/test',
  }
  const catalog = path.join(dir, 'remote.json')
  await fs.writeFile(catalog, JSON.stringify([row]))
  const live = { uri: row.uri, author: { did }, embed: { images: [row] } }
  let posts = [live],
    images = 0
  const bytes = await fs.readFile(file)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    if (String(url).startsWith('https://api.bsky.app/xrpc/app.bsky.feed.getPosts?')) {
      return Response.json({ posts })
    }
    assert.ok([row.thumb, row.fullsize].includes(url))
    images++
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } })
  })
  const remote = createRemote(dir)
  const [item] = remote.list()
  const response = await remote.response(item.id, 'full')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
  assert.equal((await remote.report()).loaded, 1)
  const before = images
  for (const changes of [
    [],
    [{ ...live, author: { did: 'did:plc:other' } }],
    [{ ...live, labels: [{ val: 'unavailable' }] }],
    [{ ...live, embed: { images: [{ ...row, fullsize: row.fullsize + 'edited' }] } }],
  ]) {
    posts = changes
    await remote.refresh()
    assert.equal((await remote.response(item.id, 'thumb')).status, 404)
  }
  assert.equal(images, before)
  await fs.writeFile(
    catalog,
    JSON.stringify([{ ...row, fullsize: 'https://example.com/not-a-bluesky-image' }]),
  )
  assert.throws(() => createRemote(dir))
})
