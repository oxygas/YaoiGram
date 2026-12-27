'use strict'

const discovery = (() => {
  const languages = ['en', 'ja', 'ko', 'zh']
  const roots = [
    ['adult men BL illustration', '社会人BL イラスト', '성인 남성 BL 일러스트', '成年男性 耽美 插画'],
    ['adult male couple BL art', '大人の男性 創作BL', '성인 남성 BL 커플', '成年男性 原创BL'],
    [
      'adult men BL original characters',
      '成人男性 BL オリジナル',
      '성인 남성 창작BL',
      '成年男性 BL 原创角色',
    ],
  ]
  const subjects = [
    ['spring', '春', '봄', '春天'],
    ['summer', '夏', '여름', '夏天'],
    ['autumn', '秋', '가을', '秋天', 'fall'],
    ['winter', '冬', '겨울', '冬天'],
    ['rain', '雨', '비', '下雨', 'rainy'],
    ['snow', '雪', '눈', '下雪', 'snowy'],
    ['night', '夜', '밤', '夜晚', 'nighttime'],
    ['sunset', '夕焼け', '노을', '日落', 'dusk'],
    ['moonlight', '月明かり', '달빛', '月光'],
    ['sea', '海', '바다', '大海', 'ocean'],
    ['flowers', '花', '꽃', '鲜花', 'flower', 'blossoms', '鮮花'],
    ['forest', '森', '숲', '森林'],
    ['garden', '庭園', '정원', '花园', '花園'],
  ]
  const defaults = subjects.map((terms) => ({ terms, key: terms[0], queries: terms.slice(0, 4) }))
  const documents = new WeakMap()
  const dictionaries = new WeakMap()
  const empty = {}
  const list = (xs) => (Array.isArray(xs) ? xs : [])
  const fold = (v) =>
    String(v ?? '')
      .normalize('NFKD')
      .toLowerCase()
      .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
      .normalize('NFC')
      .trim()
  const words = (v) =>
    fold(v)
      .replace(/([a-z])([^\x00-\x7F])|([^\x00-\x7F])([a-z])/gu, '$1$3 $2$4')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const contains = (text, term) =>
    /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(term)
      ? text.includes(term)
      : text.includes(' ' + term + ' ')

  function documentFor(item) {
    const fields = [item.title, item.mood, ...[item.tags].flat()]
    const details = fields.join('\u001f')
    const raw = [details, item.artist, item.username, item.characters, item.fandom, item.platform].join(
      '\u001f',
    )
    const cached = documents.get(item)
    if (cached?.raw === raw && cached.curated === item.curated) return cached
    const text = fold(raw.replaceAll('\u001f', ' '))
    const genre = item.curated ? ' bl couple illustration ' : ''
    const doc = {
      raw,
      text,
      curated: item.curated,
      search: ' ' + words(text) + ' ' + genre,
      details: ' ' + words(details) + ' ',
    }
    documents.set(item, doc)
    return doc
  }

  function dictionary(profile) {
    const key = profile && typeof profile === 'object' ? profile : empty
    if (dictionaries.has(key)) return dictionaries.get(key)
    const table = new Map()
    let longest = 1
    function add(group) {
      const entries = [
        ...new Set(
          list(group)
            .filter((x) => typeof x === 'string')
            .map(words)
            .filter(Boolean),
        ),
      ]
      for (const term of entries) {
        longest = Math.max(longest, term.split(' ').length)
        const alternatives = table.get(term) || new Set()
        for (const alias of entries) alternatives.add(alias)
        table.set(term, alternatives)
      }
    }
    for (const row of subjects) add(row)
    add(['fan art', 'fanart', 'ファンアート', '二次創作', '팬아트', '同人图', '同人圖'])
    add(['illustration', 'illustrations', 'イラスト', '일러스트', '插画', '插畫', 'fan art'])
    add(['bl', '耽美插画', '耽美插畫', 'bl illustration', 'bl イラスト', 'bl 커플'])
    add(['bl', 'boys love', 'yaoi', 'ボーイズラブ', '비엘', '耽美'])
    for (const row of list(key.aliases)) add(row)
    for (const row of list(key.concepts)) add([...list(row?.terms), ...list(row?.queries)])
    const result = { table, longest }
    dictionaries.set(key, result)
    return result
  }

  // Split an unspaced phrase only if the dictionary accounts for every character.
  function segment(part, table) {
    if (
      table.has(part) ||
      part.length > 64 ||
      !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u.test(part)
    )
      return [part]
    const from = []
    from[part.length] = []
    for (let i = part.length - 1; i >= 0; i--) {
      for (let j = part.length; j > i; j--) {
        if (from[j] && table.has(part.slice(i, j))) {
          from[i] = [part.slice(i, j), ...from[j]]
          break
        }
      }
    }
    return from[0] || [part]
  }

  function clauses(query, index) {
    const parts = words(query)
      .split(' ')
      .filter(Boolean)
      .flatMap((part) => segment(part, index.table))
    const groups = []
    for (let i = 0; i < parts.length;) {
      let end = Math.min(i + index.longest, parts.length)
      let options
      for (; end > i; end--) {
        options = index.table.get(parts.slice(i, end).join(' '))
        if (options) break
      }
      if (!options) end = i + 1
      groups.push({ literal: parts.slice(i, end), options })
      i = end
    }
    return groups
  }

  function matches(item, query, profile) {
    if (!query) return true
    const index = dictionary(profile)
    if (index.query !== query) {
      index.query = query
      index.tokens = fold(query).split(/\s+/).filter(Boolean)
      index.groups = clauses(query, index)
    }
    const doc = documentFor(item)
    if (index.tokens.every((token) => doc.text.includes(token))) return true
    return (
      index.groups.length > 0 &&
      index.groups.every(({ literal, options }) => {
        if (literal.every((v) => doc.search.includes(v))) return true
        if (options) for (const v of options) if (contains(doc.search, v)) return true
        return false
      })
    )
  }

  function draw(seed, key) {
    let n = 2166136261
    for (const ch of key + '#' + seed) n = Math.imul(n ^ ch.charCodeAt(0), 16777619)
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296
  }

  function evidence(items, signals) {
    const hidden = new Set(list(signals.hidden))
    const skip = new Set(list(signals.notInterested))
    const saved = new Set(list(signals.saved))
    const favorites = new Set(list(signals.favorites))
    const ratings = []
    const available = []
    for (const item of items) {
      const id = item.id
      if (hidden.has(id) || item.eligible === false || item.blocked || item.disallowed) continue
      const doc = documentFor(item)
      const vote = signals.votes?.[id]
      const hint = signals.hints?.[id]
      const views = signals.trackViews && !signals.private && signals.engagement?.[id]
      let strength = 0
      if (skip.has(id) || vote === -1 || hint === -1) strength = -1.4
      else if (favorites.has(id)) strength = 1.2
      else if (vote === 1 || hint === 1) strength = 1
      else if (saved.has(id)) strength = 0.55
      else if (views?.visits > 0 && views.seconds >= 4)
        strength = Math.min(
          0.12,
          views.seconds / 1500 + (views.visits - 1) * 0.012 + (views.full ? 0.025 : 0),
        )
      if (strength) ratings.push([doc.details, strength])
      if (!skip.has(id) && !(item.remote && signals.offline)) available.push(doc.details)
    }
    return { available, ratings }
  }

  function suggestions(seed = 0, profile, items = [], signals = {}) {
    const active = signals?.personalize !== false && profile
    const { available, ratings } = evidence(list(items), signals || {})
    const weights = list(signals?.weights).length === 6 ? signals.weights : list(active?.weights)
    const axes = weights.map((w) => Math.max(0, Number(w) || 0))
    const sum = axes.reduce((a, b) => a + b, 0) || 1
    const rotation = Math.abs(Math.trunc(Number(seed))) || 0
    const valid = list(active?.concepts).filter(
      (v) =>
        list(v?.queries).length === 4 &&
        v.queries.every(
          (q) =>
            typeof q === 'string' && q.length <= 64 && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '’-]*$/u.test(q),
        ),
    )
    // Only reviewed phrases may reach a search link. Library metadata affects the order, never the text.
    const ranked = (valid.length ? valid : defaults)
      .map((concept) => {
        const priority =
          axes.reduce((total, w, i) => total + w * (Number(concept.weights?.[i]) || 0), 0) / sum
        const terms = [...list(concept.terms), ...concept.queries].map(words).filter(Boolean)
        let affinity = 0
        if (active)
          for (const [text, value] of ratings)
            if (terms.some((term) => contains(text, term))) affinity += value
        const weight = (0.1 + Math.max(0, priority)) * Math.exp(2 * Math.tanh(affinity))
        return { concept, terms, rank: -Math.log(1 - draw(rotation, concept.key)) / weight }
      })
      .sort((a, b) => a.rank - b.rank)
    const local = []
    const explore = []
    for (const candidate of ranked) {
      const present = available.some((text) => candidate.terms.some((term) => contains(text, term)))
      if (present) local.push(candidate)
      else explore.push(candidate)
      if (local.length >= 4 && explore.length >= 4) break
    }
    const topics = local.length ? local : ranked
    return languages.map((lang, i) => {
      const root = roots[(rotation + i) % roots.length][i]
      const topic = topics[i % topics.length].concept.queries[i]
      // A site can search for a new style alongside a topic already represented in the library.
      const extra =
        local.length && explore.length && (rotation + i) % 2 === 0
          ? explore[i % explore.length].concept.queries[i]
          : ''
      return { lang, query: [root, topic, extra].filter(Boolean).join(' '), localQuery: topic }
    })
  }

  return { matches, suggestions }
})()
if (typeof module !== 'undefined') module.exports = discovery
