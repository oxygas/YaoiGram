'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { matches, suggestions } = require('../ui/discovery.js')

function profile() {
  return {
    weights: [20, 20, 20, 20, 10, 10],
    aliases: [['Violet Lake', '紫の湖', '紫湖', '보라 호수', 'Murasaki no Mizuumi']],
    concepts: [
      {
        key: 'bloom',
        terms: ['cherry blossom', 'flowering cherry', 'sakura'],
        queries: ['cherry blossom', '桜', '벚꽃', '樱花'],
        weights: [1, 0, 0, 0, 0, 0],
      },
      {
        key: 'trail',
        terms: ['hiking trail', 'footpath'],
        queries: ['trail', '山道', '등산로', '山路'],
        weights: [0, 1, 0, 0, 0, 0],
      },
    ],
  }
}

test('ordinary partial terms must each appear in searchable metadata', () => {
  const item = {
    artist: 'TÉST',
    username: '@handle',
    characters: 'Delta',
    tags: ['seaside'],
    mood: 'Restful',
  }
  assert.equal(matches(item, '  TＥST   SEA hand  rest  del   '), true)
  assert.equal(matches(item, 'sea river'), false)
  assert.equal(matches(item, '  '), true)
  assert.equal(matches({ path: 'hidden' }, 'hidden'), false)
  assert.equal(matches({}, '.*'), false)
})

test('multilingual phrases expand in both directions and preserve other constraints', () => {
  const taste = profile()
  const item = { title: 'Cherry blossom', characters: 'Violet Lake', mood: 'Calm' }
  for (const query of [
    '樱花 紫湖',
    '紫湖樱花',
    '桜 보라 호수',
    '벚꽃 Violet',
    'sakura murasaki no mizuumi cal',
    '紫の湖 桜',
  ])
    assert.equal(matches(item, query, taste), true, query)
  assert.equal(matches(item, '桜 紫湖 storm', taste), false)
  assert.equal(matches(item, '紫湖樱花海', taste), false)
  assert.equal(matches({ tags: ['벚꽃'] }, 'flowering cherry', taste), true)
  assert.equal(matches(item, '樱花'), false)
  assert.equal(matches({ tags: ['autumn'] }, '가을'), true)
})

test('metadata changes invalidate the index and another profile cannot inherit old aliases', () => {
  const item = { tags: ['footpath'] }
  const taste = profile()
  assert.ok(matches(item, '山道', taste))
  item.tags[0] = 'sakura'
  assert.ok(!matches(item, '山道', taste))
  assert.ok(matches(item, '桜', taste))
  assert.ok(!matches(item, '桜', { concepts: [] }))
})

test('source suggestions rotate in four languages without quoting artists or fandoms', () => {
  const p = profile()
  const items = [{ id: '1', tags: ['sakura'], artist: 'private', fandom: 'private', title: 'private' }]
  const signals = { votes: { 1: 1 } }
  const first = suggestions(1, p, items, signals)
  assert.deepEqual(
    first.map((row) => row.lang),
    ['en', 'ja', 'ko', 'zh'],
  )
  assert.deepEqual(first, suggestions(1, p, items, signals))
  assert.notDeepEqual(first, suggestions(2, p, items, signals))
  assert.ok(first.every(({ query }, i) => p.concepts.some((c) => query.includes(c.queries[i]))))
  assert.doesNotMatch(JSON.stringify(first), /private|violet|undefined/i)
  assert.ok(suggestions(1).every(({ query }) => query.trim().length > 4))
})

test('positive and negative signals change the selection across a fixed set of seeds', () => {
  const p = profile()
  const items = [
    { id: 'a', tags: ['樱花'] },
    { id: 'b', tags: ['trail'] },
  ]
  function frequency(vote) {
    let count = 0
    for (let seed = 0; seed < 64; seed++) {
      const result = suggestions(seed, p, items, { votes: { a: vote } })
      if (result[0].query.includes('cherry blossom')) count++
    }
    return count
  }
  assert.ok(frequency(1) > frequency(0))
  assert.ok(frequency(0) > frequency(-1))
  assert.deepEqual(
    suggestions(2, p, items, { personalize: false, votes: { a: 1 } }),
    suggestions(2, null, items),
  )
})

test('the library portion is translated and searchable even when the external query explores a new topic', () => {
  const p = profile()
  const item = { id: 's', title: 'Cherry blossom' }
  const items = [item, { id: 't', tags: ['trail'], remote: true }]
  for (const options of [{ offline: true }, { hidden: ['t'] }, { notInterested: ['t'] }]) {
    const rows = suggestions(12, p, items, options)
    assert.ok(
      rows.every(({ query, localQuery }) => query.includes(localQuery) && matches(item, localQuery, p)),
    )
  }
})

test('feedback excludes hidden items and ignores view duration in private mode', () => {
  const p = profile()
  const items = [
    { id: 'a', tags: ['trail'] },
    { id: 'b', tags: ['sakura'] },
  ]
  const view = {
    engagement: { a: { seconds: 300, visits: 4, full: true } },
    trackViews: true,
    private: true,
  }
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(suggestions(i, p, items, view), suggestions(i, p, items))
    assert.deepEqual(
      suggestions(i, p, items, { hidden: ['a'], favorites: ['a'] }),
      suggestions(i, p, items.slice(1)),
    )
  }
})
