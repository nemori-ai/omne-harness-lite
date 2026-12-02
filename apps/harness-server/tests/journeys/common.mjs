// Steps the journeys share: publish a directory as an asset, read its effect, ask the agent.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { sleep } from './lib.mjs'
import { PLUGINS } from './plugins.mjs'

export async function ready(d) {
  if (d.read('port') === '') await d.up()
  else if (d.listener() === undefined) await d.serve()
}

/** Writes one fixture plugin of plugins.mjs as a directory under the run and answers the directory. */
export function writePlugin(d, name) {
  const dir = join(d.dir, 'plugins', name)
  rmSync(dir, { recursive: true, force: true })
  for (const [path, content] of Object.entries(PLUGINS[name])) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(
      join(dir, path),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    )
  }
  return dir
}

/** `omne asset create <category>:<name> --dir <dir>` as the tenant runs it. */
export function publishDir(d, category, name, dir) {
  const made = d.omne(['asset', 'create', `${category}:${name}`, '--dir', dir])
  d.step(`发布 ${category}:${name}：退出 ${String(made.status)}`)
  return made
}

export const publish = (d, name) => publishDir(d, 'plugin', name, writePlugin(d, name))

/** `omne asset show <category>:<name>`: what the tenant reads of one asset, effect included. */
export function show(d, category, name) {
  const done = d.omne(['asset', 'show', `${category}:${name}`])
  return `${done.stdout}${done.stderr}`
}

/** Waits until `show` says something other than the words in `pending`, or the time is up; answers the last text. */
export async function settled(
  d,
  category,
  name,
  seconds = 30,
  pending = /loading|正在装|not reported/u,
) {
  let last = ''
  for (let turn = 0; turn < seconds; turn += 1) {
    last = show(d, category, name)
    if (!pending.test(last)) return last
    await sleep(1000)
  }
  return last
}

export const plain = (d, protocol, operation, body = { say: 'hi' }) =>
  d.call(protocol, operation, body, { plain: true })

/** Asks the agent of this deployment one thing in a session of its own and answers what it said last. */
export async function askAgent(d, name, text, minutes = 8) {
  d.session(name)
  d.say(name, `只在这个工作目录里做：${text}`)
  const waited = await d.wait(name, 1, minutes)
  const said = d
    .history(name)
    .split(/^#\d+ /mu)
    .filter(part => part.startsWith('message.assistant: ') && !part.includes('[tool call'))
  return {
    waited,
    text: (said.at(-1) ?? '')
      .replace('message.assistant: ', '')
      .replace(/\[reasoning_state\]\s*$/u, '')
      .trim(),
  }
}

/** The tool calls a session made, by tool name with its command, in order. */
export function toolCalls(d, name) {
  const history = d.history(name)
  return [...history.matchAll(/"name":"([A-Za-z]+)"[^\n]*?"command":"([a-z-]+)"/gu)].map(
    ([, tool, command]) => `${tool} ${command}`,
  )
}

export const brief = reply => JSON.stringify(reply).slice(0, 300)
