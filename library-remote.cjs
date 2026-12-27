'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { fingerprint, prepare, similar } = require('./library-similarity.cjs')

const endpoint = 'https://api.bsky.app/xrpc/app.bsky.feed.getPosts'
const uriPattern = /^at:\/\/(did:(?:plc|web):[a-zA-Z0-9.-]+)\/app\.bsky\.feed\.post\/([a-zA-Z0-9_-]+)$/
const mediaPattern =
  /^https:\/\/cdn\.bsky\.app\/img\/feed_(thumbnail|fullsize)\/plain\/(did:(?:plc|web):[a-zA-Z0-9.-]+)\/([a-zA-Z0-9]+)(?:@(?:jpeg|webp|png))?$/
const digest = (value) => createHash('sha256').update(value).digest('hex')
const text = (value) => (typeof value === 'string' ? value.trim() : '')
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }

function media(image, did) {
  const a = mediaPattern.exec(image?.thumb),
    b = mediaPattern.exec(image?.fullsize)
  if (a?.[1] !== 'thumbnail' || b?.[1] !== 'fullsize' || a[2] !== did || b[2] !== did || a[3] !== b[3]) {
    return null
  }
  return { thumb: image.thumb, full: image.fullsize, cid: b[3] }
}

function record(data, added) {
  const match = uriPattern.exec(data.uri)
  const imageIndex = data.imageIndex ?? 0
  const image = match && media(data, match[1])
  const { width, height } = data
  if (
    !image ||
    !Number.isInteger(imageIndex) ||
    imageIndex < 0 ||
    imageIndex > 3 ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error('Invalid public post or image metadata.')
  }
  const [, did, rkey] = match
  const id = 'remote-' + digest(data.uri + '/' + imageIndex)
  const tags = Array.isArray(data.tags) ? data.tags.map(text).filter(Boolean) : []
  const profile = /^https:\/\/bsky\.app\/profile\/[a-zA-Z0-9.:-]+$/.test(data.profile)
    ? data.profile
    : 'https://bsky.app/profile/' + did
  const source = profile + '/post/' + rkey
  const item = {
    id,
    remote: true,
    curated: true,
    available: true,
    added: text(data.added) || added,
    title: text(data.title),
    descriptive: data.descriptive === true,
    artist: text(data.artist),
    username: text(data.username),
    source,
    profile,
    date: text(data.date),
    tags,
    platform: 'Bluesky',
    characters: text(data.characters),
    fandom: text(data.fandom),
    mood: text(data.mood),
    evidence: text(data.evidence),
    rights: text(data.rights),
    width,
    height,
    format: text(data.format).toLowerCase() || 'webp',
    orientation: width === height ? 'Square' : width > height ? 'Landscape' : 'Portrait',
  }
  return { uri: data.uri, did, rkey, cid: image.cid, imageIndex, item, image: null }
}

async function receive(url, max, accept, signal) {
  const response = await fetch(url, {
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    headers: { Accept: accept },
  })
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (
    !response.ok ||
    !accept.split(', ').includes(type) ||
    Number(response.headers.get('content-length')) > max
  ) {
    await response.body?.cancel()
    throw new Error('Unexpected response from Bluesky (' + response.status + ').')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > max) throw new Error('The response is too large.')
    chunks.push(chunk)
  }
  return { bytes: Buffer.concat(chunks, size), type }
}

async function fetchPosts(uris) {
  const url = new URL(endpoint)
  for (const uri of uris) url.searchParams.append('uris', uri)
  const { bytes } = await receive(url, 4 * 1024 * 1024, 'application/json')
  const { posts } = JSON.parse(bytes.toString())
  return new Map(posts.map((post) => [post.uri, post]))
}

function original(row, post) {
  if (
    post?.author?.did !== row.did ||
    post.labels?.length ||
    post.author.labels?.length ||
    post.record?.labels?.values?.length
  )
    return null
  const image = media(post.embed?.images?.[row.imageIndex], row.did)
  if (image?.cid !== row.cid) return null
  const handle = post.author.handle
  if (handle && handle !== 'handle.invalid' && /^[a-zA-Z0-9.-]+$/.test(handle)) {
    row.item.profile = 'https://bsky.app/profile/' + handle
    row.item.source = row.item.profile + '/post/' + row.rkey
  }
  return image
}

function isImage(bytes, type) {
  switch (type) {
    case 'image/webp':
      return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    case 'image/png':
      return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    case 'image/jpeg':
      return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    default:
      return false
  }
}

async function pool(rows, count, task) {
  const iterator = rows.values()
  await Promise.all(
    Array.from({ length: count }, async () => {
      for (const row of iterator) await task(row)
    }),
  )
}

