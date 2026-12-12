import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { perf } from '@omne-harness/perf-harness'
import { cachePageCommand } from './cache-page.ts'
import { cacheStatsCommand } from './cache-stats-command.ts'
import { ROOT, settingOf } from './setting.ts'
import { SUITES } from './suites.ts'

const HEAVY = new Set(['run', 'compare', 'profile'])

const given = process.argv.slice(2)
const args = given[0] === '--' ? given.slice(1) : given

if (HEAVY.has(args[0] ?? '') && !process.env['OMNE_TEST_SLOT_HELD']) {
  const queued = spawnSync(
    process.execPath,
    [
      join(ROOT, 'scripts', 'with-test-slot.mjs'),
      process.execPath,
      ...process.execArgv,
      process.argv[1] ?? '',
      ...args,
    ],
    { stdio: 'inherit' },
  )
  process.exitCode = queued.status ?? 2
} else {
  const io = {
    out: (line: string) => void process.stdout.write(`${line}\n`),
    err: (line: string) => void process.stderr.write(`${line}\n`),
  }
  const setting = settingOf(ROOT, SUITES)
  const references = join(ROOT, 'benchmarks', 'references')
  // The page and the statistics of the cache suite are this package's own: the facility knows no suite.
  process.exitCode =
    args[0] === 'cache-page'
      ? cachePageCommand(args.slice(1), io)
      : args[0] === 'cache-stats'
        ? cacheStatsCommand(args.slice(1), io, references)
        : await perf(args, setting, io)
}
