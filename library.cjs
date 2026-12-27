'use strict'

const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const sharp = require('sharp')
const { fingerprint, prepare, similar } = require('./library-similarity.cjs')

const textFields = [
  'title',
  'artist',
  'username',
  'platform',
  'date',
  'characters',
  'fandom',
  'mood',
  'evidence',
  'rights',
  'source',
  'profile',
]
const formats = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif' }
const safeID = /^[a-zA-Z0-9_-]{1,100}$/
const maxBytes = 128 * 1024 * 1024
const sharpOptions = { failOn: 'warning', limitInputPixels: 100_000_000 }

function clean(value) {
  return typeof value === 'string' ? value.trim().slice(0, 8192) : ''
}

function metadata(input, fallback) {
  const fields = {}
  for (const key of textFields) fields[key] = clean(input[key])
  for (const key of ['source', 'profile']) {
    if (!fields[key]) continue
    const url = URL.parse(fields[key])
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Use a public HTTP or HTTPS link for ' + key + '.')
    }
  }
  fields.descriptive = input.descriptive === true || !fields.title
  fields.title ||= fallback
  const tags = Array.isArray(input.tags) ? input.tags : clean(input.tags).split(',')
  fields.tags = [...new Set(tags.slice(0, 100).map(clean).filter(Boolean))]
  return fields
}

function canonicalSource(source) {
  if (!source) return ''
  const url = new URL(source)
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid)/i.test(name)) url.searchParams.delete(name)
  }
  return url.host.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') + url.search + url.hash
}

function digestFile(file) {
  const hash = createHash('sha256')
  return new Promise((resolve, reject) => {
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
  })
}

async function atomicWrite(file, content) {
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await fsp.writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true })
    await fsp.rename(temp, file)
  } finally {
    await fsp.rm(temp, { force: true })
  }
}

function orientation(width, height) {
  return width > height ? 'Landscape' : width < height ? 'Portrait' : 'Square'
}

async function inspect(file) {
  const image = sharp(file, sharpOptions).autoOrient()
  const info = await image.metadata()
  const format = info.format === 'heif' && info.compression === 'av1' ? 'avif' : info.format
  if (!Object.hasOwn(formats, format)) throw new Error('Choose a JPEG, PNG, WebP, GIF or AVIF image.')
  const { width, height } = info.autoOrient
  const thumbnail = await image
    .resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 89 })
    .toBuffer()
  const signature = await fingerprint(sharp(thumbnail))
  return { width, height, format, thumbnail, signature }
}

function validateEntry(row) {
  const { id, hash, file, format } = row
  if (
    typeof id !== 'string' ||
    !safeID.test(id) ||
    typeof hash !== 'string' ||
    !/^[0-9a-f]{64}$/.test(hash) ||
    !Object.hasOwn(formats, format) ||
    file !== hash + '.' + formats[format]
  ) {
    throw new Error('The library contains an invalid image identifier or filename.')
  }
}

function readCatalog(file) {
  let content
  try {
    content = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
  const data = JSON.parse(content)
  if (data?.version !== 1 || !Array.isArray(data.items)) throw new Error('Unknown library format.')
  data.items.forEach(validateEntry)
  return data.items
}

function isFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  return !!stat?.isFile() && stat.size > 0
}

