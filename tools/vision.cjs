'use strict'

const { createHash, randomUUID } = require('node:crypto')
const { spawn } = require('node:child_process')
const { promises: fs, constants } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { parseArgs } = require('node:util')
const sharp = require('sharp')
const { createRemote } = require('../library-remote.cjs')

const model = 'CLIP ViT-B/32 · int8'
const hash = (value) => createHash('sha256').update(value).digest('hex')
const data = path.resolve(__dirname, '../qa-data')
const hex = /^[0-9a-f]{64}$/

async function read(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    if (error instanceof SyntaxError) throw new Error('Invalid JSON in ' + path.basename(file))
    throw error
  }
}

async function publish(file, document) {
  const stage = file + '.' + randomUUID() + '.tmp'
  const handle = await fs.open(stage, 'wx', 0o600)
  try {
    await handle.writeFile(JSON.stringify(document))
    await handle.sync()
    await handle.close()
    await fs.rename(stage, file)
  } finally {
    await handle.close()
    await fs.rm(stage, { force: true })
  }
}

function isVector(value) {
  return (
    Array.isArray(value) &&
    value.length === 512 &&
    value.every(Number.isFinite) &&
    Math.abs(Math.hypot(...value) - 1) < 0.001
  )
}

function validatePrompts(prompts) {
  const groups = Object.entries(prompts)
  if (
    groups.length > 64 ||
    groups.some(
      ([key, phrases]) =>
        !/^[a-zA-Z][a-zA-Z_0-9-]{0,63}$/.test(key) ||
        !Array.isArray(phrases) ||
        !phrases.length ||
        phrases.length > 16 ||
        phrases.some((p) => typeof p !== 'string' || !p.trim() || p.length > 512),
    )
  ) {
    throw new Error('Expected up to 64 named lists of 1–16 short prompts.')
  }
}

function encoder() {
  const runner = spawn(
    process.env.VISION_PYTHON || path.join(data, 'vision-env/bin/python'),
    [
      '-I',
      '-B',
      path.join(__dirname, 'vision.py'),
      process.env.VISION_MODEL_DIR || path.join(data, 'vision-model'),
    ],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {
        ...process.env,
        HF_HUB_OFFLINE: '1',
        HF_HUB_DISABLE_TELEMETRY: '1',
        TOKENIZERS_PARALLELISM: 'false',
        OPENBLAS_NUM_THREADS: '1',
      },
    },
  )
  let failure
  runner.on('error', (e) => {
    failure = e
  })
  runner.stdin.on('error', (e) => {
    failure = e
  })
  const output = createInterface({ input: runner.stdout })[Symbol.asyncIterator]()
  return {
    async run(batch) {
      if (failure) throw failure
      runner.stdin.write(JSON.stringify(batch) + '\n')
      const reply = await output.next()
      if (reply.done) throw failure ?? new Error('Encoder stopped. Run bash tools/vision-setup.sh.')
      return JSON.parse(reply.value)
    },
    close() {
      runner.stdin.end()
    },
  }
}

async function pixels(bytes) {
  return sharp(bytes, { limitInputPixels: 16_000_000 })
    .rotate()
    .flatten({ background: 'white' })
    .resize(224, 224, { fit: 'cover', kernel: sharp.kernel.cubic })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer()
}

