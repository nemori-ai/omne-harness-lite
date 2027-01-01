// One deployment as a blind run has it (fenced shell, one worker), left running, for whoever writes a task or a
// checker and wants to see what the person's commands answer.
// usage: node explore.mjs up <run dir> --install <root>      prints the run directory and the address
//        node explore.mjs omne <run dir> <args...>            the CLI as the person of that run
//        node explore.mjs call <run dir> <protocol> <operation> [<json body>] [--plain]
//        node explore.mjs down <run dir>
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { benchDistribution, runTls } from './distribution.mjs'
import { fence } from './fence.mjs'
import { readGatewayKey } from './judge.mjs'

const TREE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const [verb, dir, ...rest] = process.argv.slice(2)
if (!['up', 'omne', 'call', 'down'].includes(verb) || dir === undefined) {
  console.error(
    'usage: node explore.mjs up|omne|call|down <run dir> ...; see the head of this file',
  )
  process.exit(2)
}
if (resolve(dir).startsWith(`${TREE}/`)) {
  console.error('explore.mjs: the run directory is inside a source tree')
  process.exit(2)
}
// `setup` records PATH, HOME and USER for the Shell tool: it gets what a person's machine gives, and no more.
const KEPT = new Set(['HOME', 'USER', 'TMPDIR', 'LANG'])
for (const name of Object.keys(process.env)) if (!KEPT.has(name)) delete process.env[name]
process.env.PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
process.env.L_TREE = TREE
const install = rest.includes('--install')
  ? resolve(rest[rest.indexOf('--install') + 1])
  : undefined
if (install !== undefined) process.env.L_INSTALL = install
const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const d = deployment(dir)

if (verb === 'up') {
  if (install === undefined) {
    console.error('explore.mjs up: --install is missing')
    process.exit(2)
  }
  const fenced = fence(d.dir, install)
  writeFileSync(d.file('serve.distribution.json'), JSON.stringify(benchDistribution(install, 1)))
  await d.up({
    key: readGatewayKey(),
    setup: ['--shell', fenced.shell],
    args: ['--distribution', d.file('serve.distribution.json')],
    waitMs: 300_000,
    serveEnv: { NODE_EXTRA_CA_CERTS: runTls(d.dir).ca },
  })
  console.log(`${d.dir}\n${d.origin()}\nworkspace ${fenced.workspace}`)
} else if (verb === 'omne') {
  const done = d.omne(rest)
  process.stdout.write(done.stdout)
  process.stderr.write(done.stderr)
  process.exit(done.status ?? 1)
} else if (verb === 'call') {
  const plain = rest.includes('--plain')
  const [protocol, operation, body = '{}'] = rest.filter(each => each !== '--plain')
  const got = await d.call(protocol, operation, JSON.parse(body), { plain })
  console.log(JSON.stringify(got.json ?? got, null, 1))
} else {
  const down = await d.down()
  if (down.gone === false) d.forceStop(down.pid)
  console.log(JSON.stringify(down))
}
process.exit(0)
