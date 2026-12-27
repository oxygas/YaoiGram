'use strict'

const { readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')
const { createRemote } = require('../library-remote.cjs')
const { isVector } = require('./vision.cjs')

const root = path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), 'yaoigram')
const read = (name) => JSON.parse(readFileSync(path.join(root, name), 'utf8'))
const cache = read('vision.json')
const rows = [...read('library.json').items, ...createRemote(root).list()]
const embeddings = rows.map((row) => cache.items[row.id]?.vector)
if (Object.keys(cache.items).length !== rows.length || !embeddings.every(isVector)) {
  throw new Error('Run the indexer before testing the complete catalog.')
}
if (rows.length < 2) throw new Error('At least two images are needed.')

// Retrieve by pixels alone. Only then compare the holdout labels, excluding self matches.
const nearest = new Int32Array(rows.length)
const scores = new Float64Array(rows.length).fill(-Infinity)
for (const [i, a] of embeddings.entries()) {
  for (let j = 0; j < i; j++) {
    const b = embeddings[j]
    let dot = 0
    for (let k = 0; k < 512; k++) dot += a[k] * b[k]
    if (dot > scores[i]) {
      nearest[i] = j
      scores[i] = dot
    }
    if (dot > scores[j]) {
      nearest[j] = i
      scores[j] = dot
    }
  }
}
for (const field of ['fandom', 'mood']) {
  const labels = rows.map((row) => row[field]?.trim().toLowerCase())
  const counts = new Map()
  let known = 0,
    hits = 0
  for (const [i, label] of labels.entries()) {
    if (!label) continue
    known++
    counts.set(label, (counts.get(label) ?? 0) + 1)
    if (label === labels[nearest[i]]) hits++
  }
  let pairs = 0
  for (const count of counts.values()) pairs += count * (count - 1)
  if (known)
    console.log({ field, known, top1: hits / known, uniform: pairs / (known * (rows.length - 1)) })
}
