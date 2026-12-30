// In the guest: the agent that has nothing but hands on the desktop, whoever makes them. It is told what the agent of a
// person who chose none is told; only the tools differ, so that two sorts of hands are compared and nothing else.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const PORT = 4399
const NAME = 'desk-hand'
/** With the words of their maker, which are read by `Skills`; the others tell theirs themselves. */
const OWN = [
  { category: 'tool', name: 'Computer', resident: true },
  { category: 'tool', name: 'Skills', resident: true },
  { category: 'skill', name: 'computer-use', resident: true },
]

const must = (d, argv) => {
  const done = d.omne(argv)
  if (done.status !== 0)
    throw new Error(`omne ${argv.join(' ')}: ${done.stdout.slice(-400)}${done.stderr}`)
}

async function bridged(d, { name, command }) {
  const out = openSync(d.file('hands.log'), 'a')
  const at = [join(import.meta.dirname, 'bridge.mjs'), String(PORT), ...command]
  spawn(process.execPath, at, {
    stdio: ['ignore', out, out],
    env: { ...process.env, NODE_OPTIONS: '', BENCH_KEPT: d.file('kept') },
  })
  const isUp = () => readFileSync(d.file('hands.log'), 'utf8').includes('ready')
  for (let left = 60; left > 0 && !isUp(); left -= 1) await sleep(500)
  const data = JSON.stringify({ name, transport: 'streamable-http', auth: 'none' })
  must(d, ['asset', 'create', `mcp:${name}`, '--data', data])
  const target = JSON.stringify(`http://127.0.0.1:${PORT}/mcp`)
  must(d, ['setting', 'set', `mcp:${name}`, 'target', '--value', target])
  must(d, ['mcp', 'refresh', name])
}

/** `hands`: 'own', or { name, command } of a server of tools. Answers the name of the definition. */
export async function agentWith(hands, { d, install, model }) {
  if (hands !== 'own') await bridged(d, hands)
  const usual = join(
    install,
    'server/node_modules/@omne-harness/general-purpose-plugin/agents/general-purpose/AGENT.md',
  )
  if (!existsSync(usual)) throw new Error(`no agent at ${usual}`)
  const [, words] = /^---\n[\s\S]*?\n---\n([\s\S]*)$/u.exec(readFileSync(usual, 'utf8')) ?? []
  const fields = {
    name: NAME,
    type: 'master',
    summary: 'Works in the applications of this machine with the hands it was given.',
    attributes: ['model'],
    defaultLoop: 'default',
    defaultModel: { name: model },
    references: hands === 'own' ? OWN : [{ category: 'mcp', name: hands.name, resident: true }],
  }
  const dir = d.file(`agents/${NAME}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENT.md'), `---\n${JSON.stringify(fields, null, 2)}\n---\n${words}`)
  must(d, ['asset', 'create', `AgentDefinition:${NAME}`, '--dir', dir])
  return NAME
}
