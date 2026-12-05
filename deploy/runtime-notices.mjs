import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root))
const readJson = path => JSON.parse(read(path).toString('utf8'))
const { packages } = readJson('package-lock.json')
const approved = readJson('deploy/runtime-license-review.json')

function requireReview(message) {
  throw new Error(message + ' Review LICENSE_AUDIT.md before updating the runtime license inventory.')
}

const notices = ['DesignDesk production npm notices', 'Original license and notice files for the bundled runtime packages.']
const runtimePaths = Object.keys(packages).filter(path => path && !packages[path].dev).sort()
if (Object.keys(approved).sort().join('\n') !== runtimePaths.join('\n')) {
  requireReview('The production dependency set differs from the approved inventory.')
}

for (const [path, locked] of Object.entries(packages)) {
  if (!path) continue
  const installedPath = path + '/package.json'
  if (locked.dev) {
    if (existsSync(new URL(installedPath, root))) requireReview('A development package is bundled at ' + path + '.')
    continue
  }
  const installed = readJson(installedPath)
  const entry = approved[path]
  if (installed.version !== locked.version || entry.version !== locked.version ||
      installed.license !== locked.license || entry.license !== locked.license) {
    requireReview('The installed version or license changed for ' + path + '.')
  }

  const files = readdirSync(new URL(path + '/', root)).filter(name => /^(license|unlicense|copying|notice)([.-]|$)/i.test(name)).sort()
  if (files.length === 0 || files.join('\n') !== Object.keys(entry.notices).sort().join('\n')) {
    requireReview('The license or notice files changed for ' + path + '.')
  }
  for (const file of files) {
    const contents = read(path + '/' + file)
    if (createHash('sha256').update(contents).digest('hex') !== entry.notices[file]) {
      requireReview('The reviewed text changed in ' + path + '/' + file + '.')
    }
    notices.push('-- ' + installed.name + '@' + installed.version + ' (' + installed.license + ') / ' + file + ' --',
      contents.toString('utf8'))
  }
}

writeFileSync(new URL('dist/THIRD_PARTY_NOTICES.txt', root), notices.join('\n\n') + '\n')
console.log('Verified and collected runtime notices for ' + runtimePaths.length + ' packages.')
