'use strict'
const { execFileSync } = require('node:child_process')
module.exports = (items, feedback, runs = 1) =>
  JSON.parse(
    execFileSync('cargo', ['run', '--quiet', '--release', '--locked', '--example', 'rank'], {
      cwd: require('node:path').resolve(__dirname, '..'),
      input: JSON.stringify({ items, feedback, runs }),
      encoding: 'utf8',
    }),
  )
