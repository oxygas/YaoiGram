'use strict'
const $ = byId,
  invoke = (action, value = null) => window.__TAURI__.core.invoke('desktop', { action, value })
const sc = $('scroll'),
  wall = $('wall'),
  modal = $('modal')
let predictions = {},
  previous = [],
  generation = 0,
  training = Promise.resolve(),
  defaultDownloadDir = ''
let s = initial(),
  items = [],
  rows = [],
  layout = [],
  references = false,
  ready = false,
  busy = false,
  epoch = 0,
  viewing = false,
  fullscreen = false
let past = [],
  future = [],
  noticeTimer,
  saveTimer,
  frame = 0,
  writing = Promise.resolve()
const current = () => items.find((x) => x.id === s.selected)
const artwork = (x, kind = 'thumb') => 'art://localhost/' + kind + '/' + x.id + '?v=' + epoch
const titles = {
  home: 'For you',
  all: 'All artwork',
  saved: 'Saved',
  liked: 'Liked',
  favorites: 'Favorites',
  recent: 'Recently viewed',
  mine: 'My submissions',
  disliked: 'Disliked',
  hidden: 'Hidden',
}
const modes = { masonry: 'Masonry', grid: 'Thumbnail grid', list: 'Detailed list', film: 'Filmstrip' }
function notify(message, ms = 3100) {
  clearTimeout(noticeTimer)
  $('notice').textContent = message
  $('notice').hidden = false
  noticeTimer = setTimeout(() => ($('notice').hidden = true), ms)
}
function fail(e) {
  notify(String(e), 6500)
  console.error(e)
}
function persist(now = true) {
  if (!ready) return
  clearTimeout(saveTimer)
  if (!now) {
    saveTimer = setTimeout(() => persist(), 120)
    return
  }
  const data = structuredClone(s)
  if (s.private) Object.assign(data, { selected: '', scroll: 0, query: '', page: 'home', filter: {} })
  writing = writing.then(() => invoke('save', data)).catch(fail)
  return writing
}
function ping() {
  if (!s.sound) return
  const ctx = (ping.ctx ??= new AudioContext())
  const o = ctx.createOscillator(),
    g = ctx.createGain(),
    t = ctx.currentTime
  o.frequency.setValueAtTime(640, t)
  o.frequency.exponentialRampToValueAtTime(1120, t + 0.07)
  g.gain.setValueAtTime(0.054, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
  o.connect(g).connect(ctx.destination)
  o.start()
  o.stop(t + 0.12)
}
function renderTop() {
  $('history').innerHTML =
    btn('back', 'back', 'Back', 'orb') +
    btn('forward', 'next', 'Forward', 'orb') +
    btn('refresh', 'refresh', 'Refresh feed (Ctrl+R or F5)', 'orb refresh')
  $('utils').innerHTML =
    btn('fullscreen', 'expand', 'Fullscreen (F11)') +
    btn('settings', 'settings', 'Settings', 'settingsButton', '', true) +
    btn('help', 'help', 'Keyboard shortcuts')
  $('search').parentElement.insertAdjacentHTML('beforeend', icon('search'))
  $('toolbar').innerHTML =
    btn('panel', 'panel', 'Toggle navigation') +
    '<i></i>' +
    btn('files', 'add', 'Add artwork', 'tool', 'lime', true) +
    btn('new', 'album', 'New collection', 'tool extra', '', true) +
    '<i></i>' +
    btn('play', 'play', 'Slideshow', 'tool', 'lime', true) +
    btn('random', 'shuffle', 'Shuffle', 'tool', '', true) +
    '<div class="spacer"></div>' +
    btn('filter', 'filter', 'Filter', 'tool', '', true) +
    '<i></i>' +
    Object.entries(modes)
      .map(([k, v]) => btn(k, k, v, 'mode'))
      .join('')
  $('order').innerHTML =
    '<label>Sort <select id="sort">' +
    Object.entries({
      auto: 'Default',
      personal: 'For you',
      added: 'Date added',
      date: 'Published',
      artist: 'Artist',
      title: 'Title',
      resolution: 'Resolution',
      saved: 'Saved first',
      random: 'Random',
    })
      .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
      .join('') +
    '</select></label>'
  $('sort').onchange = async (e) => {
    await training
    s.sort = e.target.value
    if (s.sort === 'random') s.seed++
    render(0)
  }
}
function appearance() {
  document.body.dataset.theme = s.theme
  document.body.classList.toggle('still', !s.motion)
  document.body.classList.toggle('collapsed', s.collapsed)
  document.documentElement.style.setProperty('--glass', 1 - s.glass * 0.003)
  $('search').value = s.query
  $('size').value = s.size
  $('sort').value = s.sort
  for (const b of document.querySelectorAll('.mode'))
    b.setAttribute('aria-pressed', b.dataset.act === s.layout)
  document.querySelector('[data-act="back"]').disabled = !past.length
  document.querySelector('[data-act="forward"]').disabled = !future.length
  const filter = Object.values(s.filter).some(Boolean)
  document.querySelector('[data-act="filter"]').setAttribute('aria-pressed', filter)
  $('clear').hidden = !filter && !s.query
}
function nav() {
  function entry(action, name, label, paint = '', count) {
    return btn(
      action,
      name,
      label,
      'navrow',
      paint,
      true,
      s.page === action ? 'aria-current="page"' : '',
    ).replace('</button>', (count != null ? '<small>' + count + '</small>' : '') + '</button>')
  }
  $('nav').innerHTML =
    '<div class="navhead">Library</div>' +
    entry('home', 'home', 'For you', 'blue') +
    entry('discover', 'search', 'Discover') +
    entry('all', 'gallery', 'All artwork') +
    entry('favorites', 'heart', 'Favorites', 'rose', s.favorites.length) +
    entry('saved', 'save', 'Saved', 'rose', s.saved.length) +
    entry('liked', 'like', 'Liked', 'blue', Object.values(s.votes).filter((x) => x === 1).length) +
    entry('recent', 'recent', 'Recently viewed') +
    entry('mine', 'add', 'My submissions', 'lime') +
    entry('artists', 'artist', 'Artists') +
    entry('tags', 'tag', 'Tags', 'lime') +
    '<div class="navhead">Collections' +
    btn('new', 'plus', 'Create collection') +
    '</div>' +
    s.collections.map((c) => entry(c.id, 'album', c.name, '', c.ids.length)).join('') +
    '<div class="navhead">More</div>' +
    entry('sources', 'link', 'Sources') +
    entry('disliked', 'dislike', 'Disliked', 'gold') +
    entry('hidden', 'hide', 'Hidden')
}
function reactions(x, wide = false) {
  if (!x) return ''
  const parts = [
    ['like', 'like', 'Like', s.votes[x.id] === 1],
    ['dislike', 'dislike', 'Dislike', s.votes[x.id] === -1],
    ['save', 'save', s.saved.includes(x.id) ? 'Saved' : 'Save', s.saved.includes(x.id)],
  ]
  return (
    parts
      .map(([a, k, l, on]) =>
        btn(
          a,
          k,
          l,
          'rate ' + a,
          on ? (a === 'save' ? 'rose' : 'blue') : '',
          wide || a === 'save',
          'aria-pressed="' + on + '"',
        ),
      )
      .join('') + btn('download', 'download', 'Download', 'rate download', '', wide)
  )
}
function selection() {
  const x = current()
  $('selection').innerHTML = !x
    ? ''
    : btn('info', 'info', 'Artwork details') +
      '<div><strong>' +
      esc(x.title) +
      '</strong><small>' +
      esc(
        [x.artist, x.width + ' × ' + x.height, x.remote ? 'Online' : 'Local'].filter(Boolean).join(' · '),
      ) +
      '</small></div>'
  $('actions').innerHTML = x
    ? reactions(x, true) +
      btn('collect', 'album', 'Add to collection') +
      btn('menu', 'more', 'More actions')
    : ''
}
function card(p) {
  const x = p.item
  const node = document.createElement('article')
  node.dataset.id = x.id
  node.className = 'print'
  node.style.cssText = 'left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px;height:' + p.h + 'px'
  const image =
    '<div class="mat"><img alt="" src="' + artwork(x) + '" decoding="async" draggable="false"></div>'
  const text =
    '<div class="caption"><strong>' +
    esc(x.title) +
    '</strong>' +
    (s.captions && x.artist ? '<small>' + esc(x.artist) + '</small>' : '') +
    (s.layout === 'list'
      ? '<small>' +
        esc([x.platform, x.fandom, x.width + ' × ' + x.height].filter(Boolean).join(' · ')) +
        '</small>'
      : '') +
    '</div>'
  node.innerHTML =
    '<button type="button" data-act="open" class="open" title="' +
    esc([x.title, x.artist].filter(Boolean).join(' · ')) +
    '" aria-label="Open ' +
    esc(x.title) +
    '">' +
    image +
    text +
    '</button><div class="react">' +
    reactions(x) +
    btn('menu', 'more', 'More actions') +
    '</div>'
  node.querySelector('img').onerror = (e) => {
    e.currentTarget.parentElement.textContent = x.remote ? 'Post unavailable' : 'File unavailable'
  }
  return node
}
const pageSize = 80
let pageEnd = pageSize
function paint() {
  frame = 0
  const film = s.layout === 'film'
  const a = (film ? sc.scrollLeft : sc.scrollTop) - 350,
    b = a + (film ? sc.clientWidth : sc.clientHeight) + 700
  if (layout.length < rows.length && b + 450 >= (film ? sc.scrollWidth : sc.scrollHeight)) {
    pageEnd += pageSize
    return arrange(film ? sc.scrollLeft : sc.scrollTop, true)
  }
  const visible = layout.filter((p) => (film ? p.x + p.w > a && p.x < b : p.y + p.h > a && p.y < b))
  const old = new Map([...wall.querySelectorAll('article')].map((n) => [n.dataset.id, n]))
  for (const p of visible) {
    const id = p.item.id
    let el = old.get(id)
    if (!el) {
      el = card(p)
      wall.append(el)
    }
    el.classList.toggle('selected', s.selected === id)
    old.delete(id)
  }
  for (const el of old.values()) if (!el.contains(document.activeElement)) el.remove()
}
function arrange(offset = s.scroll, append = false) {
  layout = []
  if (!append) wall.replaceChildren()
  wall.className = s.layout
  const w = sc.clientWidth,
    h = sc.clientHeight,
    gap = 14,
    cols = Math.max(1, Math.floor((w - gap) / (s.size + gap)))
  const cw = Math.floor((w - gap) / cols) - gap,
    heights = Array(cols).fill(gap),
    film = s.layout === 'film',
    list = s.layout === 'list'
  if (!rows.length) {
    wall.style.cssText = 'width:100%;height:100%'
    const filtered = s.query || Object.values(s.filter).some(Boolean)
    const text = filtered
      ? 'Try another search or remove a filter.'
      : {
          saved: 'Use Save under a picture to keep it here.',
          liked: 'Like a picture to find it here.',
          favorites: 'Open More actions under a picture and choose Add to favorites.',
          recent: s.private ? 'Private viewing is on.' : 'Open a picture to add it here.',
          disliked: 'Pictures you dislike will appear here.',
          hidden: 'Use More actions to hide a picture.',
          mine: 'Add pictures from your computer to keep them here.',
        }[s.page] || 'Add artwork or choose another view.'
    wall.innerHTML =
      '<div class="empty"><img src="heart.svg" alt=""><strong>' +
      (filtered ? 'No matches' : esc(titles[s.page] || 'Collection')) +
      '</strong><p>' +
      text +
      '</p>' +
      btn(
        filtered ? 'clear' : items.length && s.page !== 'mine' ? 'all' : 'files',
        filtered ? 'refresh' : items.length && s.page !== 'mine' ? 'gallery' : 'add',
        filtered ? 'Clear filters' : items.length && s.page !== 'mine' ? 'All artwork' : 'Add artwork',
        'command',
        'blue',
        true,
      ) +
      '</div>'
    return
  }
  let edge = gap
  rows.slice(0, pageEnd).forEach((item, index) => {
    let i = index % cols
    if (s.layout === 'masonry') i = heights.indexOf(Math.min(...heights))
    let width = cw,
      height =
        Math.round((cw - 14) * (s.layout === 'masonry' ? item.height / item.width : 1.03)) +
        (s.captions ? 96 : 78)
    let x = gap + i * (cw + gap),
      y = heights[i]
    if (list) {
      width = w - 2 * gap
      height = Math.min(248, Math.round(s.size * 0.54))
      x = gap
      y = gap + index * (height + gap)
    }
    if (film) {
      height = h - 2 * gap
      width = Math.min(w - 2 * gap, Math.max(230, s.size * 1.65))
      x = edge
      y = gap
      edge += width + gap
    }
    heights[i] = y + height + gap
    layout.push({ item, x, y, w: width, h: height })
  })
  wall.style.width = (film ? edge : w) + 'px'
  wall.style.height = (film ? h : Math.max(...heights)) + 'px'
  if (offset > (film ? edge - w : Math.max(...heights) - h) && pageEnd < rows.length) {
    pageEnd += pageSize
    return arrange(offset, true)
  }
  sc.scrollLeft = film ? offset : 0
  sc.scrollTop = film ? 0 : offset
  paint()
}
function render(offset = s.scroll, keepOrder = false) {
  appearance()
  nav()
  if (!offset && !keepOrder) pageEnd = pageSize
  const sorted = feed(items, s, predictions, previous, profile)
  if (keepOrder) {
    const position = new Map(rows.map((item, i) => [item.id, i]))
    sorted.sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity))
  }
  rows = sorted
  if (!rows.some((x) => x.id === s.selected)) s.selected = rows[0]?.id || ''
  const group = s.collections.find((c) => c.id === s.page)
  $('heading').innerHTML =
    esc(group?.name || titles[s.page] || 'All artwork') +
    (group ? btn('rename', 'edit', 'Rename collection') : '')
  $('count').textContent =
    rows.length +
    (rows.length === 1 ? ' picture' : ' pictures') +
    (s.private ? ' · Private' : '') +
    (s.offline ? ' · Offline' : '')
  for (const a of ['play', 'random'])
    document.querySelector('[data-act="' + a + '"]').disabled = !rows.length
  s.scroll = offset
  arrange(offset)
  selection()
  persist(false)
}
function locate(id) {
  s.selected = id
  selection()
  const index = rows.findIndex((x) => x.id === id)
  if (index >= pageEnd) {
    pageEnd = Math.ceil((index + 1) / pageSize) * pageSize
    arrange(s.scroll, true)
  }
  const el = layout.find((p) => p.item.id === id)
  if (!el) return
  if (s.layout === 'film') sc.scrollLeft = el.x - (sc.clientWidth - el.w) / 2
  else if (el.y < sc.scrollTop || el.y + el.h > sc.scrollTop + sc.clientHeight) sc.scrollTop = el.y - 10
  paint()
}
const snapshot = () => ({
  page: s.page,
  filter: s.filter,
  query: s.query,
  scroll: s.scroll,
  selected: s.selected,
  sort: s.sort,
})
function go(page, filter = {}) {
  previous = []
  past.push(snapshot())
  future = []
  Object.assign(s, { page, query: '', filter, sort: 'auto', selected: '' })
  render(0)
}
function travel(from, to) {
  if (!from.length) return
  to.push(snapshot())
  Object.assign(s, from.pop())
  render()
}
function learn() {
  const version = ++generation
  if (!s.personalize) {
    predictions = {}
    report = {}
  }
  training = training
    .then(async () => {
      if (version !== generation || !s.personalize) return
      const next = await invoke('learn', feedback())
      if (version === generation) {
        report = next?.predictions ? next : {}
        predictions = next?.predictions || next || {}
      }
    })
    .catch(fail)
  return training
}
async function reload(reset = false, refresh = false) {
  const data = await invoke(refresh ? 'refresh' : 'load')
  defaultDownloadDir = data.defaultDownloadDir || 'System Downloads'
  profile = data.profile || {}
  items = data.items
  references = data.references
  if (data.warning) notify(data.warning, 8000)
  if (reset) s = { ...initial(), ...data.prefs }
  if (reset) previous = []
  await learn()
  ready = true
  render()
}
async function sync(action) {
  if (busy) return
  busy = true
  const refresh = action === 'refresh'
  try {
    if (refresh) {
      notify('Refreshing artwork…', 20000)
      epoch++
      s.seed++
      s.scroll = 0
      previous =
        s.page === 'home' || s.sort === 'personal'
          ? rows.slice(0, Math.min(12, Math.floor(rows.length / 2))).map((x) => x.id)
          : []
      if (s.page === 'home') s.sort = 'auto'
      s.selected = ''
      await reload(false, true)
      notify('Feed refreshed · ' + rows.length + ' pictures')
    } else {
      await persist()
      const result = await invoke(action)
      if (!result) return
      if (action === 'backup') {
        notify('Backup saved to ' + result)
        return
      }
      await reload(action === 'restore')
      if (action === 'files') {
        go('mine')
        const msg =
          result.added +
          ' added · ' +
          result.duplicates +
          ' duplicates · ' +
          result.near.length +
          ' similar · ' +
          result.errors.length +
          ' unreadable' +
          (result.indexed === false ? ' · Visual indexing unavailable for new pictures' : '')
        if (result.added) notify(msg + ' · Use Edit details to include new artwork in For you.', 6500)
        if (result.errors.length || result.near.length)
          message('Import results', msg, [...result.near, ...result.errors].join('\n'))
        else if (!result.added) notify(msg)
      } else
        notify(
          'Restored preferences and ' +
            result.restored +
            ' records. ' +
            (result.missing?.length || 0) +
            ' originals unavailable.',
        )
    }
  } finally {
    busy = false
  }
}
function react(action, id) {
  change(s, id, action)
  const ignored = action === 'save' ? 'ignoredSaves' : 'ignoredVotes'
  s[ignored] = (s[ignored] || []).filter((v) => v !== id)
  learn()
  ping()
  if (viewing) {
    viewerControls()
    persist()
    reveal()
    return
  }
  const removes =
    (s.page === 'liked' && s.votes[id] !== 1) ||
    (s.page === 'disliked' && s.votes[id] !== -1) ||
    (s.page === 'saved' && !s.saved.includes(id))
  if (removes) {
    render()
    return
  }
  const node = [...wall.children].find((el) => el.dataset.id === id)
  if (node) {
    const focused = document.activeElement.dataset.act
    node.querySelector('.react').innerHTML = reactions(current()) + btn('menu', 'more', 'More actions')
    if (focused === action) node.querySelector('[data-act="' + action + '"]').focus({ preventScroll: true })
  }
  nav()
  selection()
  persist()
}
async function act(action, el) {
  if (!action) return
  if (Object.hasOwn(modes, action)) {
    s.layout = action
    render(0)
    locate(s.selected)
    return
  }
  if (Object.hasOwn(titles, action) || s.collections.some((c) => c.id === action)) {
    await training
    go(action)
    return
  }
  if (['like', 'dislike', 'save'].includes(action) && current()) {
    react(action, s.selected)
    return
  }
  if (action === 'download' && current()) return downloadArtwork(current())
  if (['files', 'backup', 'restore', 'refresh'].includes(action)) {
    if (modal.open) modal.close()
    await sync(action)
    return
  }
  if (action === 'fullscreen') {
    fullscreen = await invoke('fullscreen')
    if (viewing) watchVisibility()
    return
  }
  if (action === 'panel') {
    s.collapsed = !s.collapsed
    render()
    return
  }
  if (action === 'back') return travel(past, future)
  if (action === 'forward') return travel(future, past)
  if (action === 'clear') {
    s.query = ''
    s.filter = {}
    render(0)
    return
  }
  if (action === 'open') return view(s.selected)
  if (action === 'random') return randomView()
  if (action === 'play') return viewing ? togglePlay() : view(s.selected, true)
  if (action === 'hide') {
    modal.close()
    change(s, s.selected, 'hide')
    await learn()
    if (viewing) closeViewer()
    else render()
    return
  }
  if (viewing && viewerAction(action, el)) return
  await dialogAction(action, el)
}
document.addEventListener('click', (e) => {
  const target = e.target.closest('button[data-act]')
  if (!target || target.disabled) return
  const tile = target.closest('article')
  if (tile) {
    s.selected = tile.dataset.id
    paint()
    selection()
  }
  act(target.dataset.act, target).catch(fail)
})
sc.oncontextmenu = (e) => {
  const node = e.target.closest('article')
  if (!node) return
  e.preventDefault()
  s.selected = node.dataset.id
  selection()
  paint()
  dialogAction('menu')
}
$('search').oninput = (e) => {
  s.query = e.target.value
  render(0)
}
$('size').oninput = (e) => {
  s.size = Number(e.target.value)
  arrange()
  locate(s.selected)
  persist(false)
}
sc.addEventListener(
  'scroll',
  () => {
    s.scroll = s.layout === 'film' ? sc.scrollLeft : sc.scrollTop
    if (!frame) frame = requestAnimationFrame(paint)
    persist(false)
  },
  { passive: true },
)
sc.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault()
      $('size').value = s.size - 15 * Math.sign(e.deltaY)
      $('size').dispatchEvent(new Event('input'))
    } else if (s.layout === 'film' && !e.deltaX) {
      sc.scrollLeft += e.deltaY
      e.preventDefault()
    }
  },
  { passive: false },
)
new ResizeObserver(() => {
  if (ready && !viewing) arrange()
}).observe(sc)
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase()
  if (k === 'f5' || (e.ctrlKey && k === 'r')) {
    e.preventDefault()
    if (modal.open || !ready || busy || e.repeat) return
    if (viewing) closeViewer()
    sync('refresh').catch(fail)
    return
  }
  if (modal.open || !ready) return
  if (k === 'f11') {
    e.preventDefault()
    act('fullscreen').catch(fail)
    return
  }
  if (e.ctrlKey && k === 'f') {
    e.preventDefault()
    if (viewing) closeViewer()
    $('search').focus()
    $('search').select()
    return
  }
  if (e.target.matches('input,select,textarea')) {
    if (k === 'escape') e.target.blur()
    return
  }
  if (k === 'escape') {
    if (fullscreen) act('fullscreen').catch(fail)
    else if (viewing) closeViewer()
    return
  }
  if (k === '?' || k === 'f1') {
    e.preventDefault()
    dialogAction('help')
    return
  }
  if ((k === 'enter' || k === ' ') && e.target.matches('button') && e.target.matches(':focus-visible'))
    return
  if (!rows.length) return
  if (k === 'f' && !e.ctrlKey) {
    e.preventDefault()
    react('save', s.selected)
    return
  }
  if (k === ' ') {
    e.preventDefault()
    act('play')
    return
  }
  if (viewing) {
    viewerKey(e)
    return
  }
  if (k === 'enter') {
    e.preventDefault()
    view(s.selected)
  }
  if (k.startsWith('arrow')) {
    e.preventDefault()
    const col = ['list', 'film'].includes(s.layout) ? 1 : layout.filter((p) => p.y === 14).length
    const offset = { arrowright: 1, arrowleft: -1, arrowup: -col, arrowdown: col }[k]
    const i = rows.findIndex((x) => x.id === s.selected)
    locate(rows[Math.max(0, Math.min(i + offset, rows.length - 1))].id)
    sc.focus({ preventScroll: true })
    persist(false)
  }
})
renderTop()
window.addEventListener('DOMContentLoaded', () => {
  window.__TAURI__.event
    .listen('indexing', (e) => notify('Adding artwork ' + e.payload.join(' of '), 30000))
    .catch(fail)
  reload(true).catch((e) => {
    wall.textContent = 'Unable to open the gallery. ' + String(e)
    fail(e)
  })
})
