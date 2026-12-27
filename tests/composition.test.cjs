'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { feed, initial, recommendationLane, characterNames, safeRecommendation } = require('../ui/feed.js')

function fixture(n = 40) {
  return Array.from({ length: n }, (_, i) => ({
    id: 'work' + i,
    title: 'Rain ' + i,
    artist: 'Artist ' + i,
    fandom: 'Series ' + (i % 8),
    characters: 'Alex ' + i + ' & Kai ' + i,
    tags: ['rain'],
    mood: 'Gentle',
  }))
}
const ids = (rows) => rows.map((row) => row.id)

test('each full page of ten has seven personal picks, two visual matches and one experiment', () => {
  const rows = fixture(100)
  const predictions = Object.fromEntries(
    rows.map((x, i) => [
      x.id,
      {
        taste: (i % 5) / 5,
        score: Math.sin(i),
        novelty: i / 100,
        similarity: (i + 1) / 100,
      },
    ]),
  )
  const state = { ...initial(), seed: 23 }
  const first = feed(rows, state, predictions)
  assert.equal(new Set(ids(first)).size, 100)
  for (let i = 0; i < first.length; i += 10) {
    const lanes = first.slice(i, i + 10).map((x) => recommendationLane(x.id))
    assert.equal(lanes.filter((x) => x === 'personal').length, 7)
    assert.equal(lanes.filter((x) => x === 'similar').length, 2)
    assert.equal(lanes.filter((x) => x === 'experimental').length, 1)
  }
  assert.deepEqual(ids(first), ids(feed(rows, state, predictions)))
  assert.notDeepEqual(ids(first), ids(feed(rows, { ...state, seed: 24 }, predictions)))
})

test('real visual neighbors win similarity slots, with an honest fallback without a match', () => {
  const rows = fixture()
  const predictions = Object.fromEntries(
    rows.map((x, i) => [
      x.id,
      {
        score: i < 10 ? 1 : 0,
        similarity: i === 32 || i === 35 ? 0.97 : 0,
      },
    ]),
  )
  const first = feed(rows, initial(), predictions)
  const neighbors = first.slice(0, 10).filter((x) => recommendationLane(x.id) === 'similar')
  assert.deepEqual(ids(neighbors).sort(), ['work32', 'work35'])
  const noEvidence = feed(rows, initial())
  assert.ok(noEvidence.every((x) => recommendationLane(x.id) !== 'similar'))
})

test('personal filters apply even when sorting home by date or pausing learning, but lists stay accessible', () => {
  const rows = fixture(5)
  rows[1].characters = 'Jun, Akira & Ken'
  assert.deepEqual(characterNames(rows[1]), ['Jun', 'Akira', 'Ken'])
  const state = {
    ...initial(),
    mutedArtists: [' ARTIST 0 '],
    mutedCharacters: ['akira'],
    notInterested: ['work2'],
    saved: ids(rows),
    favorites: ['work1', 'work0'],
    collections: [{ id: 'album', ids: ['work2', 'work0'] }],
  }
  assert.deepEqual(ids(feed(rows, { ...state, sort: 'date', personalize: false })).sort(), [
    'work3',
    'work4',
  ])
  assert.deepEqual(ids(feed(rows, { ...state, page: 'all', sort: 'personal' })).sort(), ['work3', 'work4'])
  for (const [page, expected] of [
    ['saved', ids(rows)],
    ['favorites', state.favorites],
    ['album', state.collections[0].ids],
  ]) {
    assert.deepEqual(ids(feed(rows, { ...state, page })), expected)
    assert.deepEqual(ids(feed(rows, { ...state, page, sort: 'personal' })).sort(), [...expected].sort())
  }
  assert.equal(feed(rows, { ...state, page: 'all' }).length, 5)
  assert.equal(feed(rows, initial()).length, 5)
})

test('unsafe or uncertain mature metadata cannot enter a recommendation lane', () => {
  const blocked = [
    { mature: true },
    { rating: 'explicit', age: 'unknown' },
    { tags: ['nsfw', 'minor'], adult: true },
    { sexualized: true, age: 17 },
    { title: '[R-18] Illustration', age: 'ambiguous' },
    { tags: ['sexualized minor'] },
    { rating: 'mature', age: '17' },
    { explicit: true, ageAmbiguous: true, adult: true },
    { blocked: true },
    { adult: false, rating: 'explicit' },
  ]
  for (const item of blocked) assert.equal(safeRecommendation(item), false, JSON.stringify(item))
  for (const item of [
    { rating: 'mature', age: 20 },
    { tags: ['mature'], adult: true },
    { title: 'Holding hands' },
    { tags: ['non-explicit'] },
  ]) {
    assert.equal(safeRecommendation(item), true, JSON.stringify(item))
  }
  const input = [...blocked.map((x, i) => ({ ...x, id: 'b' + i })), ...fixture(2)]
  for (const personalize of [true, false]) {
    const output = feed(input, { ...initial(), personalize }, { work0: { eligible: false } })
    assert.deepEqual(ids(output), ['work1'])
  }
})

test('diversity favors different artists and characters when the fit is comparable', () => {
  const rows = fixture(80)
  for (const row of rows.slice(0, 50)) {
    row.artist = 'Same'
    row.characters = 'Same pair'
    row.fandom = 'One world'
  }
  const picks = feed(rows, initial()).slice(0, 10)
  assert.ok(new Set(picks.map((x) => x.artist)).size >= 7)
  assert.ok(new Set(picks.map((x) => x.characters)).size >= 7)
})

