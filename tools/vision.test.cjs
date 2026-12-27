'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { promises: fs, existsSync } = require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const sharp = require('sharp')
const { index, isVector, pixels, encoder, validatePrompts } = require('./vision.cjs')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const parent = path.resolve(__dirname, '../qa-data')

async function fixture(t) {
  await fs.mkdir(parent, { recursive: true })
  const root = await fs.mkdtemp(path.join(parent, 'vision-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const file = (name) => path.join(root, name)
  const put = async (name, value) => fs.writeFile(file(name), JSON.stringify(value))
  const load = async () => JSON.parse(await fs.readFile(file('vision.json')))
  const image = await sharp({
    create: { width: 64, height: 36, channels: 3, background: 'teal' },
  })
    .webp()
    .toBuffer()
  const hash = digest(image)
  const uri = 'at://did:plc:example/app.bsky.feed.post/123'
  const remoteId = 'remote-' + digest(uri + '/0')
  const post = { uri, thumb: 'fixture-thumb', fullsize: 'fixture-full' }
  await fs.mkdir(file('thumbnails'))
  await fs.writeFile(file('thumbnails/' + hash + '.webp'), image)
  await put('library.json', { items: [{ id: hash, hash }] })
  await put('remote.json', [post])
  const requests = []
  const deps = {
    remoteFactory: () => ({
      list: () => [{ id: remoteId }],
      response: async (id, kind) => {
        requests.push([id, kind])
        return new Response(image)
      },
    }),
    makeEncoder: () => ({
      async run(job) {
        const unit = [1, ...Array(511).fill(0)]
        if (job.prompts) return Object.fromEntries(Object.keys(job.prompts).map((k) => [k, unit]))
        assert(job.images.every((bytes) => Buffer.from(bytes, 'base64').length === 224 * 224 * 3))
        return job.images.map(() => unit)
      },
      close() {},
    }),
  }
  return { root, file, put, load, deps, hash, remoteId, requests, post }
}

test('local indexing stays offline and subsequent passes reuse both types of vectors', async (t) => {
  const { root, file, load, deps, hash, remoteId, requests } = await fixture(t)
  assert.deepEqual(await index(root, {}, deps), { cached: 0, indexed: 1, offline: 1, unavailable: 0 })
  assert.deepEqual(requests, [])
  assert.deepEqual(Object.keys((await load()).items), [hash])
  assert.deepEqual(await index(root, { online: true }, deps), {
    cached: 1,
    indexed: 1,
    offline: 0,
    unavailable: 0,
  })
  assert.deepEqual(requests, [[remoteId, 'thumb']])
  assert.equal((await fs.stat(file('vision.json'))).mode & 0o777, 0o600)
  deps.makeEncoder = () => assert.fail('Cache hit should skip inference')
  assert.equal((await index(root, {}, deps)).cached, 2)
  assert.deepEqual((await fs.readdir(root)).sort(), [
    'library.json',
    'remote.json',
    'thumbnails',
    'vision.json',
  ])
})

test('offline preference overrides --online and a changed media reference invalidates old vectors', async (t) => {
  const { root, put, deps, post, requests, load, remoteId } = await fixture(t)
  await index(root, { online: true }, deps)
  await put('preferences.json', { offline: true })
  await put('remote.json', [{ ...post, thumb: 'changed' }])
  assert.equal((await index(root, { online: true }, deps)).offline, 1)
  assert.equal(requests.length, 1)
  assert(!(remoteId in (await load()).items))
})

test('changed prompts update independently and raw text stays out of the cache', async (t) => {
  const { root, put, deps, load } = await fixture(t)
  await index(root, {}, deps)
  await put('vision-prompts.json', { test: ['bright green garden'] })
  assert.equal((await index(root, {}, deps)).indexed, 0)
  const cached = await load()
  assert(isVector(cached.concepts.test))
  assert(!JSON.stringify(cached).includes('bright green garden'))
  assert.throws(() => validatePrompts({ test: [''] }))
  assert.throws(() => validatePrompts({ test: Array(17).fill('x') }))
  assert(!isVector([1]))
  assert(!isVector(Array(512).fill(NaN)))
})

test('encoder failure leaves the previous index intact', async (t) => {
  const { root, deps, file } = await fixture(t)
  await index(root, {}, deps)
  const before = await fs.readFile(file('vision.json'))
  deps.makeEncoder = () => ({ run: async () => [[1]], close() {} })
  await assert.rejects(index(root, { force: true }, deps), /Invalid image vectors/)
  assert.deepEqual(await fs.readFile(file('vision.json')), before)
})

test('missing remote images and symlink thumbnails stay out of the index', async (t) => {
  const { root, deps, file, load, hash } = await fixture(t)
  const thumb = file('thumbnails/' + hash + '.webp')
  await fs.rename(thumb, file('elsewhere'))
  await fs.symlink(file('elsewhere'), thumb)
  const remote = deps.remoteFactory()
  remote.response = async () => new Response(null, { status: 404 })
  const result = await index(root, { online: true }, { ...deps, remoteFactory: () => remote })
  assert.equal(result.unavailable, 2)
  assert.deepEqual((await load()).items, {})
})

test(
  'the installed CLIP model distinguishes colors and encodes text in the same space',
  {
    skip:
      !existsSync(path.join(parent, 'vision-env/bin/python')) ||
      !existsSync(path.join(parent, 'vision-model/vision_model_quantized.onnx')),
  },
  async () => {
    const worker = encoder()
    try {
      const images = await Promise.all(
        ['red', 'blue', 'red'].map(async (background) => {
          const png = await sharp({ create: { width: 32, height: 32, channels: 3, background } })
            .png()
            .toBuffer()
          return (await pixels(png)).toString('base64')
        }),
      )
      const [red, blue, repeated] = await worker.run({ images })
      const text = await worker.run({
        prompts: {
          red: ['a bright red square', 'the color red'],
          blue: ['a blue square', 'the color blue'],
        },
      })
      const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0)
      assert([red, blue, repeated, text.red, text.blue].every(isVector))
      assert(dot(red, repeated) > 0.999)
      assert(dot(red, repeated) > dot(red, blue))
      assert(dot(red, text.red) + dot(blue, text.blue) > dot(red, text.blue) + dot(blue, text.red))
    } finally {
      worker.close()
    }
  },
)
