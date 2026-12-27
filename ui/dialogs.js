'use strict'
const textBtn = (a, label, iconName = '', cls = 'command') => btn(a, iconName, label, cls, '', true)
const field = (label, input) => '<label class="field"><span>' + esc(label) + '</span>' + input + '</label>'
const input = (name, value = '', type = 'text', extra = '') =>
  '<input name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + extra + '>'
const check = (key, label) =>
  '<label class="check"><input name="' +
  key +
  '" type="checkbox" ' +
  (s[key] ? 'checked' : '') +
  '> ' +
  esc(label) +
  '</label>'
const options = (key, values, value) =>
  '<select name="' +
  key +
  '">' +
  values
    .map(
      (v) =>
        '<option value="' +
        esc(v) +
        '" ' +
        (v === value ? 'selected' : '') +
        '>' +
        esc(v || 'Any') +
        '</option>',
    )
    .join('') +
  '</select>'
function show(title, content, submit = '', handler = null, cls = '') {
  if (viewing) {
    stopPlay()
    pauseWatch()
    reveal()
  }
  const form = $('form')
  modal.className = cls
  form.innerHTML =
    '<div class="dlgTitle"><h2 id="dialogTitle">' +
    esc(title) +
    '</h2>' +
    btn('dismiss', 'close', 'Close') +
    '</div><div class="fields">' +
    content +
    '</div>' +
    (submit
      ? '<div class="buttons">' +
        textBtn('dismiss', 'Cancel') +
        '<button type="submit" class="command primary">' +
        esc(submit) +
        '</button></div>'
      : '')
  form.onsubmit = async (e) => {
    e.preventDefault()
    e.submitter?.setAttribute('disabled', '')
    try {
      await handler(Object.fromEntries(new FormData(form)))
      modal.close()
      persist()
    } catch (error) {
      let note = form.querySelector('[role=alert]')
      if (!note) {
        note = document.createElement('p')
        note.role = 'alert'
        form.querySelector('.fields').prepend(note)
      }
      note.textContent = String(error)
    } finally {
      e.submitter?.removeAttribute('disabled')
    }
  }
  if (!modal.open) modal.showModal()
  form.querySelector('input:not([type=checkbox]),select,button.command')?.focus()
}
function message(title, what, details) {
  show(title, '<p>' + esc(what) + '</p><pre>' + esc(details) + '</pre>')
}
function distinct(key) {
  return [...new Set(items.flatMap((x) => x[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}
function web(url, label) {
  return url ? btn('link', 'link', label, 'command', '', true, 'data-url="' + esc(url) + '"') : ''
}
function detail(x) {
  const estimate = predictions[x.id]
  const reason = estimate?.reason
    ? (estimate.score > 0 ? 'Positive match · ' : 'Lower match · ') + estimate.reason
    : ''
  const facts = [
    ['For you', reason],
    ['Artist', x.artist],
    ['Account', x.username],
    ['Publication', x.platform],
    ['Published', x.date],
    ['Characters', x.characters],
    ['Fandom', x.fandom],
    ['Mood', x.mood],
    ['Tags', x.tags?.join(', ')],
    ['Image', x.width + ' × ' + x.height + ' · ' + String(x.format).toUpperCase() + ' · ' + x.orientation],
    ['Added', x.added?.split('T')[0]],
    ['Location', x.remote ? 'Online only' : x.path],
    ['Review', x.evidence || 'Personal submission. Authorship has not been reviewed.'],
    ['Usage', x.rights],
  ]
  show(
    'Artwork details',
    '<div class="record"><img alt="" src="' +
      artwork(x) +
      '"><div><h3>' +
      esc(x.title) +
      '</h3>' +
      (x.descriptive ? '<small>Descriptive title</small>' : '') +
      '<div class="links">' +
      web(x.source, 'Original post') +
      web(x.profile, 'Artist profile') +
      web(x.twitter, 'Artist on X') +
      web(x.support, 'Portfolio example') +
      (!x.curated ? textBtn('edit', 'Edit details', 'edit') : '') +
      '</div></div></div><dl>' +
      facts
        .filter((a) => a[1])
        .map(([key, v]) => '<dt>' + esc(key) + '</dt><dd>' + esc(v) + '</dd>')
        .join('') +
      '</dl>',
    '',
    '',
    'wide',
  )
}
const metadata = {
  title: 'Title',
  artist: 'Artist',
  username: 'Username',
  profile: 'Profile URL',
  source: 'Source URL',
  platform: 'Platform',
  date: 'Published',
  tags: 'Tags, separated by commas',
  fandom: 'Fandom',
  characters: 'Characters',
  mood: 'Mood',
  rights: 'Usage notes',
}
function edit(x) {
  show(
    'Edit artwork',
    field(
      'For you',
      options(
        'contentReview',
        ['Unreviewed', 'Nonsexual', 'Mature · adults only'],
        x.contentReview || 'Unreviewed',
      ),
    ) +
      '<p>Only mark mature artwork for recommendations when every character is clearly an adult.</p>' +
      Object.entries(metadata)
        .map(([k, label]) =>
          field(
            label,
            input(
              k,
              k === 'tags' ? x.tags.join(', ') : x[k],
              ['profile', 'source'].includes(k) ? 'url' : 'text',
              k === 'title' ? 'required' : '',
            ),
          ),
        )
        .join(''),
    'Save details',
    async (data) => {
      data.tags = data.tags
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
      data.descriptive = false
      const entry = await invoke('update', { id: x.id, patch: data })
      Object.assign(x, entry)
      await learn()
      if (viewing) viewerControls()
      else render()
    },
  )
}
function albums(rename) {
  const album = rename ? s.collections.find((c) => c.id === s.page) : null
  const attach = !rename && current() && modal.open && $('dialogTitle').textContent === 'Add to collection'
  show(
    rename ? 'Rename collection' : 'New collection',
    field('Name', input('name', album?.name || '', 'text', 'required maxlength="60" autocomplete="off"')) +
      (attach ? '<p>Includes ' + esc(current().title) + '.</p>' : ''),
    rename ? 'Rename' : 'Create',
    (d) => {
      const name = d.name.trim()
      if (!name || s.collections.some((c) => norm(c.name) === norm(name) && c !== album))
        throw Error('Choose a unique name.')
      if (album) album.name = name
      else s.collections.push({ name, id: 'album-' + crypto.randomUUID(), ids: attach ? [s.selected] : [] })
      if (!viewing) render()
      notify(attach ? 'Added to ' + name : 'Collection saved')
    },
  )
}
function collection() {
  show(
    'Add to collection',
    '<p>' +
      esc(current().title) +
      '</p>' +
      s.collections
        .map(
          (c) =>
            '<label class="check"><input type="checkbox" name="' +
            esc(c.id) +
            '" ' +
            (c.ids.includes(s.selected) ? 'checked' : '') +
            '> ' +
            esc(c.name) +
            '</label>',
        )
        .join('') +
      textBtn('new', 'New collection', 'add'),
    s.collections.length ? 'Apply' : '',
    (data) => {
      for (const c of s.collections)
        if (c.ids.includes(s.selected) !== Boolean(data[c.id])) c.ids = toggle(c.ids, s.selected)
      if (!viewing) render()
      notify('Collections updated')
    },
  )
}
const downloading = new Set()
async function downloadArtwork(x) {
  async function copy() {
    if (downloading.has(x.id)) return
    downloading.add(x.id)
    try {
      await writing
      const file = await invoke('download', { id: x.id, permission: !!x.remote })
      if (file) notify('Downloaded to ' + file, 5500)
    } finally {
      downloading.delete(x.id)
    }
  }
  if (!x.remote) return copy()
  if (s.offline) return notify('Online downloads are off in Settings.')
  show(
    'Download artwork',
    '<h3>' +
      esc(x.title) +
      '</h3><p>' +
      esc(x.artist) +
      '</p><p>' +
      esc(x.rights || 'Check the artist’s usage terms before making a copy.') +
      '</p>' +
      web(x.source, 'Original post') +
      '<label class="check"><input type="checkbox" required> I have permission to download this artwork.</label>',
    'Download',
    copy,
  )
}
function settingsSection(key) {
  for (const tab of modal.querySelectorAll('[data-section]'))
    tab.setAttribute('aria-pressed', tab.dataset.section === key)
  for (const section of modal.querySelectorAll('[data-panel]'))
    section.hidden = section.dataset.panel !== key
}
function settings() {
  const themes = [
    'Classic Aero',
    'Aquatic Dream',
    'Cloud Nine',
    'Sunset Aero',
    'Midnight Aqua',
    'Dark Aero',
  ]
  const sections = {
    Appearance:
      field('Theme', options('theme', themes, s.theme)) +
      field('Transparency', input('glass', s.glass, 'range', 'min="0" max="100"')) +
      field('Seconds per picture', input('interval', s.interval, 'number', 'min="2" max="3600" required')) +
      check('captions', 'Show artists under pictures') +
      check('motion', 'Use animations') +
      check('sound', 'Play a water drop when rating or saving'),
    'For you': preferenceFields(),
    Downloads:
      '<h3>Download folder</h3><p id="folderPath" aria-live="polite">' +
      esc(s.downloadDir || defaultDownloadDir) +
      '</p>' +
      input('downloadDir', s.downloadDir, 'hidden') +
      '<div class="links">' +
      textBtn('pickDownloadDir', 'Choose folder…', 'album') +
      textBtn('defaultDir', 'Use default') +
      '</div>' +
      check('askDownload', 'Choose a folder for each download') +
      '<p>Download makes a full-size copy. If a filename is taken, YaoiGram adds a number. Save keeps a bookmark in your library.</p>',
    Library:
      check('private', 'Private viewing. Pause history and forget the current view on exit.') +
      check('offline', 'Local pictures only. Skip online posts.') +
      '<h3>Backup and recovery</h3><div class="links">' +
      textBtn('folder', 'Open data folder', 'album') +
      textBtn('backup', 'Back up metadata') +
      textBtn('confirmRestore', 'Restore backup') +
      '</div><p>Restore recovers ratings, collections, local metadata and settings. Copy the data folder separately to keep originals and the online catalog.</p>',
  }
  const tabs = Object.keys(sections)
    .map((key) =>
      btn(
        'prefsTab',
        '',
        key,
        'command',
        '',
        true,
        'data-section="' + key + '" aria-pressed="' + (key === 'Appearance') + '"',
      ),
    )
    .join('')
  const panels = Object.entries(sections)
    .map(
      ([k, v]) =>
        '<section aria-label="' +
        k +
        '" data-panel="' +
        k +
        '" ' +
        (k === 'Appearance' ? '' : 'hidden') +
        '>' +
        v +
        '</section>',
    )
    .join('')
  show(
    'Settings',
    '<div class="settingsTabs" role="group" aria-label="Settings sections">' + tabs + '</div>' + panels,
    'Apply settings',
    async (data) => {
      const weights = axisNames.map((_, i) => Number(data['axis' + i]))
      if (!weights.some((v) => v > 0)) {
        settingsSection('For you')
        throw Error('Set at least one weight above zero.')
      }
      s.weights = weights
      for (const key of [
        'sound',
        'captions',
        'motion',
        'private',
        'offline',
        'personalize',
        'askDownload',
        'trackViews',
      ])
        s[key] = !!data[key]
      s.interval = Math.max(2, Math.min(+data.interval, 3600))
      s.theme = data.theme
      s.glass = +data.glass
      s.explore = +data.explore
      s.downloadDir = data.downloadDir
      await learn()
      render()
      ping()
    },
    'wide settings',
  )
  const form = $('form').elements
  axisNames.forEach(
    (_, i) => ($('axis' + i).oninput = (e) => ($('amount' + i).textContent = e.target.value)),
  )
  form.interval.oninvalid = () => settingsSection('Appearance')
  form.theme.onchange = () => (document.body.dataset.theme = form.theme.value)
  modal.addEventListener('close', () => (document.body.dataset.theme = s.theme), { once: true })
}
async function chooseDownloads(reset) {
  const entry = $('form').elements.downloadDir
  const folder = reset ? '' : await invoke('pickDownloadDir', entry.value)
  if (folder === null || !entry.isConnected) return
  entry.value = folder
  $('folderPath').textContent = folder || defaultDownloadDir
}
function sources() {
  const buttons = [
    ['https://www.pinterest.com/search/pins/?q=adult%20BL%20illustration', 'Pinterest'],
    ['https://x.com/search?q=%23BLillust%20filter%3Aimages&f=media', 'X artwork'],
    ['https://www.sublimemanga.com/', 'SuBLime'],
    ['https://www.boysloveuniverse.com/', 'Boys Love Universe'],
    ['https://bsky.app/', 'Bluesky'],
  ]
  const count = items.filter((x) => x.curated).length
  const handles = new Map()
  for (const x of items) {
    const url = x.twitter || x.profile
    if (/^https:\/\/(www\.)?(x|twitter)\.com\//i.test(url)) handles.set(url, x.artist)
  }
  show(
    'Sources',
    '<h3>Library</h3><p>' +
      count +
      ' curated works, ' +
      items.filter((x) => x.remote).length +
      ' online. Select a source to see its artwork. Artwork details include the artist and review notes.</p><div class="links">' +
      distinct('platform')
        .map((v) =>
          btn(
            'browse',
            'gallery',
            v,
            'command',
            '',
            true,
            'data-field="platform" data-value="' + esc(v) + '"',
          ),
        )
        .join('') +
      '</div><h3>Find artwork</h3><p>These links open in your browser. Follow reposts to the artist and check permission before saving a copy.</p><div class="links">' +
      buttons.map(([url, l]) => web(url, l)).join('') +
      '</div>' +
      (handles.size
        ? '<details><summary>Artist profiles on X (' +
          handles.size +
          ')</summary><div class="links">' +
          [...handles].map(([url, name]) => web(url, name)).join('') +
          '</div></details>'
        : '') +
      '<h3>Personal submissions</h3><p>Add local files, then use Edit details to credit the artist. Personal submissions stay out of For you until you review them in Edit details.</p>' +
      (references
        ? '<p>Your four Pinterest references are in a private folder. They are outside the reviewed collection.</p>'
        : '') +
      '<div class="links">' +
      textBtn('files', 'Add artwork', 'add') +
      (references ? textBtn('references', 'Pinterest references', 'album') : '') +
      '</div>',
  )
}
function help() {
  const keys = [
    ['←  →', 'Previous or next picture'],
    ['↑  ↓', 'Move between gallery rows'],
    ['Enter', 'Open selection'],
    ['Escape', 'Leave fullscreen, close viewer or dialog'],
    ['F', 'Save or unsave'],
    ['F11', 'Toggle fullscreen'],
    ['Space', 'Play or pause slideshow'],
    ['Ctrl + F', 'Search artwork'],
    ['Ctrl + wheel', 'Resize thumbnails'],
    ['+ / − or wheel', 'Zoom the viewer'],
    ['0', 'Fit to window'],
    ['1', 'Actual size'],
    ['Ctrl + R / F5', 'Refresh feed and mix suggestions'],
    ['? / F1', 'Keyboard shortcuts'],
  ]
  show(
    'Keyboard shortcuts',
    '<dl>' +
      keys.map(([k, v]) => '<dt><kbd>' + k + '</kbd></dt><dd>' + v + '</dd>').join('') +
      '</dl><h3>For you</h3><p>The local model learns from ratings, favorites, saves and optional view signals. Open More actions on a picture to explain a match or change what you see. Control personalization in Settings. Click the rating again to clear it. Save keeps a picture in Saved without changing your ratings.</p><p>Refresh reloads the library and mixes the order. It draws from reviewed works and your imports. Your ratings stay on this computer.</p>',
  )
}
function dialogAction(action, el) {
  const x = current()
  switch (action) {
    default:
      return preferenceAction(action, el)
    case 'dismiss':
      modal.close()
      break
    case 'info':
      detail(x)
      break
    case 'edit':
      edit(x)
      break
    case 'collect':
      collection()
      break
    case 'new':
    case 'rename':
      albums(action === 'rename')
      break
    case 'folder':
    case 'references':
      return invoke(action)
    case 'sources':
      sources()
      break
    case 'link':
      return invoke('url', el.dataset.url)
    case 'prefsTab':
      settingsSection(el.dataset.section)
      break
    case 'pickDownloadDir':
    case 'defaultDir':
      return chooseDownloads(action === 'defaultDir')
    case 'settings':
      settings()
      break
    case 'help':
      help()
      break
    case 'confirmRestore':
      show(
        'Restore backup',
        '<p>Replace settings, ratings and collections with a backup? Existing image files stay in the library.</p>' +
          textBtn('restore', 'Choose backup'),
      )
      break
    case 'menu':
      show(
        x.title,
        recommendationButtons(x) +
          textBtn('info', 'Artwork details', 'info') +
          textBtn('collect', 'Add to collection', 'album') +
          (!x.curated ? textBtn('edit', 'Edit details', 'edit') : '') +
          web(x.source, 'Original post') +
          web(x.profile, 'Artist profile') +
          textBtn('hide', s.hidden.includes(x.id) ? 'Restore to gallery' : 'Hide from gallery', 'hide'),
        '',
        '',
        'menu',
      )
      break
    case 'filter': {
      const fields = {
        orientation: 'Orientation',
        artist: 'Artist',
        mood: 'Mood',
        fandom: 'Fandom',
        tags: 'Tag',
        platform: 'Source',
      }
      show(
        'Filter artwork',
        (s.personalize
          ? field(
              'Preference match',
              '<select name="matchAxis"><option value="">Any</option>' +
                axisNames
                  .map(
                    (v, i) =>
                      '<option value="' +
                      i +
                      '" ' +
                      (s.filter.matchAxis === String(i) ? 'selected' : '') +
                      '>' +
                      esc(v) +
                      '</option>',
                  )
                  .join('') +
                '</select>',
            )
          : '') +
          Object.entries(fields)
            .map(([k, v]) => field(v, options(k, ['', ...distinct(k)], s.filter[k] || '')))
            .join('') +
          textBtn('reset', 'Reset filters'),
        'Show results',
        (data) => {
          s.filter = data
          render(0)
        },
      )
      break
    }
    case 'reset':
      modal.close()
      s.filter = {}
      render(0)
      break
    case 'browse':
      modal.close()
      go('all', { [el.dataset.field]: el.dataset.value })
      break
    case 'artists':
    case 'tags': {
      const key = action === 'artists' ? 'artist' : 'tags',
        values = distinct(key)
      show(
        action === 'artists' ? 'Artists' : 'Tags',
        values.length
          ? '<div class="links">' +
              values
                .map((v) =>
                  btn(
                    'browse',
                    key === 'artist' ? 'artist' : 'tag',
                    v,
                    'command',
                    'blue',
                    true,
                    'data-field="' + key + '" data-value="' + esc(v) + '"',
                  ),
                )
                .join('') +
              '</div>'
          : '<p>Add artwork details to browse this list.</p>',
        '',
        '',
        'wide',
      )
      break
    }
  }
}
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      modal.close()
  }
})
