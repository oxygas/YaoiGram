'use strict'
let profile = {},
  report = {},
  discoverySeed = 0
const axisNames = [
  'Character design',
  'Art quality',
  'Cuteness',
  'Physical affection',
  'Romantic chemistry',
  'Story',
]
const defaultsForProfile = () => profile?.weights || [17, 17, 17, 17, 16, 16]

function feedback() {
  const withheld = new Set(s.hidden)
  const artists = new Set(s.mutedArtists.map(norm)),
    names = new Set(s.mutedCharacters.map(norm))
  for (const x of items) {
    if (
      !safeRecommendation(x) ||
      artists.has(norm(x.artist)) ||
      characterNames(x).some((c) => names.has(norm(c)))
    )
      withheld.add(x.id)
  }
  const ignored = new Set(s.ignoredVotes || [])
  return {
    weights: s.weights,
    hints: s.hints,
    notInterested: s.notInterested,
    hidden: [...withheld],
    votes: Object.fromEntries(Object.entries(s.votes).filter(([id]) => !ignored.has(id))),
    saved: s.saved.filter((id) => !s.ignoredSaves?.includes(id)),
    favorites: s.favorites.filter((id) => !s.ignoredFavorites?.includes(id)),
    engagement: s.trackViews && !s.private ? s.engagement : {},
    trackViews: s.trackViews,
    private: s.private,
  }
}

function preferenceFields() {
  const weights = s.weights || defaultsForProfile()
  const learned = report.weights
  const status = report.indexed
    ? report.indexed + ' pictures indexed with ' + esc(report.model) + '.'
    : 'Visual index unavailable. Recommendations can still use artwork details.'
  return (
    check('personalize', 'Personalize For you') +
    check('trackViews', 'Learn from time in the viewer, fullscreen and return visits') +
    '<p>Ratings and favorites count most. Saves also help. Private viewing pauses view tracking.</p>' +
    '<div class="tasteWeights"><h3>Starting weights</h3><small>Base</small><small>Adapted</small>' +
    axisNames
      .map(
        (name, i) =>
          '<label for="axis' +
          i +
          '">' +
          esc(name) +
          '</label>' +
          input('axis' + i, weights[i], 'range', 'id="axis' + i + '" min="0" max="100"') +
          '<output for="axis' +
          i +
          '" id="amount' +
          i +
          '">' +
          weights[i] +
          '</output><span>' +
          (learned ? Math.round(learned[i]) + '%' : '—') +
          '</span>',
      )
      .join('') +
    '</div><p>Weights scale to 100%. The adapted column shows what your current feedback favors.</p>' +
    textBtn('restoreWeights', 'Restore starting weights') +
    field('Explore new interests', input('explore', s.explore, 'range', 'min="0" max="100" step="5"')) +
    '<div class="rangeEnds"><span>Familiar</span><span>Adventurous</span></div>' +
    '<p>' +
    status +
    ' ' +
    (report.signals || 0) +
    ' pictures influence your recommendations.</p>' +
    '<div class="links">' +
    textBtn('blocked', 'Manage exclusions') +
    textBtn('clearLearning', 'Reset recommendations') +
    '</div>'
  )
}

