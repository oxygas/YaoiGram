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
function mix(id, seed) {
  let h = 2166136261
  for (const c of id + '#' + seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function feed(items, s, predictions = {}, previous = []) {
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
    // On first launch show the reviewed opening sequence, interleaved with local pictures.
    if (s.seed === 1 && !Object.keys(s.votes).length && p === 'home' && !s.query && !filters.length) {
      const local = rows.filter((x) => !x.remote),
        online = rows.filter((x) => x.remote)
      const opening = []
      while (online.length || local.length) opening.push(...online.splice(0, 4), ...local.splice(0, 1))
      return opening
    }
    const last = new Set(previous)
    const explore = s.explore / 100
    const scores = new Map()
    for (const x of rows) {
      const model = s.personalize && predictions[x.id]
      const interest = model ? Math.tanh(model.score / 2) : 0
      const novelty = model ? model.novelty : 1
      const jitter = mix(x.id, s.seed) * (0.12 + explore * (0.5 + novelty))
      const feedback = s.votes[x.id] === -1 ? 10 : s.votes[x.id] === 1 ? 3.5 : 0
      scores.set(
        x.id,
        interest +
          jitter +
          explore * novelty -
          feedback -
          (recent.has(x.id) ? 0.35 : 0) -
          (last.has(x.id) ? 1.3 : 0),
      )
    }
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
