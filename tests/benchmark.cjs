'use strict'
const { feed, initial } = require('../ui/feed.js')
const train = require('./model.cjs')
const { performance } = require('node:perf_hooks')
const { createHash } = require('node:crypto')
const rows = Array.from({ length: 500 }, (_, i) => ({
  id: createHash('sha256')
    .update('fixture' + i)
    .digest('hex'),
  artist: 'Artist ' + (i % 131),
  fandom: 'Series ' + (i % 28),
  tags: ['night', 'city', 'rain', 'flower', 'water', 'spring'].slice(i % 4),
  mood: 'Mood ' + (i % 6),
  orientation: ['Portrait', 'Square', 'Landscape'][i % 3],
  title: 'Test picture ' + i,
}))
const s = initial()
for (let i = 0; i < 100; i++) s.votes[rows[i].id] = i % 4 ? 1 : -1
s.recent = rows.slice(0, 80).map((r) => r.id)
const { predictions, trainMedianMs, trainP95Ms } = train(rows, s, 101)
for (let i = 0; i < 35; i++) feed(rows, s, predictions)
const timings = []
for (let i = 0; i < 201; i++) {
  s.seed = i + 1
  const start = performance.now()
  const result = feed(rows, s, predictions)
  timings.push(performance.now() - start)
  if (result.length !== 500) throw Error('Unexpected feed size')
}
timings.sort((a, b) => a - b)
console.log(
  JSON.stringify({
    unit: 'ms',
    runs: timings.length,
    median: timings[100],
    p95: timings[190],
    trainMedianMs,
    trainP95Ms,
    engine: process.version,
  }),
)

// Balanced marginals make the interaction task impossible to solve with tag counts alone.
const holdout = Array.from({ length: 80 }, (_, i) => ({
  id: 'item' + i,
  artist: 'item' + i,
  mood: ['quiet', 'lively'][i % 2],
  tags: [['winter', 'summer'][Math.floor(i / 2) % 2]],
}))
for (const [caseName, likes] of [
  ['mood', (i) => i % 2 === 0],
  ['mood and season', (i) => [0, 3].includes(i % 4)],
]) {
  const state = initial()
  for (let i = 0; i < 40; i++) state.votes[holdout[i].id] = likes(i) ? 1 : -1
  const { predictions } = train(holdout, state)
  const precision = (rank) => {
    let correct = 0
    for (let seed = 1; seed <= 50; seed++) {
      const picks = rank(holdout, { ...state, seed }, predictions)
        .filter((x) => !state.votes[x.id])
        .slice(0, 10)
      correct += picks.filter((x) => likes(Number(x.id.slice(4)))).length
    }
    return correct / 500
  }
  const prior = process.argv[2] ? require(require('node:path').resolve(process.argv[2])).feed : null
  console.log(
    JSON.stringify({
      synthetic: caseName,
      precisionAt10: precision(feed),
      previous: prior && precision(prior),
    }),
  )
}
