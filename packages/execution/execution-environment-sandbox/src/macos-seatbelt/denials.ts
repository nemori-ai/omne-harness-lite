import { spawn, type ChildProcess } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ConfinementReport, DeniedAct } from '@omne-harness/execution-environment-contract'
import { areaOf, holds, type Area } from '../rules.ts'

export type Denied = ConfinementReport['denied']
type Heard = Readonly<{ mark: string; act: DeniedAct }>

const NAMES = '/private/var/run/mDNSResponder'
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

/** As many programs look for their settings. Anywhere else it was named, often to be written: the system tells no more of that. */
const isOnTheWayUp = (path: string, areas: readonly Area[]) =>
  areas.some(({ path: at, as }) => (as === 'write' || as === 'read') && holds(dirname(path), at))

/** What is told of a place out of sight: that it is, never what is in it, and nothing where nothing is. */
async function toldOf(act: DeniedAct, areas: readonly Area[]): Promise<DeniedAct | undefined> {
  if (act.doing !== 'read') return act
  const area = areaOf(areas, act.path)
  if (area?.as === 'refused') return { doing: 'read', path: area.path, secret: true }
  if (area?.as === 'absent')
    return (await isThere(area.path)) ? { doing: 'read', path: area.path, secret: true } : undefined
  const isTold =
    area?.as !== 'outside' ||
    (await isThere(act.path)) ||
    (!isOnTheWayUp(act.path, areas) && (await isThere(dirname(act.path))))
  return isTold ? act : undefined
}

const LATE_MS = 250
const LOOKED_MS = 25
const KEPT = 500
const AGAIN_MS = 10_000

export interface Denials {
  isHeard(): boolean
  follow(
    mark: string,
    areas: readonly Area[],
  ): Readonly<{ denied(failed: boolean): Promise<Denied>; forget(): void }>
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
    const now =
      /* wall-clock: operation-timing -- since the log was last asked for */ performance.now()
    if (isClosed || child !== undefined || now - began < AGAIN_MS) return
    began = now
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
    made.once('error', over)
    made.stdout?.once('close', over)
    made.stdin?.on('error', () => undefined)
  }
  begin()

  return {
    isHeard: () => isHeard,
    follow(mark, areas) {
      begin()
      const acts = new Map<string, DeniedAct>()
      met.set(mark, acts)
      const denied = async (failed: boolean): Promise<Denied> => {
        for (let waited = 0; failed && acts.size === 0 && waited < LATE_MS; waited += LOOKED_MS)
          await sleep(LOOKED_MS)
        if (failed) await sleep(LOOKED_MS)
        if (!isHeard || (failed && acts.size === 0)) return { kind: 'not-observed' }
        const taken = [...acts.values()]
        acts.clear()
        const told = await Promise.all(taken.map(act => toldOf(act, areas)))
        const each = new Map(told.flatMap(act => (act ? [[JSON.stringify(act), act]] : [])))
        return { kind: 'seen', what: [...each.values()] }
      }
      return { denied, forget: () => void met.delete(mark) }
    },
    close() {
      isClosed = true
      child?.stdin?.end()
    },
  }
}

/** Nobody tells `log` that whoever started it is gone, so a shell waits beside it for its own input to end. */
const UNTIL_LEFT = '"$@" & exec >&-; read -r _; kill $!'

const logStream = (prefix: string) =>
  spawn(
    '/bin/sh',
    [
      '-c',
      UNTIL_LEFT,
      'sh',
      '/usr/bin/log',
      'stream',
      '--style',
      'ndjson',
      '--predicate',
      `sender == "Sandbox" AND eventMessage CONTAINS "${prefix}"`,
    ],
    { env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
  )
