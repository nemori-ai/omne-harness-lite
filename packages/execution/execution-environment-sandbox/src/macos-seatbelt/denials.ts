import { spawn, type ChildProcess } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import type { ConfinementReport, DeniedAct } from '@omne-harness/execution-environment-contract'
import { areaOf, type Area } from '../rules.ts'

export type Denied = ConfinementReport['denied']
type Heard = Readonly<{ mark: string; act: DeniedAct }>

const NAMES = '/private/var/run/mDNSResponder'
/** What a person would name of the services of the system; every program looks up many others and does without. */
const SERVICES: readonly (readonly [RegExp, string])[] = [
  [/^com\.apple\.SecurityServer$/u, 'the keychain'],
  [/^com\.apple\.pasteboard/u, 'the clipboard'],
  [/^com\.apple\.(?:hiservices|windowserver|dock\.server)/u, 'the other apps on the screen'],
]

function actOf(operation: string, target: string): DeniedAct | undefined {
  if (operation.startsWith('network-')) {
    const [, port] = /^remote:.*:(\d+)$/u.exec(target) ?? []
    if (port !== undefined) return { doing: 'connect', to: `*:${port}` }
    if (target === NAMES) return { doing: 'connect', to: '*:53' }
    return target.startsWith('/') ? { doing: 'socket', path: target } : undefined
  }
  if (operation === 'mach-lookup') {
    const found = SERVICES.find(([name]) => name.test(target))
    return found && { doing: 'service', name: found[1] }
  }
  if (!target.startsWith('/')) return undefined
  if (/^file-(?:read|test-existence)/u.test(operation)) return { doing: 'read', path: target }
  return operation.includes('file-write') ? { doing: 'write', path: target } : undefined
}

/** One entry of the log. The mark is its last line: a name of a file may hold a line break, and must not pass for one. */
export function heardIn(line: string): Heard | undefined {
  if (!line.startsWith('{')) return undefined
  let told: unknown
  try {
    told = Reflect.get(JSON.parse(line) as object, 'eventMessage')
  } catch {
    return undefined
  }
  if (typeof told !== 'string') return undefined
  const cut = told.lastIndexOf('\n')
  const [mark, why] = told.slice(cut + 1).split('/')
  const said =
    /^(?:\d+ duplicate reports? for )?Sandbox: .+?\(\d+\) deny\(\d+\) (\S+) ?([\s\S]*)$/u.exec(
      told.slice(0, Math.max(0, cut)),
    )
  if (said === null || !mark) return undefined
  const act = actOf(said[1]!, said[2]!)
  if (act === undefined) return undefined
  const isPort = why === 'port' && act.doing === 'connect'
  return { mark, act: isPort ? { ...act, to: act.to.replace('*', 'localhost') } : act }
}

const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  )

/** What is told of a place out of sight: that it is, never what is in it, and nothing where nothing is. */
async function toldOf(act: DeniedAct, areas: readonly Area[]): Promise<DeniedAct | undefined> {
  if (act.doing !== 'read') return act
  const area = areaOf(areas, act.path)
  if (area?.as === 'refused') return { doing: 'read', path: area.path }
  if (area?.as === 'absent')
    return (await isThere(area.path)) ? { doing: 'read', path: area.path } : undefined
  return area?.as !== 'outside' || (await isThere(act.path)) ? act : undefined
}

/** The last ones are on their way when the program is over already. */
const LATE_MS = 30
const KEPT = 500
const FOLLOWED = 1024
const AGAIN_MS = 10_000

export interface Denials {
  /** Until something was heard at all, this machine is one that does not tell. */
  isHeard(): boolean
  /** What is told from now on of the sandbox with this mark. */
  follow(mark: string, areas: readonly Area[]): (failed: boolean) => Promise<Denied>
  close(): void
}

/** Listens to what the system logs of the sandboxes whose marks begin so. It drops some when there are many at once, and
 *  does not say that it did; some machines tell nobody but an administrator. */
export function createDenials(
  prefix: string,
  start: (prefix: string) => ChildProcess = logStream,
): Denials {
  const met = new Map<string, Map<string, DeniedAct>>()
  let child: ChildProcess | undefined
  let isHeard = false
  let isClosed = false
  let began = Number.NEGATIVE_INFINITY

  function begin() {
    if (isClosed || child !== undefined || performance.now() - began < AGAIN_MS) return
    began = performance.now()
    const made = start(prefix)
    child = made
    let rest = ''
    made.stdout?.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        const heard = heardIn(line)
        if (heard === undefined) continue
        isHeard = true
        const acts = met.get(heard.mark)
        if (acts !== undefined && acts.size < KEPT) acts.set(JSON.stringify(heard.act), heard.act)
      }
    })
    const over = () => {
      if (child !== made) return
      child = undefined
      isHeard = false
    }
    made.once('error', over).once('exit', over)
  }
  begin()

  return {
    isHeard: () => isHeard,
    follow(mark, areas) {
      begin()
      const acts = new Map<string, DeniedAct>()
      const listen = () => {
        met.delete(mark)
        met.set(mark, acts)
        const oldest = met.size > FOLLOWED ? met.keys().next().value : undefined
        if (oldest !== undefined) met.delete(oldest)
      }
      listen()
      return async failed => {
        if (failed) await new Promise(settle => setTimeout(settle, LATE_MS))
        if (!isHeard) return { kind: 'not-observed' }
        const taken = [...acts.values()]
        acts.clear()
        listen()
        const told = await Promise.all(taken.map(act => toldOf(act, areas)))
        const each = new Map(told.flatMap(act => (act ? [[JSON.stringify(act), act]] : [])))
        return { kind: 'seen', what: [...each.values()] }
      }
    },
    close() {
      isClosed = true
      child?.kill()
    },
  }
}

const logStream = (prefix: string) =>
  spawn(
    '/usr/bin/log',
    [
      'stream',
      '--style',
      'ndjson',
      '--predicate',
      `sender == "Sandbox" AND eventMessage CONTAINS "${prefix}"`,
    ],
    { env: {}, stdio: ['ignore', 'pipe', 'ignore'] },
  )
