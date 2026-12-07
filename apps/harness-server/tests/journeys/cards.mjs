// Cards and permission modes as a person handles them with the CLI.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './lib.mjs'

const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Puts a session in the mode where gates ask a person: auto_permission, at the revision read. */
export function askingMode(d, name) {
  const session = d.read(`${name}.id`).trim()
  const read = json(d.omne(['read-permission-mode', '--session', session]).stdout)?.body
  const changed = d.omne([
    'change-permission-mode',
    '--session',
    session,
    '--mode',
    'auto_permission',
    '--expected-revision',
    String(read?.revision ?? ''),
  ])
  d.step(
    `会话 ${name} 改成 auto_permission：退出 ${String(changed.status)}（之前 ${String(read?.mode)}）`,
  )
  return changed.status === 0
}

/** The pending cards of a session, as `list-cards` answers them. */
export function pendingCards(d, name) {
  const session = d.read(`${name}.id`).trim()
  return json(d.omne(['list-cards', '--session', session]).stdout)?.body?.items ?? []
}

/** Answers a card as the person does. */
export function reply(d, card, option, id) {
  const done = d.omne([
    'submit-reply',
    '--request',
    card.ref.request.requestId,
    '--card',
    card.ref.cardId,
    '--revision',
    String(card.revision),
    '--option',
    option,
    '--reply-id',
    id,
  ])
  d.step(`答卡 ${option}：退出 ${String(done.status)}`)
  return done.status === 0
}

/** Waits until the session has `count` ended runs, answering nothing; for after a reply. */
export async function ended(d, name, count, minutes = 8) {
  const until = Date.now() + minutes * 60_000
  while (Date.now() < until) {
    const history = d.history(name)
    if ((history.match(/^#\d+ run\.terminal:/gmu) ?? []).length >= count) return true
    await sleep(5000)
  }
  return false
}

/** The last thing the assistant said in a session. */
export function lastSaid(d, name) {
  const said = d
    .history(name)
    .split(/^#\d+ /mu)
    .filter(part => part.startsWith('message.assistant: ') && !part.includes('[tool call'))
  return (said.at(-1) ?? '')
    .replace('message.assistant: ', '')
    .replace(/\[reasoning_state\]\s*$/u, '')
    .trim()
}

/** The CLI as another person whose CLI home is `home`. */
export function omneAs(d, home, args) {
  return spawnSync(process.execPath, [d.cliBin(), ...args], {
    env: { ...d.env(), OMNE_HOME: home },
    cwd: d.dir,
    encoding: 'utf8',
  })
}

export const tenantOfHome = home => {
  const state = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8'))
  return state.tenantId
}