function createRemote(rootPath) {
  const file = path.join(rootPath, 'remote.json')
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  const raw = stat ? JSON.parse(fs.readFileSync(file, 'utf8')) : []
  const rows = new Map()
  for (const data of raw) {
    const row = record(data, stat.mtime.toISOString())
    rows.set(row.item.id, row)
  }
  const entries = Array.from(rows.values())
  let pending,
    nextCheck = 0

  function list() {
    return entries.map(({ item }) => ({ ...item, tags: [...item.tags] }))
  }

  async function check() {
    const groups = []
    const uris = Array.from(new Set(entries.map((row) => row.uri)))
    for (let i = 0; i < uris.length; i += 25) groups.push(uris.slice(i, i + 25))
    const posts = new Map()
    let failed = false
    await pool(groups, 2, async (group) => {
      try {
        for (const [key, post] of await fetchPosts(group)) posts.set(key, post)
      } catch {
        failed = true
      }
    })
    for (const row of entries) {
      row.image = original(row, posts.get(row.uri))
      row.item.available = !!row.image
    }
    nextCheck = Date.now() + (failed ? 30_000 : 300_000)
    return list()
  }

  function refresh() {
    pending ||= check().finally(() => {
      pending = null
    })
    return pending
  }

  async function load(row, kind, signal) {
    if (pending || Date.now() >= nextCheck) await refresh()
    if (!row.image) throw new Error('The original post is unavailable or changed.')
    const result = await receive(
      row.image[kind],
      12 * 1024 * 1024,
      'image/webp, image/jpeg, image/png',
      signal,
    )
    if (!isImage(result.bytes, result.type)) throw new Error('Invalid image response.')
    return result
  }

  async function response(id, kind, signal) {
    const row = rows.get(id)
    if (!row || !['thumb', 'full'].includes(kind)) return new Response(null, { status: 404, headers })
    try {
      const { bytes, type } = await load(row, kind, signal)
      row.item.available = true
      return new Response(bytes, { headers: { ...headers, 'Content-Type': type } })
    } catch {
      if (!signal?.aborted) row.item.available = false
      return new Response(null, { status: row.image ? 503 : 404, headers })
    }
  }

  async function report(localRows = []) {
    await refresh()
    const local = localRows.map((row) => ({ id: row.id, hash: row.hash, probes: prepare(row.signature) }))
    const crossExact = [],
      crossNear = [],
      changed = []
    const reviewHashes = new Map(
      raw.map((row) => [digest(row.uri + '/' + (row.imageIndex ?? 0)), row.sha256]),
    )
    const hashes = new Set(),
      artists = new Set(),
      sources = new Set()
    const validated = [],
      problems = [],
      near = [],
      dimensions = []
    let corrupted = 0,
      missing = 0,
      loaded = 0,
      exactDuplicates = 0
    await pool(entries, 3, async (row) => {
      const { item } = row
      artists.add(row.did)
      if (row.image) sources.add(row.uri)
      let image
      try {
        image = await load(row, 'full')
      } catch (e) {
        missing++
        problems.push({ id: item.id, reason: e.message })
        return
      }
      try {
        // Full images are decoded in memory and kept out of the offline library.
        const sharp = require('sharp')
        const full = sharp(image.bytes, { limitInputPixels: 100_000_000, failOn: 'warning' }).autoOrient()
        const { width, height } = (await full.metadata()).autoOrient
        const probes = prepare(await fingerprint(full))
        if (item.width !== width || item.height !== height) dimensions.push({ id: item.id, width, height })
        const hash = digest(image.bytes)
        const reviewed = reviewHashes.get(item.id.slice('remote-'.length))
        if (reviewed && reviewed !== hash) changed.push(item.id)
        for (const copy of local) {
          if (copy.hash === hash) crossExact.push([item.id, copy.id])
          else if (similar(copy.probes, probes, false)) crossNear.push([item.id, copy.id])
        }
        loaded++
        if (hashes.has(hash)) exactDuplicates++
        else {
          const match = validated.find((prev) => similar(probes, prev.probes, row.uri === prev.uri))
          if (match) near.push([item.id, match.id])
          validated.push({ id: item.id, uri: row.uri, probes })
          hashes.add(hash)
        }
      } catch (e) {
        corrupted++
        problems.push({ id: item.id, reason: e.message })
      }
    })
    return {
      total: entries.length,
      unique: hashes.size,
      artists: artists.size,
      sourceLinks: sources.size,
      linkedItems: entries.filter((row) => row.image).length,
      local: 0,
      remoteOnly: entries.length,
      loaded,
      missing,
      corrupted,
      exactDuplicates,
      unresolvedNearDuplicates: near.length,
      near,
      problems,
      missingAttribution: entries.filter(({ item }) => !item.artist || !item.source).length,
      unverified: entries.filter(({ item }) => !item.evidence).length,
      curated: entries.length,
      lowResolution: entries.filter(({ item }) => Math.max(item.width, item.height) < 1500).length,
      dimensionDifferences: dimensions,
      repeatedRecords: raw.length - entries.length,
      localRecordsCompared: local.length,
      crossExact,
      crossNear,
      changed,
      checkedAt: new Date().toISOString(),
      sourceCheck: 'Live public posts matched to the reviewed author and media IDs.',
    }
  }

  return { list, refresh, response, report }
}

module.exports = { createRemote }