function createLibrary(rootPath) {
  const root = path.resolve(rootPath)
  const originals = path.join(root, 'originals')
  const thumbs = path.join(root, 'thumbnails')
  const catalog = path.join(root, 'library.json')
  for (const dir of [root, originals, thumbs]) {
    fs.mkdirSync(dir, { mode: 0o700, recursive: true })
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Choose a local directory for the library.')
  }

  const records = new Map(readCatalog(catalog).map((row) => [row.id, row]))
  const index = new Map()
  let pending = Promise.resolve()

  function serialize(fn) {
    const task = pending.then(fn)
    pending = task.catch(() => {})
    return task
  }

  const full = (row) => path.join(originals, row.file)
  const thumb = (row) => path.join(thumbs, row.hash + '.webp')

  function pathFor(id, type) {
    const row = records.get(id)
    if (!row || !['full', 'thumb'].includes(type)) return null
    const file = type === 'full' ? full(row) : thumb(row)
    return isFile(file) ? file : null
  }

  function describe(row) {
    const { signature, hash, ...fields } = row
    return {
      ...fields,
      tags: [...row.tags],
      path: full(row),
      available: isFile(full(row)),
      orientation: orientation(row.width, row.height),
    }
  }

  async function list() {
    return Array.from(records.values(), describe)
  }

  async function backup() {
    return structuredClone({ version: 1, items: Array.from(records.values()) })
  }

  async function commit(changes) {
    if (!changes.length) return
    const next = new Map(records)
    for (const row of changes) next.set(row.id, row)
    const content = JSON.stringify({ version: 1, items: Array.from(next.values()) })
    await atomicWrite(catalog, content)
    for (const row of changes) records.set(row.id, row)
  }

  function probes(row) {
    if (!index.has(row.hash)) index.set(row.hash, prepare(row.signature))
    return index.get(row.hash)
  }

  function findSimilar(row, rows) {
    const source = canonicalSource(row.source)
    const probe = probes(row)
    for (const candidate of rows) {
      const sharedSource = !!source && source === canonicalSource(candidate.source)
      if (similar(probe, probes(candidate), sharedSource)) return candidate
    }
  }

  async function stage(input, rows, result) {
    const data = typeof input === 'string' ? { file: input } : input
    if (!data?.file || !path.isAbsolute(data.file)) throw new Error('Choose a local image.')
    const attributes = metadata(data, path.parse(data.file).name)
    const stat = await fsp.stat(data.file)
    if (!stat.isFile() || !stat.size || stat.size > maxBytes) {
      throw new Error('Choose a nonempty image file up to 128 MiB.')
    }

    // Decode and hash the same private copy even if the source changes during import.
    const temp = path.join(originals, randomUUID() + '.tmp')
    try {
      await fsp.copyFile(data.file, temp, fs.constants.COPYFILE_EXCL)
      await fsp.chmod(temp, 0o600)
      const hash = await digestFile(temp)
      const existing = rows.find((row) => row.hash === hash)
      if (existing) {
        if (!isFile(full(existing)) || (await digestFile(full(existing))) !== hash) {
          await fsp.rename(temp, full(existing))
        }
        if (!isFile(thumb(existing)))
          await atomicWrite(thumb(existing), (await inspect(full(existing))).thumbnail)
        result.duplicates++
        return
      }
      const id = data.id ?? hash
      if (typeof id !== 'string' || !safeID.test(id) || rows.some((row) => row.id === id)) {
        throw new Error('The artwork ID is invalid or already assigned.')
      }
      const { width, height, format, thumbnail, signature } = await inspect(temp)
      const row = {
        ...attributes,
        id,
        hash,
        format,
        file: hash + '.' + formats[format],
        width,
        height,
        signature,
        added: new Date().toISOString(),
        curated: data.curated === true,
      }
      const match = findSimilar(row, rows)
      if (match) {
        index.delete(hash)
        result.near.push(path.basename(data.file) + ' resembles ' + match.title)
        return
      }
      await atomicWrite(thumb(row), thumbnail)
      await fsp.rename(temp, full(row))
      return row
    } finally {
      await fsp.rm(temp, { force: true })
    }
  }

  function importFiles(files, onProgress, signal) {
    return serialize(async () => {
      const result = { added: 0, duplicates: 0, errors: [], near: [] }
      const rows = Array.from(records.values())
      let changes = []
      for (const [i, input] of files.entries()) {
        if (signal?.aborted) break
        try {
          const row = await stage(input, rows, result)
          if (row) {
            rows.push(row)
            changes.push(row)
            result.added++
          }
        } catch (e) {
          const file = typeof input === 'string' ? input : input?.file
          const label = typeof file === 'string' ? path.basename(file) : 'Image ' + (i + 1)
          result.errors.push(label + ': ' + e.message)
        }
        if (changes.length === 16) {
          await commit(changes)
          changes = []
        }
        onProgress?.(i + 1, files.length)
      }
      await commit(changes)
      return result
    })
  }

  function update(id, patch) {
    return serialize(async () => {
      const row = records.get(id)
      if (!row) throw new Error('This artwork is no longer in the library.')
      const updated = { ...row, ...metadata({ ...row, ...patch }, row.title) }
      await commit([updated])
      return describe(updated)
    })
  }

  function restore(data) {
    return serialize(async () => {
      if (data?.version !== 1 || !Array.isArray(data.items)) throw new Error('Unknown library backup.')
      const changes = []
      const known = new Map(Array.from(records.values(), (row) => [row.hash, row]))
      const ids = new Set(),
        hashes = new Set()
      const missing = []
      for (const row of data.items) {
        validateEntry(row)
        if (ids.has(row.id) || hashes.has(row.hash)) throw new Error('Duplicate entry in backup.')
        ids.add(row.id)
        hashes.add(row.hash)
        const existing = known.get(row.hash)
        const fields = metadata(row, existing?.title || row.id)
        if (existing) {
          changes.push({ ...existing, ...fields })
          continue
        }
        if (records.has(row.id)) throw new Error('Conflicting artwork ID in backup.')
        if (!isFile(full(row))) {
          missing.push(row.id)
          continue
        }

        // A metadata backup cannot authorize a new file path or mark personal art as curated.
        if ((await digestFile(full(row))) !== row.hash)
          throw new Error('The original changed since backup.')
        const { width, height, format, thumbnail, signature } = await inspect(full(row))
        if (row.format !== format) throw new Error('The original has a different image format.')
        await atomicWrite(thumb(row), thumbnail)
        changes.push({
          ...fields,
          width,
          height,
          format,
          signature,
          id: row.id,
          file: row.file,
          hash: row.hash,
          added: new Date(row.added).toISOString(),
          curated: false,
        })
      }
      await commit(changes)
      return { restored: changes.length, missing }
    })
  }

  async function report() {
    const rows = Array.from(records.values())
    const artists = new Set(),
      links = new Set(),
      hashes = new Set()
    const inspected = []
    const problems = [],
      near = []
    let missing = 0,
      loaded = 0,
      corrupted = 0,
      missingAttribution = 0,
      unverified = 0,
      curated = 0
    let exactDuplicates = 0,
      lowResolution = 0,
      linkedItems = 0
    for (const row of rows) {
      if (row.artist) artists.add(row.artist.normalize('NFC').toLowerCase())
      if (row.source) {
        links.add(canonicalSource(row.source))
        linkedItems++
      }
      if (row.curated) curated++
      if (!row.curated || !row.evidence) unverified++
      if (!row.artist || !row.source) missingAttribution++
      if (Math.max(row.width, row.height) < 1500) lowResolution++
      if (!isFile(full(row))) {
        missing++
        problems.push({ id: row.id, reason: 'Missing original' })
        continue
      }
      try {
        const hash = await digestFile(full(row))
        if (hashes.has(hash)) exactDuplicates++
        if (hash !== row.hash) throw new Error('Original differs from the imported copy')
        const image = await sharp(full(row), sharpOptions)
          .autoOrient()
          .resize(128, 128, { fit: 'inside' })
          .png()
          .toBuffer()
        if (!image.length) throw new Error('Original could not be decoded')
        hashes.add(hash)
        loaded++
        const match = findSimilar(row, inspected)
        if (match) near.push([row.id, match.id])
        inspected.push(row)
      } catch (e) {
        corrupted++
        problems.push({ id: row.id, reason: e.message })
      }
    }
    return {
      total: rows.length,
      unique: hashes.size,
      artists: artists.size,
      sourceLinks: links.size,
      linkedItems,
      loaded,
      local: rows.length - missing,
      remoteOnly: 0,
      exactDuplicates,
      unresolvedNearDuplicates: near.length,
      corrupted,
      missing,
      missingAttribution,
      curated,
      unverified,
      lowResolution,
      problems,
      near,
      sourceCheck: 'Distinct HTTP and HTTPS links. Availability and authorship require separate review.',
      authenticityCheck: 'Unverified counts personal imports and entries without review notes.',
    }
  }

  return { importFiles, list, pathFor, update, backup, restore, report }
}

module.exports = { createLibrary }
