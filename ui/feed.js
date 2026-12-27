'use strict'
const initial = () => ({
  page: 'home',
  query: '',
  sort: 'auto',
  filter: {},
  layout: 'masonry',
  size: 254,
  theme: 'Classic Aero',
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
}
const norm = (v) =>
  String(v ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .trim()
const vectors = new WeakMap()
function features(item) {
  if (vectors.has(item)) return vectors.get(item)
  const result = []
  for (const [field, weight] of Object.entries({
    artist: 2.4,
    fandom: 1.8,
    characters: 1.7,
    tags: 1.45,
    mood: 1.4,
    orientation: 0.22,
  })) {
    for (const v of new Set([item[field]].flat().map(norm).filter(Boolean)))
      result.push([field + '=' + v, weight])
  }
  vectors.set(item, result)
  return result
}
function mix(id, seed) {
  let h = 2166136261
  for (const c of id + '#' + seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function feed(items, s) {
  const p = s.page,
    f = s.filter,
    member = s.collections.find((a) => a.id === p)
  const order = p === 'saved' ? s.saved : p === 'recent' ? s.recent : member?.ids
  const words = norm(s.query).split(/\s+/).filter(Boolean)
  const filters = Object.entries(f).filter(([, v]) => v)
  const recent = new Set(s.recent),
    hidden = new Set(s.hidden)
  const rows = items.filter((x) => {
    if (hidden.has(x.id) !== (p === 'hidden') || (s.offline && x.remote)) return false
    if (order && !order.includes(x.id)) return false
    if ((p === 'liked' && s.votes[x.id] !== 1) || (p === 'disliked' && s.votes[x.id] !== -1)) return false
    if ((p === 'mine' && x.curated) || (p === 'verified' && !x.curated)) return false
    if (filters.some(([k, v]) => v && ![x[k]].flat().includes(v))) return false
    if (!words.length) return true
    const corpus = norm(
      [x.title, x.artist, x.username, x.characters, x.fandom, x.tags, x.platform, x.mood].flat().join(' '),
    )
    return words.every((word) => corpus.includes(word))
  })
  const sort = s.sort === 'auto' ? (p === 'home' ? 'personal' : order ? 'order' : 'added') : s.sort
  if (sort === 'personal') {
    const profile = new Map()
    // On first launch show the reviewed opening sequence, interleaved with local pictures.
    if (s.seed === 1 && !Object.keys(s.votes).length && p === 'home' && !s.query && !filters.length) {
      const local = rows.filter((x) => !x.remote),
        online = rows.filter((x) => x.remote)
      const opening = []
      while (online.length || local.length) opening.push(...online.splice(0, 4), ...local.splice(0, 1))
      return opening
    }
    for (const x of items) {
      const vote = s.votes[x.id]
      if (!vote || s.hidden.includes(x.id)) continue
      for (const [k] of features(x)) profile.set(k, (profile.get(k) || 0) + vote)
    }
    // Saturation keeps one frequently rated tag from drowning out other interests.
    const score = (x) =>
      features(x).reduce((v, [k, w]) => v + w * Math.tanh((profile.get(k) || 0) / 2), 0) +
      mix(x.id, s.seed) * 1.3 -
      (recent.has(x.id) ? 0.65 : 0) -
      (s.votes[x.id] === -1 ? 100 : s.votes[x.id] === 1 ? 3 : 0)
    const scores = new Map(rows.map((x) => [x.id, score(x)]))
    return rows.sort((a, b) => scores.get(b.id) - scores.get(a.id))
  }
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
if (typeof module !== 'undefined') module.exports = { feed, initial, change }
