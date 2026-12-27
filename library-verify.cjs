'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { createRemote } = require('./library-remote.cjs')

async function verify() {
  const home = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share')
  const root = process.argv[2] || path.join(home, 'yaoigram')
  const destination = path.join(__dirname, 'reports', 'remote.json')
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
  const local = JSON.parse(await fs.readFile(path.join(root, 'library.json'), 'utf8'))
  const remote = createRemote(root)
  const result = await remote.report(local.items)
  const temporary = destination + '.' + process.pid
  await fs.writeFile(temporary, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  await fs.rename(temporary, destination)
  console.log(JSON.stringify(result, null, 2))
}

verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