function recommendationButtons(x) {
  const hint = s.hints[x.id]
  return (
    textBtn('why', 'Why was this recommended?', 'info') +
    textBtn(
      'favorite',
      s.favorites.includes(x.id) ? 'Remove from favorites' : 'Add to favorites',
      'heart',
    ) +
    textBtn('moreLike', hint === 1 ? 'Undo more like this' : 'More like this', 'like') +
    textBtn('lessLike', hint === -1 ? 'Undo less like this' : 'Less like this', 'dislike') +
    textBtn('uninterested', s.notInterested.includes(x.id) ? 'Show in For you' : 'Not interested', 'hide') +
    (x.artist
      ? textBtn('muteArtist', s.mutedArtists.includes(x.artist) ? 'Unhide artist' : 'Hide artist', 'artist')
      : '') +
    (characterNames(x).length ? textBtn('muteCharacter', 'Hide character…', 'tag') : '')
  )
}
function whyPicture(x) {
  const p = predictions[x.id],
    lane = recommendationLane(x.id)
  const reasons = []
  const personal = (s.page === 'home' && ['auto', 'personal'].includes(s.sort)) || s.sort === 'personal'
  if (!personal) reasons.push('This view follows your current filters and sort order.')
  else if (!s.personalize) reasons.push('Personalization is paused.')
  else if (lane === 'experimental')
    reasons.push('This spot introduces something outside your usual matches.')
  else if (lane === 'similar') reasons.push('This spot is for visually similar discoveries.')
  else reasons.push('This spot is for your strongest available matches.')
  if (p && s.personalize) {
    if (p.axis != null) reasons.push('Strongest preference match · ' + axisNames[p.axis])
    if (p.term) reasons.push('Matched artwork detail · ' + p.term)
    if (p.reason)
      reasons.push((p.score >= 0 ? 'Feedback favors ' : 'Feedback lowers the rank of ') + p.reason + '.')
    const near = items.find((o) => o.id === p.neighbor)
    if (near && p.similarity > 0) reasons.push('Visually close to “' + near.title + '”.')
    if (p.reduced) reasons.push('Some visual or metadata signals lowered its rank.')
    if (p.visual)
      reasons.push(
        'The local visual index compared this thumbnail with other pictures. These matches are estimates.',
      )
    if (!p.visual && !p.reason && !p.term && p.axis == null)
      reasons.push('No detailed match yet. Refreshing rotates available works.')
  }
  show(
    'Why this picture?',
    '<h3>' +
      esc(x.title) +
      '</h3>' +
      reasons.map((v) => '<p>' + esc(v) + '</p>').join('') +
      '<p>Refresh mixes personal matches, visual discoveries and experiments. Hidden and duplicate works can change the mix.</p>',
  )
}
function exclusions() {
  let body = ''
  for (const [key, title] of [
    ['mutedArtists', 'Artists'],
    ['mutedCharacters', 'Characters'],
    ['notInterested', 'Not interested'],
  ]) {
    if (!s[key].length) continue
    body +=
      '<h3>' +
      title +
      '</h3>' +
      s[key]
        .map((v, i) => {
          const name =
            key === 'notInterested' ? items.find((x) => x.id === v)?.title || 'Unavailable picture' : v
          return (
            '<div class="exclusion"><span>' +
            esc(name) +
            '</span>' +
            btn(
              'unmute',
              '',
              'Restore',
              'command',
              '',
              true,
              'data-field="' + key + '" data-index="' + i + '"',
            ) +
            '</div>'
          )
        })
        .join('')
  }
  show('Manage exclusions', body || '<p>No exclusions in For you.</p>')
}

function discover() {
  const engines = {
    Pinterest: 'https://www.pinterest.com/search/pins/?q=',
    X: 'https://x.com/search?f=media&q=',
    Bluesky: 'https://bsky.app/search?q=',
    pixiv: 'https://www.pixiv.net/en/tags/',
  }
  const languages = { en: 'English', ja: 'Japanese', ko: 'Korean', zh: 'Chinese' }
  const signals = s.personalize ? feedback() : {}
  const suggestions = discovery.suggestions(
    s.seed + discoverySeed++,
    s.personalize ? profile : null,
    items,
    { ...signals, offline: s.offline },
  )
  show(
    'Discover artwork',
    '<p>Try a search in your library or open it on an art site. Only the query you choose goes to that site.</p>' +
      suggestions
        .map(
          ({ lang, query, localQuery }) =>
            '<section class="discoveryQuery" data-local="' +
            esc(localQuery || query) +
            '"><label>' +
            languages[lang] +
            input('query-' + lang, query) +
            '</label>' +
            '<div class="links">' +
            textBtn('searchHere', 'Library', 'search') +
            (s.offline
              ? ''
              : Object.entries(engines)
                  .map(([title, url]) =>
                    btn('searchOnline', '', title, 'command', '', true, 'data-url="' + esc(url) + '"'),
                  )
                  .join('')) +
            '</div></section>',
        )
        .join('') +
      '<div class="links">' +
      textBtn('discover', 'New suggestions', 'refresh') +
      textBtn('files', 'Add artwork', 'add') +
      '</div>' +
      '<p>External results are unreviewed. Check the artist, permissions and adult character status before adding a picture.</p>',
    '',
    '',
    'wide',
  )
}

