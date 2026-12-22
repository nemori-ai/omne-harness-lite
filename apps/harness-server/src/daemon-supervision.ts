import { rmSync } from 'node:fs'
import {
  startChild,
  stopChild,
  type Child,
  type ChildEnd,
  type ChildSetting,
} from './daemon-children.ts'
import { Liveness } from './daemon-liveness.ts'
import { STORAGE_RESTART_LIMIT, WORKER_RESTART_LIMIT } from './local/operator-defaults.ts'
import { rolePaths } from './local/platform-paths.ts'
import type { S0Record } from './run.ts'
import { labelOf, RestartLog, type ChildName } from './workers.ts'

export const socketOf = (stateRoot: string, name: ChildName): string =>
  name.slot === undefined
    ? rolePaths({ stateRoot, role: 'storage' }).socket
    : rolePaths({ stateRoot, role: 'worker', slot: name.slot - 1 }).socket

const QUIET_TICKS = 10

/** Waits for what a starting child says of itself, and gives it up once it stayed silent for the limit: how long
 *  its rows may take is the child's own deadline, which it reports before it leaves. */
function unlessSilent(limitMs: number) {
  const everyMs = limitMs / QUIET_TICKS
  const silence = new Liveness({ everyMs, unanswered: QUIET_TICKS }, () =>
    /* wall-clock: operation-timing -- the ticks that count how long a starting child stayed silent */ performance.now(),
  )
  silence.ready(0)
  return {
    heard: (): void => silence.answered(0),
    async until(ready: Promise<boolean>): Promise<boolean> {
      const given = Promise.withResolvers<boolean>()
      const ticking = setInterval(() => {
        if (silence.tick().length > 0) given.resolve(false)
      }, everyMs)
      try {
        return await Promise.race([ready, given.promise])
      } finally {
        clearInterval(ticking)
      }
    },
  }
}

/** The children of one daemon, by name: a child that came back takes the place of the one that fell. */
export class Children {
  readonly #running = new Map<string, Child>()
  readonly #setting: ChildSetting
  #grown = Promise.withResolvers<'grew'>()

  constructor(setting: ChildSetting) {
    this.#setting = setting
  }

  /** Starts the child on a socket nobody listens on, and waits until it accepts. One that stays silent past the
   *  deadline is stopped, so that it falls where the restart rule sees it rather than staying unrouted. */
  async start(name: ChildName, extraEnv?: NodeJS.ProcessEnv): Promise<Child | undefined> {
    rmSync(socketOf(this.#setting.stateRoot, name), { force: true })
    const env =
      extraEnv === undefined
        ? this.#setting.env
        : { ...(this.#setting.env ?? process.env), ...extraEnv }
    const start = unlessSilent(this.#setting.readinessTimeoutMs)
    const started = startChild(name, {
      ...this.#setting,
      ...(env === undefined ? {} : { env }),
      onAlive: from => {
        start.heard()
        this.#setting.onAlive?.(from)
      },
    })
    this.#running.set(labelOf(name), started.child)
    this.#grown.resolve('grew')
    this.#grown = Promise.withResolvers<'grew'>()
    if (await start.until(started.ready)) return started.child
    await stopChild(started.child, this.#setting.shutdownDeadlineMs)
    return undefined
  }

  of(name: ChildName): Child | undefined {
    return this.#running.get(labelOf(name))
  }

  all(): Child[] {
    return [...this.#running.values()]
  }

  kill(): void {
    for (const child of this.all()) child.process.kill('SIGKILL')
  }

  /** Resolves with the first child that ends by itself, or once another child is started. */
  fallen(): Promise<Child | 'grew'> {
    return Promise.race([
      this.#grown.promise,
      ...this.all().map(child => child.exited.then(() => child)),
    ])
  }
}

type CrashLoop = S0Record & Readonly<{ kind: 'crash-loop' }>

const nameOf = (child: Child): ChildName => ({
  role: child.role,
  ...(child.slot === undefined ? {} : { slot: child.slot }),
})

const whoOf = (name: ChildName) => ({ role: name.role, slot: name.slot ?? null })

export const stopAsked = (stop: AbortSignal): Promise<'stop'> =>
  new Promise(resolve => {
    if (stop.aborted) resolve('stop')
    else stop.addEventListener('abort', () => resolve('stop'), { once: true })
  })

function crashLoopOf(name: ChildName): CrashLoop {
  const limit = name.role === 'storage' ? STORAGE_RESTART_LIMIT : WORKER_RESTART_LIMIT
  return {
    kind: 'crash-loop',
    role: name.role,
    slot: name.slot ?? null,
    falls: limit.max + 1,
    stableMs: limit.stableMs,
  }
}

/** Serves until a stop is asked; a child that falls is started again until it falls too often. */
export async function supervise(
  children: Children,
  stop: AbortSignal,
  write: (record: S0Record) => void,
  forgot?: (
    slot: number,
    pid: number,
    end: Readonly<{ code: number | null; signal: string | null }>,
  ) => void,
  returned?: (name: ChildName, accepting: boolean) => void | Promise<void>,
): Promise<CrashLoop | undefined> {
  const log = new RestartLog(() =>
    /* wall-clock: operation-timing -- how long a child served before it fell, for the restart limit */ performance.now(),
  )
  const asked = stopAsked(stop)
  for (;;) {
    const woken = await Promise.race([asked, children.fallen()])
    if (woken === 'stop') return undefined
    if (woken === 'grew') continue
    const name = nameOf(woken)
    const { exitCode: code, signalCode: signal } = woken.process
    if (name.slot !== undefined) forgot?.(name.slot, woken.pid, { code, signal })
    const fell = whoOf(name)
    write({ kind: 'child-exited', ...fell, code, signal })
    if (!log.allows(name)) return crashLoopOf(name)
    const again = await Promise.race([asked, children.start(name)])
    if (again === 'stop') return undefined
    const accepting = again !== undefined
    if (accepting) log.ready(name)
    write({ kind: 'child-restarted', ...fell, pid: children.of(name)?.pid ?? 0, accepting })
    await returned?.(name, accepting)
  }
}

/** Stops the workers, then the storage service, and gives what each said as it left. */
export async function stopAll(
  children: Pick<Children, 'of'>,
  names: readonly ChildName[],
  deadlineMs: number,
): Promise<(ChildName & ChildEnd)[]> {
  const ended = new Map<string, ChildEnd>()
  const stop = async (name: ChildName): Promise<void> => {
    const child = children.of(name)
    ended.set(
      labelOf(name),
      child === undefined ? { overall: 'incomplete' } : await stopChild(child, deadlineMs),
    )
  }
  await Promise.all(names.filter(name => name.role === 'worker').map(stop))
  await Promise.all(names.filter(name => name.role === 'storage').map(stop))
  return names.map(name => ({ ...name, ...(ended.get(labelOf(name)) as ChildEnd) }))
}