test('exact and mirrored versions are reduced without removing either from the library', () => {
  const rows = fixture()
  rows[0].sha256 = rows[1].sha256 = 'a'.repeat(64)
  rows[0].dhash = rows[1].dhash = 'aaaabbccddddeeff'
  rows[2].flip = 'aaaabbccddddeefe'
  rows[2].dhash = '9988776655443322'
  const result = feed(rows, initial())
  assert.equal(result.length, rows.length - 1)
  assert.equal(result.slice(0, 10).filter((x) => rows.slice(0, 3).includes(x)).length, 1)
  assert.equal(feed(rows, { ...initial(), page: 'all' }).length, rows.length)
})

test('prior works before any votes, explicit feedback outranks it, and refresh prioritizes new work', () => {
  const rows = fixture()
  const predictions = { work9: { taste: 1, score: 0 }, work7: { taste: -0.1, score: 0 } }
  assert.equal(feed(rows, initial(), predictions)[0].id, 'work9')
  predictions.work7.score = 5
  assert.equal(feed(rows, initial(), predictions)[0].id, 'work7')
  const state = { ...initial(), seed: 5, hints: { work7: -1 } }
  const first = feed(rows, state, predictions)
  assert.equal(first.at(-1).id, 'work7')
  const excluded = ids(first.slice(0, 10))
  const next = feed(rows, { ...state, seed: 6 }, predictions, excluded)
  assert.ok(next.slice(0, 10).every((x) => !excluded.includes(x.id)))
})

test('reserve scarce similarity signals even if they also have the best personal fit', () => {
  const rows = fixture(10)
  const predictions = {
    work0: { score: 3, taste: 1, similarity: 0.95 },
    work1: { score: 3, taste: 1, similarity: 0.88 },
  }
  const list = feed(rows, initial(), predictions)
  assert.equal(list.filter((x) => recommendationLane(x.id) === 'similar').length, 2)
})

test('mature markers cannot override contradictory character ages', () => {
  for (const x of [
    { contentRating: 'M', age: 'unknown' },
    { rating: 'NSFW', adult: true, ages: [23, 16] },
    { age: 28, sexualized: true, tags: ['age-ambiguous'] },
    { tags: 'R18', adult: false },
    { mature: true, adult: true, ageGroup: 'teen' },
    { rating: 'explicit', adult: true, age: 17 },
  ])
    assert.equal(safeRecommendation(x), false, JSON.stringify(x))
  assert.equal(safeRecommendation({ rating: 'M', ages: [19, 24] }), true)
  assert.equal(safeRecommendation({ rating: 'G', title: 'A minor chord' }), true)
})

test('one post can contain several works; repeated entries use the image index', () => {
  const rows = fixture(5)
  rows.forEach((x, i) => {
    x.uri = 'at://example/post'
    x.imageIndex = i
  })
  rows[4].imageIndex = 2
  assert.equal(feed(rows, initial()).length, 4)
  assert.equal(feed(rows, { ...initial(), page: 'all' }).length, 5)
})

test('translated search combines metadata filters, offline and user lists', () => {
  const rows = fixture(6)
  rows[0].remote = true
  rows[1].mood = 'Quiet'
  const state = {
    ...initial(),
    offline: true,
    query: '雨',
    filter: { mood: 'Gentle' },
    hidden: ['work2'],
    saved: ids(rows),
    page: 'saved',
  }
  assert.deepEqual(ids(feed(rows, state)), ['work3', 'work4', 'work5'])
  assert.deepEqual(ids(feed(rows, { ...state, page: 'hidden' })), ['work2'])
})

test('changing a cached fingerprint invalidates previously similar pairs', () => {
  const rows = fixture(20)
  rows[0].dhash = 'aadcdedd332109a1'
  rows[1].dhash = 'aadcdedd332109a2'
  const rank = () => feed(rows, initial()).findIndex((x) => x.id === 'work1')
  assert.equal(rank(), 19)
  assert.equal(rank(), 19)
  rows[1].dhash = '1122334455667788'
  assert.equal(rank(), 1)
})

test('prior preferences without discovery keys remain usable', () => {
  const state = initial()
  for (const field of [
    'notInterested',
    'mutedCharacters',
    'mutedArtists',
    'favorites',
    'hints',
    'trackViews',
  ])
    delete state[field]
  assert.equal(feed(fixture(5), state).length, 5)
})

test('preference matches combine with metadata filters and pause with personalization', () => {
  const rows = fixture(4)
  rows[2].mood = 'Serious'
  const predictions = { work0: { matches: [0, 3] }, work1: { matches: [2] }, work2: { matches: [0] } }
  const state = { ...initial(), sort: 'title', filter: { matchAxis: '0', mood: 'Gentle' } }
  assert.deepEqual(ids(feed(rows, state, predictions)), ['work0'])
  state.filter.matchAxis = '2'
  assert.deepEqual(ids(feed(rows, state, predictions)), ['work1'])
  state.personalize = false
  assert.deepEqual(ids(feed(rows, state, predictions)), ['work0', 'work1', 'work3'])
})
test('unreviewed local imports remain in My submissions until reviewed for recommendations', () => {
  const item = { id: 'private', curated: false, path: 'local.jpg' }
  assert.deepEqual(feed([item], initial()), [])
  assert.equal(feed([item], { ...initial(), page: 'mine' }).length, 1)
  item.contentReview = 'Nonsexual'
  assert.equal(safeRecommendation(item), true)
  item.tags = ['mature']
  assert.equal(safeRecommendation(item), false)
  item.contentReview = 'Mature · adults only'
  assert.equal(safeRecommendation(item), true)
  item.ageAmbiguous = true
  assert.equal(safeRecommendation(item), false)
})
