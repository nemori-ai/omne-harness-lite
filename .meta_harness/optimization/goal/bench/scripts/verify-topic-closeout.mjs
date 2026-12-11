import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const BENCH = resolve(import.meta.dirname, '..')
const TOPIC = resolve(BENCH, '..')
const ROUNDS = join(TOPIC, 'rounds')

function mustRun(label, cmd, args, cwd = BENCH) {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  if (res.status !== 0) {
    console.error(`FAIL ${label}:\n${res.stderr || res.stdout}`)
    process.exit(1)
  }
  console.log(`OK ${label}`)
}

const legacyLedger = new Set(
  JSON.parse(readFileSync(join(ROUNDS, 'ledger.json'), 'utf8')).map(e => e.name),
)
const missingEntries = readdirSync(ROUNDS, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => d.name)
  .filter(name => !legacyLedger.has(name) && !existsSync(join(ROUNDS, name, 'entry.json')))

if (missingEntries.length > 0) {
  console.error(`FAIL rounds missing entry.json: ${missingEntries.join(', ')}`)
  process.exit(1)
}
console.log('OK every round directory has ledger entry')

mustRun('manifest --check', process.execPath, ['manifest.mjs', '--check'])
mustRun('papers.mjs', process.execPath, ['papers.mjs'])
mustRun('papers --check', process.execPath, ['papers.mjs', '--check'])
mustRun('bench validate', process.execPath, [
  '--experimental-strip-types',
  'src/cli.ts',
  'validate',
])
mustRun('bench examine validate', process.execPath, [
  '--experimental-strip-types',
  'src/cli.ts',
  'examine',
  'validate',
])
mustRun('bench world validate', process.execPath, [
  '--experimental-strip-types',
  'src/cli.ts',
  'world',
  'validate',
])
mustRun('offline GL-18 compare', process.execPath, [
  '--experimental-strip-types',
  'src/cli.ts',
  'compare',
  '--name',
  'default-vs-baseline-heldout',
  '--config',
  'configs/final.json',
  '--offline',
])
console.log('ALL_CLOSEOUT_CHECKS_GREEN')
