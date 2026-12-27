'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createLibrary } = require('../library.cjs')
const root = path.join(
  process.env.XDG_DATA_HOME || path.join(require('node:os').homedir(), '.local/share'),
  'yaoigram',
)
const db = createLibrary(root)
async function run() {
  const files = [],
    online = []
  for (const dir of ['studio', 'portfolio']) {
    const folder = path.resolve('curation', dir)
    const catalog = path.join(folder, 'catalog.json')
    if (!fs.existsSync(catalog)) continue
    for (const x of JSON.parse(fs.readFileSync(catalog, 'utf8'))) {
      if (!x.artist || !x.evidence || !x.rights || !x.source) throw Error('Missing attribution ' + x.title)
      if (x.uri) online.push(x)
      else {
        let file = path.resolve(folder, x.file)
        if (file.endsWith('.jpx')) {
          const png = file + '.png'
          if (!fs.existsSync(png)) require('node:child_process').execFileSync('magick', [file, png])
          file = png
        }
        files.push({ ...x, file, curated: true })
      }
    }
  }
  const previous = path.join(root, 'remote.json')
  const history = new Map(
    fs.existsSync(previous)
      ? JSON.parse(fs.readFileSync(previous, 'utf8')).map((x) => [
          x.uri,
          x.added || fs.statSync(previous).mtime.toISOString(),
        ])
      : [],
  )
  const proofFile = path.resolve('curation', 'portfolio', 'verification.json')
  const proof = new Map(
    JSON.parse(fs.readFileSync(proofFile, 'utf8')).map((x) => [
      x.source,
      x.otherPost || x.sampledPortfolio?.[0],
    ]),
  )
  const result = await db.importFiles(files)
  if (result.errors.length || result.near.length) console.warn(result)
  const local = (await db.list()).filter((x) => x.curated).length
  if (local > 500 || local + online.length < 500) throw Error('Review the catalog counts before seeding')
  online.splice(500 - local)
  for (const x of online) {
    x.added = history.get(x.uri) || new Date().toISOString()
    if (proof.get(x.source) !== x.source) x.support = proof.get(x.source) || ''
  }
  console.log({ result, local: (await db.list()).length, online: online.length })
  if (online.length) {
    const tmp = path.join(root, 'remote.json.tmp')
    fs.writeFileSync(tmp, JSON.stringify(online), { mode: 0o600 })
    fs.renameSync(tmp, path.join(root, 'remote.json'))
  }
  fs.writeFileSync('reports/local.json', JSON.stringify(await db.report(), null, 2))
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