async function preferenceAction(action, el) {
  const x = current()
  switch (action) {
    case 'discover':
      return discover()
    case 'searchHere':
    case 'searchOnline': {
      const query = el.closest('.discoveryQuery').querySelector('input').value.trim()
      if (!query) return
      if (action === 'searchOnline') {
        if (s.offline) return
        return invoke(
          'url',
          el.dataset.url +
            encodeURIComponent(query) +
            (el.dataset.url.includes('pixiv.net') ? '/artworks' : ''),
        )
      }
      modal.close()
      go('home')
      const field = el.closest('.discoveryQuery').querySelector('input')
      s.query = field.value === field.defaultValue ? field.closest('.discoveryQuery').dataset.local : query
      render(0)
      return
    }
    case 'restoreWeights':
      defaultsForProfile().forEach((value, i) => {
        $('axis' + i).value = value
        $('amount' + i).textContent = value
      })
      return
    case 'why':
      await training
      return whyPicture(x)
    case 'blocked':
      return exclusions()
    case 'unmute':
      s[el.dataset.field].splice(Number(el.dataset.index), 1)
      await learn()
      render(0)
      persist()
      return exclusions()
    case 'clearLearning':
      return show(
        'Reset recommendations?',
        '<p>This clears view signals and More or Less like this. Your current ratings, favorites and saves stay in their lists and stop influencing training until you change them. Your exclusions and starting weights stay in place.</p>',
        'Reset recommendations',
        async () => {
          s.engagement = {}
          s.hints = {}
          s.ignoredVotes = Object.keys(s.votes)
          s.ignoredSaves = [...s.saved]
          s.ignoredFavorites = [...s.favorites]
          previous = []
          await learn()
          render(0)
          notify('Recommendation history reset')
        },
      )
    case 'muteCharacter':
      return show(
        'Hide character',
        characterNames(x)
          .map((name) =>
            btn(
              'muteName',
              'tag',
              (s.mutedCharacters.includes(name) ? 'Unhide ' : 'Hide ') + name,
              'command',
              '',
              true,
              'data-name="' + esc(name) + '"',
            ),
          )
          .join(''),
        '',
        '',
        'menu',
      )
    case 'muteName':
      s.mutedCharacters = toggle(s.mutedCharacters, el.dataset.name)
      break
    case 'muteArtist':
      s.mutedArtists = toggle(s.mutedArtists, x.artist)
      break
    case 'uninterested':
      s.notInterested = toggle(s.notInterested, x.id)
      break
    case 'favorite':
      s.favorites = toggle(s.favorites, x.id)
      s.ignoredFavorites = (s.ignoredFavorites || []).filter((id) => id !== x.id)
      break
    case 'moreLike':
    case 'lessLike': {
      const value = action === 'moreLike' ? 1 : -1
      if (s.hints[x.id] === value) delete s.hints[x.id]
      else s.hints[x.id] = value
      break
    }
    default:
      return
  }
  modal.close()
  const hides = ['muteArtist', 'muteName', 'uninterested'].includes(action)
  if (viewing && (hides || s.page === 'favorites')) closeViewer()
  await learn()
  if (!viewing) render(s.scroll, true)
  persist()
  notify(
    hides
      ? 'For you updated · Manage exclusions in Settings'
      : action === 'favorite'
        ? s.favorites.includes(x.id)
          ? 'Added to favorites'
          : 'Removed from favorites'
        : 'Feedback updated · Refresh for new suggestions',
  )
}
