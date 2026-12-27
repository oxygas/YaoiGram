'use strict'
const initial = () => ({
  page: 'home',
  query: '',
  sort: 'auto',
  filter: {},
  layout: 'masonry',
  size: 254,
  theme: 'Classic Aero',
  downloadDir: '',
  askDownload: false,
  personalize: true,
  explore: 25,
  weights: null,
  hints: {},
  favorites: [],
  engagement: {},
  mutedArtists: [],
  mutedCharacters: [],
  notInterested: [],
  trackViews: true,
  captions: true,
  motion: true,
  glass: 82,
  sound: false,
  private: false,
  interval: 6,
  votes: {},
  saved: [],
  hidden: [],
  recent: [],
  collections: [],
  seed: 1,
  selected: '',
  scroll: 0,
  collapsed: false,
  strip: false,
  shuffle: false,
  offline: false,
})
const toggle = (items, id) => (items.includes(id) ? items.filter((v) => v !== id) : [id, ...items])
function change(s, id, action) {
  if (action === 'like' || action === 'dislike') {
    const value = action === 'like' ? 1 : -1
    if (s.votes[id] === value) delete s.votes[id]
    else s.votes[id] = value
  } else if (action === 'save') s.saved = toggle(s.saved, id)
  else if (action === 'hide') s.hidden = toggle(s.hidden, id)
  else if (action === 'favorite') s.favorites = toggle(s.favorites, id)
}
const norm = (v) =>
  String(v ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .trim()
function mix(id, seed) {
  let h = 2166136261
  for (const c of id + '#' + seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function characterNames(item) {
  const names = String(item.characters ?? '')
    .split(/[,&，＆]/)
    .map((v) => v.trim())
    .filter(Boolean)
  return [...new Set(names)]
}

// An audience rating such as 18+ supplies no evidence about character ages.
const matureLabel =
  /\b(?:nsfw|r ?18g?|mature|explicit|sexual(?:i[sz]ed)?|erotica|porn(?:ography)?|nudity|nude|rated [mr])\b|\b18\+|成人向|성인용/i
const uncertainAge =
  /\b(?:underage|minor[s]?|teen(?:ager)?s?|children|child|preteen|schoolboy|age ambiguous|ambiguous age|age unknown|unknown age|under 18|1[0-7] years? old)\b|未成年|미성년/i

function adultAge(value) {
  const age = norm(value)
  return age === 'adult' || age === 'adults' || (/^\d{2,3}$/.test(age) && Number(age) >= 18)
}

function safeRecommendation(item) {
  if (item.path && !item.curated && !['Nonsexual', 'Mature · adults only'].includes(item.contentReview))
    return false
  if (item.blocked || item.disallowed || item.eligible === false) return false
  const labels = [item.rating, item.contentRating, item.mood, item.tags, item.title]
    .join(' ')
    .normalize('NFKC')
    .replace(/[_-]+/g, ' ')
    .replace(/\bnon (?:explicit|sexual)\b/gi, '')
  const mature =
    item.contentReview === 'Mature · adults only' ||
    item.mature ||
    item.explicit ||
    item.nsfw ||
    item.sexualized ||
    matureLabel.test(labels) ||
    /^[mr]$/i.test(item.rating) ||
    /^[mr]$/i.test(item.contentRating)
  if (!mature) return true
  if (
    item.minor ||
    item.ageAmbiguous ||
    item.adult === false ||
    item.clearlyAdult === false ||
    uncertainAge.test(labels)
  )
    return false
  const ages = [item.age, item.ageGroup, item.ages].filter((v) => v != null).flat()
  if (ages.length) return ages.every(adultAge)
  return (
    item.contentReview === 'Mature · adults only' ||
    item.adult === true ||
    item.clearlyAdult === true ||
    (Array.isArray(item.tags) &&
      item.tags.some((tag) => /^(?:all characters (?:are )?adults|adult characters)$/i.test(tag)))
  )
}

const recommendationLanes = new Map()
function recommendationLane(id) {
  return recommendationLanes.get(id) || ''
}

function hamming32(n) {
  n -= (n >>> 1) & 0x55555555
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333)
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

function differenceHash(value) {
  if (!/^[0-9a-f]{16}$/i.test(value)) return null
  return [parseInt(value.slice(0, 8), 16), parseInt(value.slice(8), 16)]
}

function closeHash(a, b) {
  return a && b && hamming32(a[0] ^ b[0]) + hamming32(a[1] ^ b[1]) <= 5
}

// Similarity does not depend on votes. Reuse it across refreshes and filters,
// checking the fingerprint fields in case an import updates the catalog in place.
const fingerprintCache = new WeakMap()
function visualGroups(items) {
  const rows = items.filter((x) => x.dhash)
  const cache = fingerprintCache.get(items)
  if (
    cache &&
    cache.keys.length === rows.length &&
    rows.every((x, i) => {
      const key = cache.keys[i]
      return key.id === x.id && key.dhash === x.dhash && key.flip === x.flip
    })
  )
    return cache.groups

  const groups = new Map(),
    distinct = []
  const keys = rows.map(({ id, dhash, flip }) => ({ id, dhash, flip }))
  for (const row of keys) {
    const hash = differenceHash(row.dhash),
      flip = differenceHash(row.flip)
    if (!hash) continue
    const match = distinct.find(
      (other) => closeHash(hash, other.hash) || closeHash(flip, other.hash) || closeHash(hash, other.flip),
    )
    if (match) {
      groups.set(row.id, match.id)
      groups.set(match.id, match.id)
    } else distinct.push({ id: row.id, hash, flip })
  }
  fingerprintCache.set(items, { keys, groups })
  return groups
}

function reduceCopies(candidates, groups) {
  const ids = new Set(),
    files = new Set(),
    sources = new Set(),
    shown = new Set()
  return candidates.filter((entry) => {
    const row = entry.item
    const sha = row.sha256 || row.hash || (/^[0-9a-f]{64}$/i.test(row.id) && row.id)
    const source = row.uri && row.uri + '/' + (row.imageIndex ?? 0)
    if (ids.has(row.id) || (sha && files.has(sha)) || (source && sources.has(source))) return false
    ids.add(row.id)
    if (sha) files.add(sha)
    if (source) sources.add(source)
    const group = groups.get(row.id)
    // Perceptual collisions are possible, so delay the second drawing without discarding it.
    if (group && shown.has(group)) {
      entry.personal -= 6
      entry.experimental -= 6
      entry.similar = null
    }
    if (group) shown.add(group)
    return true
  })
}

function compose(rows, s, predictions, previous, groups) {
  const last = new Set(previous)
  const recent = new Set(s.private || s.trackViews === false ? [] : s.recent)
  const saved = new Set([...s.saved, ...(s.favorites || [])])
  const explore = (s.explore ?? 25) / 100
  const hints = s.hints || {}
  const opening = s.seed === 1 && !last.size && !Object.keys(s.votes).length && !Object.keys(hints).length
  let local = 0,
    online = 0
  let pool = rows.map((item) => {
    const id = item.id
    const model = s.personalize ? predictions[id] : null
    const learned = Math.tanh((model?.score || 0) / 2)
    const fit = 1.35 * learned + 0.85 * (model?.taste || 0)
    const similarity = model?.similarity || 0
    const novelty = model?.novelty ?? 0
    const jitter = mix(id, s.seed)
    // Before the first model result retain four reviewed online pictures per local work.
    const position = item.remote ? online++ * 1.25 : local++ * 5 + 4
    const offset = opening ? -position / (100 * rows.length) : jitter * (0.1 + 0.48 * explore)
    const voted = s.votes[id],
      hint = hints[id]
    const seen = voted === 1 || hint === 1 || saved.has(id)
    const penalty =
      voted === -1 ? 16 : hint === -1 ? 12 : last.has(id) ? 5 : seen ? 3 : recent.has(id) ? 0.42 : 0
    return {
      item,
      artist: norm(item.artist || item.username),
      cast: characterNames(item).map(norm),
      fandom: norm(item.fandom),
      personal: fit + offset + novelty * explore * 0.3 - penalty,
      similar:
        similarity > 0 && penalty < 3 ? similarity * 1.8 + fit * 0.45 + offset * 0.35 - penalty : null,
      experimental: fit * 0.5 + novelty * (0.4 + explore) + jitter * (0.24 + explore) - penalty,
      used: false,
    }
  })
  pool.sort((a, b) => b.personal - a.personal)
  if (groups) pool = reduceCopies(pool, groups)
  const queues = {
    personal: pool.sort((a, b) => b.personal - a.personal),
    similar: pool.filter((c) => c.similar !== null).sort((a, b) => b.similar - a.similar),
    experimental: [...pool].sort((a, b) => b.experimental - a.experimental),
  }
  const cursors = { personal: 0, similar: 0, experimental: 0 }
  const artists = new Map(),
    characters = new Map(),
    fandoms = new Map()
  const output = []
  function choose(lane) {
    const list = queues[lane]
    while (list[cursors[lane]]?.used) cursors[lane]++
    let best,
      highest = -Infinity
    for (let i = cursors[lane]; i < list.length; i++) {
      const c = list[i]
      if (c.used) continue
      if (c[lane] <= highest) break
      const at = output.length
      const artist = artists.get(c.artist) ?? -7
      const fandom = fandoms.get(c.fandom) ?? -4
      let cast = -5
      for (const name of c.cast) cast = Math.max(cast, characters.get(name) ?? -5)
      const score =
        c[lane] -
        Math.max(0, artist + 7 - at) * 0.11 -
        Math.max(0, cast + 5 - at) * 0.13 -
        Math.max(0, fandom + 4 - at) * 0.1
      if (score > highest) {
        highest = score
        best = c
      }
    }
    return best
  }
  let matchesLeft = queues.similar.length
  let slotsLeft = 0
  while (output.length < pool.length) {
    const slot = output.length % 10
    if (slot === 0) slotsLeft = 2
    const due = slotsLeft > 0 && matchesLeft > 0 && (slot === 2 || slot === 7)
    let lane = due ? 'similar' : slot === 5 ? 'experimental' : 'personal'
    let choice = choose(lane)
    // Move a visual slot earlier if the personal queue would consume a scarce match.
    if (lane === 'personal' && choice.similar !== null && matchesLeft <= slotsLeft) {
      lane = 'similar'
      choice = choose(lane)
    }
    if (lane === 'similar') slotsLeft--
    if (choice.similar !== null) matchesLeft--
    if (choice.artist) artists.set(choice.artist, output.length)
    if (choice.fandom) fandoms.set(choice.fandom, output.length)
    for (const name of choice.cast) characters.set(name, output.length)
    choice.used = true
    recommendationLanes.set(choice.item.id, lane)
    output.push(choice.item)
  }
  return output
}

function feed(items, s, predictions = {}, previous = [], profile) {
  recommendationLanes.clear()
  const p = s.page
  const member = s.collections.find((a) => a.id === p)
  const order =
    p === 'saved' ? s.saved : p === 'favorites' ? s.favorites : p === 'recent' ? s.recent : member?.ids
  const sort = s.sort === 'auto' ? (p === 'home' ? 'personal' : order ? 'order' : 'added') : s.sort
  const discoveryPage = p === 'home' || (sort === 'personal' && (p === 'all' || p === 'verified'))
  const search = s.query.trim() && (typeof module === 'undefined' ? discovery : require('./discovery.js'))
  const { matchAxis, ...metadata } = s.filter
  const axis = s.personalize && matchAxis ? Number(matchAxis) : null
  const filters = Object.entries(metadata).filter(([, v]) => v)
  const hidden = new Set(s.hidden),
    skipped = new Set(s.notInterested)
  const artists = new Set((s.mutedArtists || []).map(norm)),
    characters = new Set((s.mutedCharacters || []).map(norm))
  const rows = items.filter((x) => {
    if (hidden.has(x.id) !== (p === 'hidden') || (s.offline && x.remote)) return false
    if (order && !order.includes(x.id)) return false
    if ((p === 'liked' && s.votes[x.id] !== 1) || (p === 'disliked' && s.votes[x.id] !== -1)) return false
    if ((p === 'mine' && x.curated) || (p === 'verified' && !x.curated)) return false
    if (discoveryPage) {
      if (skipped.has(x.id) || predictions[x.id]?.eligible === false || !safeRecommendation(x)) return false
      if (artists.size && (artists.has(norm(x.artist)) || artists.has(norm(x.username)))) return false
      if (characters.size && characterNames(x).some((name) => characters.has(norm(name)))) return false
    }
    if (axis !== null && !predictions[x.id]?.matches?.includes(axis)) return false
    if (filters.some(([k, v]) => ![x[k]].flat().includes(v))) return false
    return !search || search.matches(x, s.query, profile)
  })
  if (sort === 'personal')
    return compose(rows, s, predictions, previous, discoveryPage ? visualGroups(items) : null)
  const key =
    {
      order: (x) => order?.indexOf(x.id),
      random: (x) => mix(x.id, s.seed),
      artist: (x) => x.artist || '\uffff',
      title: (x) => x.title,
      date: (x) => x.date || '',
      added: (x) => x.added || '',
      resolution: (x) => x.width * x.height,
      saved: (x) => Number(!s.saved.includes(x.id)),
    }[sort] || ((x) => x.title)
  const dir = ['date', 'resolution', 'added'].includes(sort) ? -1 : 1
  return rows.sort(
    (a, b) => dir * (typeof key(a) === 'string' ? key(a).localeCompare(key(b)) : key(a) - key(b)),
  )
}
if (typeof module !== 'undefined')
  module.exports = { feed, initial, change, characterNames, safeRecommendation, recommendationLane }
