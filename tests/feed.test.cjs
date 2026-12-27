const test = require('node:test')
const assert = require('node:assert/strict')
const { feed, initial, change } = require('../ui/feed.js')
const train = require('./model.cjs')
const works = ['sun', 'rain', 'moon', 'mist', 'snow', 'fog'].map((id, i) => ({
  id,
  title: id,
  tags: [i % 2 ? 'rainy' : 'clear'],
  mood: i % 2 ? 'calm' : 'bright',
  artist: i % 2 ? 'A' : 'B',
}))
test('likes and dislikes change unseen matches without changing bookmarks', () => {
  const s = initial()
  change(s, 'sun', 'save')
  change(s, 'sun', 'like')
  change(s, 'rain', 'dislike')
  assert.deepEqual(s.saved, ['sun'])
  const { predictions } = train(works, s)
  assert.ok(predictions.moon.score > 0 && predictions.mist.score < 0)
  assert.deepEqual(
    feed(works, s, predictions)
      .slice(0, 2)
      .map((x) => x.artist),
    ['B', 'B'],
  )
  assert.equal(feed(works, s, predictions).at(-1).id, 'rain')
  change(s, 'sun', 'dislike')
  assert.equal(s.votes.sun, -1)
  change(s, 'sun', 'dislike')
  assert.equal(s.votes.sun, undefined)
  assert.deepEqual(s.saved, ['sun'])
})
test('refresh remixes ties, keeps hidden art out, preserves saved and liked lists', () => {
  const s = initial()
  s.hidden = ['fog']
  const a = feed(works, s)
  s.seed++
  const b = feed(works, s)
  assert.notDeepEqual(a, b)
  assert.equal(b.length, 5)
  change(s, 'rain', 'save')
  change(s, 'sun', 'like')
  assert.deepEqual(
    feed(works, { ...s, page: 'saved' }).map((x) => x.id),
    ['rain'],
  )
  assert.deepEqual(
    feed(works, { ...s, page: 'liked' }).map((x) => x.id),
    ['sun'],
  )
  assert.equal(feed(works, { ...s, query: 'sun clear' }).length, 1)
})
test('refresh rotates the first batch and paused personalization ignores predictions', () => {
  const s = { ...initial(), seed: 2 }
  const predictions = { sun: { score: 2, novelty: 0 } }
  const next = feed(works, s, predictions, ['sun', 'rain'])
  assert.ok(!['rain', 'sun'].includes(next[0].id))
  assert.equal(feed(works, s, predictions)[0].id, 'sun')
  s.personalize = false
  assert.deepEqual(feed(works, s, predictions), feed(works, s))
})