async function thumbnail(directory, fingerprint) {
  const handle = await fs.open(
    path.join(directory, fingerprint + '.webp'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 12 * 1024 * 1024) throw new Error('Invalid thumbnail.')
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

async function entries(root, remoteFactory) {
  const { items } = await read(path.join(root, 'library.json'), { items: [] })
  const thumbnails = path.join(root, 'thumbnails')
  const list = []
  if (items.length && !(await fs.lstat(thumbnails)).isDirectory()) {
    throw new Error('Expected a thumbnail directory.')
  }
  for (const { id, hash: fingerprint } of items) {
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
      id.startsWith('remote-') ||
      typeof fingerprint !== 'string' ||
      !hex.test(fingerprint)
    )
      continue
    list.push({ id, fingerprint, load: () => thumbnail(thumbnails, fingerprint) })
  }

  // createRemote validates the post, labels, author and media ID before each thumbnail request.
  const remote = remoteFactory(root)
  const refs = await read(path.join(root, 'remote.json'), [])
  const sources = new Map(
    refs.map((row) => [
      'remote-' + hash(row.uri + '/' + (row.imageIndex ?? 0)),
      hash(JSON.stringify([row.thumb, row.fullsize])),
    ]),
  )
  for (const { id } of remote.list()) {
    const fingerprint = sources.get(id)
    if (!fingerprint) throw new Error('The catalog changed during indexing. Please run again.')
    list.push({
      id,
      fingerprint,
      remote: true,
      async load() {
        const response = await remote.response(id, 'thumb')
        if (!response.ok) throw new Error('Unavailable image')
        return Buffer.from(await response.arrayBuffer())
      },
    })
  }
  return list
}

async function index(root, options = {}, { makeEncoder = encoder, remoteFactory = createRemote } = {}) {
  const target = path.join(root, 'vision.json')
  const previous = await read(target, {})
  const old = previous?.version === 1 && previous.model === model ? previous : {}
  const prompts = await read(
    options.prompts || path.join(root, 'vision-prompts.json'),
    options.prompts ? null : {},
  )
  if (!prompts) throw new Error('Prompt file does not exist.')
  validatePrompts(prompts)
  const promptHash = hash(JSON.stringify(prompts))
  const online = options.online && !(await read(path.join(root, 'preferences.json'), {})).offline
  const items = Object.create(null)
  const queue = []
  const stats = { cached: 0, indexed: 0, unavailable: 0, offline: 0 }
  for (const row of await entries(root, remoteFactory)) {
    const cached = old.items?.[row.id]
    const blocked = row.remote && !online
    if (
      (!options.force || blocked) &&
      cached?.fingerprint === row.fingerprint &&
      isVector(cached.vector)
    ) {
      items[row.id] = cached
      stats.cached++
    } else if (blocked) stats.offline++
    else queue.push(row)
  }
  let worker
  const run = (job) => (worker ??= makeEncoder()).run(job)
  try {
    let concepts = {}
    if (Object.keys(prompts).length) {
      concepts =
        old.promptHash === promptHash && Object.keys(prompts).every((k) => isVector(old.concepts?.[k]))
          ? old.concepts
          : await run({ prompts })
      if (!Object.keys(prompts).every((k) => isVector(concepts?.[k])))
        throw new Error('Invalid concept vectors.')
    }
    for (let offset = 0; offset < queue.length; offset += 6) {
      let batch = queue.slice(offset, offset + 6)
      if (
        batch.some((row) => row.remote) &&
        (await read(path.join(root, 'preferences.json'), {})).offline
      ) {
        stats.offline += batch.filter((row) => row.remote).length
        batch = batch.filter((row) => !row.remote)
      }
      const loaded = await Promise.allSettled(
        batch.map(async (row) => ({
          row,
          bytes: (await pixels(await row.load())).toString('base64'),
        })),
      )
      const ok = loaded.filter((r) => r.status === 'fulfilled').map((r) => r.value)
      stats.unavailable += batch.length - ok.length
      if (!ok.length) continue
      const embeddings = await run({ images: ok.map((r) => r.bytes) })
      if (embeddings.length !== ok.length || !embeddings.every(isVector))
        throw new Error('Invalid image vectors.')
      for (const [i, { row }] of ok.entries()) {
        items[row.id] = { fingerprint: row.fingerprint, vector: embeddings[i] }
        stats.indexed++
      }
      if (offset % 60 === 0) console.error('Indexed', stats.indexed, 'of', queue.length)
    }
    const document = { version: 1, model, promptHash, concepts, items }
    if (JSON.stringify(document) !== JSON.stringify(previous)) await publish(target, document)
    return stats
  } finally {
    worker?.close()
  }
}

module.exports = { index, isVector, pixels, encoder, validatePrompts }
if (require.main === module) {
  const { values } = parseArgs({
    options: {
      online: { type: 'boolean' },
      force: { type: 'boolean' },
      prompts: { type: 'string' },
    },
  })
  const root = path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), 'yaoigram')
  index(root, values)
    .then((stats) => {
      console.log(JSON.stringify(stats))
      if (stats.unavailable) process.exitCode = 2
    })
    .catch((error) => {
      console.error(
        error.code === 'ENOENT'
          ? 'Missing file. Check the gallery and run bash tools/vision-setup.sh.'
          : error.message,
      )
      process.exitCode = 1
    })
}
