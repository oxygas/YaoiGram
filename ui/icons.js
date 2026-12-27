'use strict'
const shapes = {
  home: 'M2 12 12 3 22 12H19V21H14V14H10V21H5V12Z',
  heart: 'M12 21C9 18 2 14 2 8A5.5 5.5 0 0 1 12 5A5.5 5.5 0 0 1 22 8C22 14 15 18 12 21Z',
  like: 'M2 10H6V22H2ZM8 10Q13 6 12 2Q17 1 16 8H20Q23 8 22 12L20 19Q20 21 17 21H8Z',
  save: 'M5 2H19V22L12 17L5 22Z',
  album: 'M2 4H10L12 7H22V20H2Z',
  next: 'M4 10H13L9 6L12 3L22 12L12 21L9 18L13 14H4Z',
  play: 'M6 2L22 12L6 22Z',
  pause: 'M5 3H10V21H5ZM14 3H19V21H14Z',
  tag: 'M2 3L13 3L22 12L12 22L2 12ZM7 6A2 2 0 1 0 7.01 6Z',
  down: 'M4 8H20L12 17Z',
  add: 'M10 2H14V10H22V14H14V22H10V14H2V10H10Z',
  filter: 'M1 4H23L14 13V20L10 22V13Z',
  list: 'M2 3H6V7H2ZM8 3H22V7H8ZM2 10H6V14H2ZM8 10H22V14H8ZM2 17H6V21H2ZM8 17H22V21H8Z',
  grid: 'M2 2H11V11H2ZM13 2H22V11H13ZM2 13H11V22H2ZM13 13H22V22H13Z',
  masonry: 'M2 2H11V14H2ZM13 2H22V9H13ZM2 16H11V22H2ZM13 11H22V22H13Z',
  film: 'M1 4H23V20H1ZM4 7V17H9V7ZM12 7V17H20V7Z',
}
const lines = {
  download: 'M12 3V15M6.7 10L12 15.5 17.3 10M3 15V20H21V15',
  refresh: 'M20 9A8.7 8.7 0 1 0 20 16M20 3V9H14',
  expand: 'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15',
  panel: 'M2 4H22V20H2ZM9 4V20',
  close: 'M5 5L19 19M19 5L5 19',
  shuffle: 'M2 6H5Q9 6 12 12T19 18H22M2 18H5Q8 18 10 15M14 9Q16 6 19 6H22M19 3L22 6L19 9M19 15L22 18L19 21',
  hide: 'M2 3L22 21M9 5Q17 3 22 12L19 16M15 18Q7 21 2 12L5 8M9 10Q7 15 13 15',
  edit: 'M3 16L16 3Q18 1 20 4T20 8L8 20L2 22ZM13 6L18 11',
  link: 'M8 16L16 8M14 5L16 3A4 4 0 0 1 22 9L18 13M6 11L2 15A5 5 0 0 0 9 22L13 18',
  minus: 'M3 12H21',
  plus: 'M3 12H21M12 3V21',
  fit: 'M3 5H21V19H3ZM8 9H16V15H8Z',
  more: 'M4 12H5M11.5 12H12.5M19 12H20',
  search: 'M16 16L22 22M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10',
  sort: 'M5 3V21L1 17M5 21L9 17M10 5H22M10 11H19M13 17H16',
}
const symbols = {
  gallery:
    '<path d="M1 4L19 2L21 17L3 20Z" fill="#ffe980" stroke="#916310"/><path fill="url(#blue)" stroke="#1c4a75" d="M3 6H23V21H3Z"/><circle cx="17" cy="10" r="2.3" fill="#ffffad"/><path fill="url(#lime)" d="M4 13L10 10L15 16L22 13V20H4Z"/>',
  album:
    '<path fill="#fcbb28" stroke="#98600a" d="M1 4H10L13 7H22V19H1Z"/><path d="M2 8H21V16H2Z" fill="white"/><path fill="url(#gold)" stroke="#ae7304" d="M1 20L4 10H23L21 20Z"/>',
  artist:
    '<circle cx="12" cy="7" r="5.5" fill="url(#gold)" stroke="#925515"/><path d="M2 21Q2 12 9 12Q12 15 15 12Q22 12 22 21Z" fill="url(#blue)" stroke="#14668b"/>',
  recent:
    '<circle cx="12" cy="12" r="10.5" fill="url(#blue)" stroke="#2b678b"/><circle cx="12" cy="12" r="8" fill="white"/><path stroke="#1e4766" stroke-width="2" fill="none" d="M12 5V12L17 14"/>',
  settings:
    '<path stroke="currentColor" stroke-width="3" stroke-dasharray="3 3.8" fill="none" d="M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12"/><circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="4"/>',
  info: '<circle cx="12" cy="12" r="10" fill="url(#blue)" stroke="#0b649c"/><path stroke="white" stroke-width="3.4" d="M12 5V8M12 10V19"/>',
  help: '<circle cx="12" cy="12" r="10.6" fill="url(#blue)" stroke="#174770"/><path fill="none" stroke="white" stroke-width="2.7" d="M8 9C8 3 18 4 15 10L12 13V15M12 17V20"/>',
}
const palettes = {
  blue: ['#e5fcff', '#5ccffe', '#0181d7', '#07429b'],
  rose: ['#fffbff', '#ff8eb8', '#e43467', '#a5004d'],
  lime: ['#f4ffcd', '#c6f655', '#69ae01', '#258034'],
  gold: ['#ffffdf', '#ffe275', '#f8ae10', '#f68403'],
}
const byId = (id) => document.getElementById(id)
byId('paints').innerHTML = Object.entries(palettes)
  .map(
    ([name, colors]) =>
      '<linearGradient id="' +
      name +
      '" x2="0" y2="1">' +
      colors
        .map((color, i) => '<stop offset="' + [0, 0.46, 0.51, 1][i] + '" stop-color="' + color + '"/>')
        .join('') +
      '</linearGradient>',
  )
  .join('')
function icon(key, paint = '') {
  const name = key === 'back' ? 'next' : key === 'dislike' ? 'like' : key
  const transform = key === 'back' || key === 'dislike' ? 'rotate(180 12 12)' : ''
  const path =
    symbols[name] ||
    '<path d="' +
      (shapes[name] || lines[name]) +
      '" fill-rule="evenodd" ' +
      (lines[name]
        ? 'fill="none" stroke="currentColor" stroke-width="2.35" stroke-linecap="round" stroke-linejoin="round"'
        : 'fill="' +
          (paint ? 'url(#' + paint + ')' : 'currentColor') +
          '" stroke="' +
          (paint ? '#14345688' : 'currentColor') +
          '" stroke-width=".85"') +
      '/>'
  return (
    '<svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><g transform="' +
    transform +
    '">' +
    path +
    '</g></svg>'
  )
}
function esc(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
function btn(action, name, label, cls = '', paint = '', show = false, extra = '') {
  return (
    '<button type="button" data-act="' +
    esc(action) +
    '" class="' +
    cls +
    '" title="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '" ' +
    extra +
    '>' +
    (name ? icon(name, paint) : '') +
    (show ? '<span>' + esc(label) + '</span>' : '') +
    '</button>'
  )
}
