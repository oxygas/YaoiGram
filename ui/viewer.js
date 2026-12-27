'use strict'
const stage = $('stage'),
  picture = $('full'),
  viewer = $('viewer')
let slide,
  idle,
  ratio = 1,
  dx = 0,
  dy = 0,
  drag = null,
  natural = [0, 0],
  prefetch = [],
  before = null
function reveal() {
  viewer.classList.remove('quiet')
  clearTimeout(idle)
  idle = setTimeout(() => {
    if (
      !modal.open &&
      !viewer.matches(':focus-within:has(button:focus-visible)') &&
      !viewer.querySelector('button:hover')
    )
      viewer.classList.add('quiet')
  }, 3200)
}
function viewerControls() {
  const x = current()
  $('vtop').innerHTML =
    btn('leave', 'back', 'Gallery', 'tool', '', true) +
    '<div class="now"><strong>' +
    esc(x.title) +
    '</strong><small>' +
    esc(x.artist) +
    '</small></div>' +
    reactions(x) +
    btn('collect', 'album', 'Add to collection') +
    btn('info', 'info', 'Artwork details') +
    btn('menu', 'more', 'More actions') +
    (x.source ? btn('original', 'link', 'Original post') : '') +
    btn('fullscreen', 'expand', 'Fullscreen (F11)')
  $('vbar').innerHTML =
    btn('fit', 'fit', 'Fit to window') +
    btn('minus', 'minus', 'Zoom out') +
    '<button type="button" id="percent" data-act="actual" title="Actual size (1)">100%</button>' +
    btn('plus', 'plus', 'Zoom in') +
    '<i></i>' +
    btn('prev', 'back', 'Previous', 'orb') +
    btn('play', slide ? 'pause' : 'play', slide ? 'Pause slideshow' : 'Play slideshow', 'orb play') +
    btn('next', 'next', 'Next', 'orb') +
    '<i></i>' +
    btn('mix', 'shuffle', 'Shuffle', '', '', false, 'aria-pressed="' + s.shuffle + '"') +
    btn('strip', 'film', 'Filmstrip', '', '', false, 'aria-pressed="' + s.strip + '"') +
    '<span>' +
    (rows.indexOf(x) + 1) +
    ' / ' +
    rows.length +
    '</span>'
  $('percent').textContent = Math.round(ratio * 100) + '%'
  $('strip').hidden = !s.strip
  viewer.classList.toggle('showstrip', s.strip)
  if (s.strip) {
    const i = rows.indexOf(x)
    $('strip').innerHTML = rows
      .slice(Math.max(0, i - 6), i + 7)
      .map(
        (o) =>
          '<button data-act="jump" data-id="' +
          o.id +
          '" aria-pressed="' +
          (o === x) +
          '" title="' +
          esc(o.title) +
          '"><img alt="' +
          esc(o.title) +
          '" src="' +
          artwork(o) +
          '"></button>',
      )
      .join('')
    $('strip').querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' })
  } else $('strip').replaceChildren()
}
function transform() {
  const mx = Math.max(0, (natural[0] * ratio - stage.clientWidth) / 2)
  const my = Math.max(0, (natural[1] * ratio - stage.clientHeight) / 2)
  dx = Math.min(mx, Math.max(-mx, dx))
  dy = Math.min(my, Math.max(-my, dy))
  picture.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + ratio + ')'
  stage.style.cursor = mx || my ? (drag ? 'grabbing' : 'grab') : 'default'
  $('percent').textContent = Math.round(ratio * 100) + '%'
}
function fit() {
  if (!natural[0]) return
  ratio = Math.min(stage.clientWidth / natural[0], stage.clientHeight / natural[1])
  dx = dy = 0
  transform()
}
function zoom(r, x = 0, y = 0) {
  if (!natural[0]) return
  const next = Math.max(0.01, Math.min(16, r))
  dx = x - ((x - dx) * next) / ratio
  dy = y - ((y - dy) * next) / ratio
  ratio = next
  transform()
  reveal()
}
let watch = null
function pauseWatch() {
  if (watch?.start != null) {
    watch.ms += Math.min(performance.now() - watch.start, 120000)
    watch.start = null
  }
}
function watchVisibility() {
  pauseWatch()
  if (!watch || !viewing || slide || modal.open || document.hidden || !document.hasFocus()) return
  watch.start = performance.now()
  if (fullscreen) watch.full = true
}
function finishWatch() {
  pauseWatch()
  const entry = watch
  watch = null
  if (!entry || entry.ms < 2000 || s.private || !s.personalize || !s.trackViews) return
  const prev = s.engagement[entry.id] || { seconds: 0, visits: 0, full: false }
  s.engagement[entry.id] = {
    seconds: Math.min(3600, prev.seconds + Math.min(120, Math.floor(entry.ms / 1000))),
    visits: Math.min(100, prev.visits + 1),
    full: prev.full || entry.full,
  }
  persist()
  learn()
}
window.addEventListener('blur', pauseWatch)
window.addEventListener('focus', watchVisibility)
document.addEventListener('visibilitychange', watchVisibility)
modal.addEventListener('close', watchVisibility)
window.addEventListener('pagehide', finishWatch)
function track() {
  if (!s.private) s.recent = [s.selected, ...s.recent.filter((id) => id !== s.selected)].slice(0, 200)
  persist()
}
function view(id, play = false) {
  const x = rows.find((o) => o.id === id)
  if (!x) return
  finishWatch()
  if (!viewing) before = { id: s.selected, scroll: s.scroll }
  viewing = true
  s.selected = x.id
  $('app').inert = true
  viewer.hidden = false
  viewer.focus({ preventScroll: true })
  picture.style.opacity = 0
  natural = [0, 0]
  $('loading').textContent = 'Opening picture…'
  $('loading').hidden = false
  viewerControls()
  track()
  reveal()
  const src = artwork(x, 'full')
  picture.onload = () => {
    if (!viewing || picture.getAttribute('src') !== src) return
    natural = [picture.naturalWidth, picture.naturalHeight]
    picture.width = natural[0]
    picture.height = natural[1]
    picture.alt = x.title
    $('loading').hidden = true
    fit()
    picture.style.opacity = 1
    if (s.trackViews && s.personalize && !s.private && !slide && !play) {
      watch = { id: x.id, ms: 0, start: null, full: false }
      watchVisibility()
    }
    prefetch.length = 0
    for (const side of [-1, 1]) {
      const a = rows[rows.indexOf(x) + side]
      if (a && !a.remote && a.width * a.height < 8000000) {
        const img = new Image()
        img.src = artwork(a, 'full')
        prefetch.push(img)
      }
    }
  }
  picture.onerror = () => {
    $('loading').textContent = x.remote
      ? 'This post is unavailable. Check your connection or open the source.'
      : 'This file is unavailable. Import the original again to repair it.'
  }
  picture.src = src
  if (play && !slide) togglePlay()
}
function closeViewer() {
  finishWatch()
  stopPlay()
  viewing = false
  viewer.hidden = true
  $('app').inert = false
  clearTimeout(idle)
  picture.removeAttribute('src')
  prefetch.length = 0
  $('strip').replaceChildren()
  s.selected = before.id
  render(before.scroll, true)
  sc.focus({ preventScroll: true })
}
function step(d, shuffle = false) {
  let i = rows.findIndex((x) => x.id === s.selected)
  if (shuffle && rows.length > 1) d = 1 + Math.floor(Math.random() * (rows.length - 1))
  view(rows[(i + d + rows.length) % rows.length].id)
}
function randomView() {
  if (rows.length) step(1, true)
}
function stopPlay() {
  clearInterval(slide)
  slide = 0
  if (viewing) viewerControls()
}
function togglePlay() {
  if (slide) stopPlay()
  else {
    finishWatch()
    slide = setInterval(() => step(1, s.shuffle), Math.max(2, s.interval) * 1000)
    viewerControls()
  }
  reveal()
}
function viewerAction(action, el) {
  reveal()
  switch (action) {
    case 'leave':
      closeViewer()
      break
    case 'next':
      step(1, s.shuffle)
      break
    case 'prev':
      step(-1)
      break
    case 'plus':
      zoom(ratio * 1.25)
      break
    case 'minus':
      zoom(ratio / 1.25)
      break
    case 'actual':
      zoom(1)
      break
    case 'fit':
      fit()
      break
    case 'strip':
      s.strip = !s.strip
      viewerControls()
      fit()
      persist()
      break
    case 'mix':
      s.shuffle = !s.shuffle
      viewerControls()
      persist()
      break
    case 'jump':
      view(el.dataset.id)
      break
    case 'original':
      invoke('url', current().source).catch(fail)
      break
    default:
      return false
  }
  return true
}
function viewerKey(e) {
  const a = {
    ArrowLeft: 'prev',
    ArrowRight: 'next',
    '+': 'plus',
    '=': 'plus',
    '-': 'minus',
    0: 'fit',
    1: 'actual',
  }[e.key]
  if (a) {
    e.preventDefault()
    viewerAction(a)
  }
}
viewer.onpointermove = reveal
viewer.onfocusin = reveal
stage.onwheel = (e) => {
  e.preventDefault()
  const r = stage.getBoundingClientRect()
  zoom(
    ratio * Math.exp(-Math.max(-220, Math.min(e.deltaY, 220)) * 0.0018),
    e.clientX - r.left - r.width / 2,
    e.clientY - r.top - r.height / 2,
  )
}
stage.onpointerdown = (e) => {
  if (e.button === 0) {
    stage.setPointerCapture(e.pointerId)
    drag = [e.clientX - dx, e.clientY - dy]
    picture.classList.add('dragging')
  }
}
stage.onpointermove = (e) => {
  if (drag) {
    dx = e.clientX - drag[0]
    dy = e.clientY - drag[1]
    transform()
  }
}
stage.onlostpointercapture = () => {
  drag = null
  picture.classList.remove('dragging')
  if (viewing) transform()
}
stage.ondblclick = () => (ratio === 1 ? fit() : zoom(1))
new ResizeObserver(() => {
  if (viewing) fit()
}).observe(stage)
