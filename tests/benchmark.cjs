'use strict'
const { feed, initial } = require('../ui/feed.js')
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
for (let i = 0; i < 35; i++) feed(rows, s)
const timings = []
for (let i = 0; i < 201; i++) {
  s.seed = i + 1
  const start = performance.now()
  const result = feed(rows, s)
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
    engine: process.version,
  }),
)
