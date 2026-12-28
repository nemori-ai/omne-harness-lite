import type { Launch, Refusal } from '@omne-harness/computer-contract'
import type { Call } from './acting.ts'
import type { DesktopEyes, NotStarted, SeenWindow } from './eyes.ts'
import { runsWhenOpened } from './files.ts'
import type { Keeper } from './keeper.ts'
import { NOT_ACTED, refused, type Refused } from './refused.ts'
import type { Known } from './telling.ts'
import type { Timers } from './timers.ts'

export type Taken = Readonly<{
  run: string
  launch: Launch | null
  file?: string
  window?: SeenWindow
}>

const FILE_LOOK_MS = 200
const STANDS_MS = 1_000
const NOT_STARTED: Readonly<Record<NotStarted | 'changed', Refusal>> = {
  'person-here': { why: 'person-here' },
  locked: { why: 'locked', what: 'all' },
  halted: { why: 'cut-off' },
  failed: { why: 'no-window' },
  changed: { why: 'no-such-file' },
}

function onlyNew(windows: readonly SeenWindow[], old: ReadonlySet<string>) {
  const [one, ...more] = windows.filter(({ id }) => !old.has(id))
  return more.length === 0 ? one : undefined
}
// Those there before never said what they show: neither will a new one.
const isMute = (windows: readonly SeenWindow[], old: ReadonlySet<string>) =>
  old.size > 0 && windows.every(({ document }) => document === null)

/** Brings an application to where it can be worked in. */
export class Launching {
  private readonly parts: Readonly<{
    eyes: DesktopEyes
    timers: Timers
    policy: Readonly<{ startWaitMs: number; fileMs: number }>
    keeper: Keeper
    stopped: (call: Call) => Refused | undefined
  }>

  constructor(parts: Launching['parts']) {
    this.parts = parts
  }

  /** It runs, and is on the screen of the agents where that is its place. */
  async runs({ run, judged }: Known, call: Call, asksForWindow: boolean): Promise<Taken | Refused> {
    const { eyes, keeper, policy } = this.parts
    if (run.run !== null) {
      if (judged.standing !== 'look-only') await eyes.stage(run.run, asksForWindow)
      return { run: run.run, launch: null }
    }
    if (judged.standing === 'look-only')
      return refused({ why: 'not-running-and-not-started', liftable: judged.liftable })
    const stopped = this.parts.stopped(call)
    if (stopped !== undefined) return stopped
    const batch = keeper.acting.named(call)
    const started = await eyes.start(run.app.key, batch, policy.startWaitMs)
    if (typeof started === 'string') return refused(NOT_STARTED[started])
    await eyes.stage(started.run, asksForWindow)
    return { run: started.run, launch: { started: true, cameForward: started.cameForward } }
  }

  /** It shows the file: over once the window of that is up. */
  async shows(known: Known, path: string, call: Call): Promise<Taken | Refused> {
    const { eyes, keeper, policy } = this.parts
    const { run, judged } = known
    const { standing, liftable } = judged
    if (standing === 'look-only') return refused({ why: 'look-only', liftable })
    const { app } = run
    const file = await eyes.file(path)
    if (file === 'gone') return refused({ why: 'no-such-file' })
    if (runsWhenOpened(file, app)) return refused({ why: 'runs-when-opened' })
    const ran = await this.runs(known, call, false)
    if ('kind' in ran) return ran
    const { acting, off } = keeper
    // All of it at its turn: others may have opened windows there meanwhile, or seen it come forward over a file. It is over
    // once the window of the file is up: that takes the keyboard of the application from whoever is at work in it.
    const hand = async () => {
      if (ran.launch === null && off.off(app, 'native file'))
        return refused({ why: 'no-quiet-way' })
      const before = await eyes.windows(ran.run)
      const stopped = this.parts.stopped(call)
      if (stopped !== undefined) return stopped
      const batch = acting.named(call)
      const handed = await eyes.openFile(app.key, file, batch, policy.startWaitMs)
      if (typeof handed === 'string') return refused(NOT_STARTED[handed])
      if (ran.launch === null && handed.cameForward)
        off.touched(app, { cell: 'native file' }, 'front')
      const old = typeof before === 'string' ? [] : before.map(({ id }) => id)
      const window = await this.shown(handed.run, file.path, new Set(old), call)
      return { ...handed, window }
    }
    const handed = await acting.alone(ran.run, call, hand)
    if ('kind' in handed) return handed.kind === 'refused' ? handed : refused(NOT_ACTED[handed.why])
    const { window } = handed
    const started = ran.launch !== null
    const cameForward = handed.cameForward || ran.launch?.cameForward === true
    const launch = started || cameForward ? { started, cameForward } : null
    return {
      run: handed.run,
      launch,
      file: file.path,
      ...(window === undefined ? {} : { window }),
    }
  }
  private async shown(run: string, path: string, old: ReadonlySet<string>, call: Call) {
    const { eyes, timers, policy } = this.parts
    const until = timers.now() + policy.fileMs
    let stands: Readonly<{ id: string | undefined; since: number }> = { id: undefined, since: 0 }
    for (;;) {
      const windows = await eyes.windows(run)
      const all = typeof windows === 'string' ? [] : windows
      const shows = all.find(({ document }) => document === path)
      if (shows !== undefined) return shows
      const lone = onlyNew(all, old)
      const now = timers.now()
      if (now >= until || this.parts.stopped(call) !== undefined) return lone
      const id = isMute(all, old) ? lone?.id : undefined
      if (id !== stands.id) stands = { id, since: now }
      else if (id !== undefined && now - stands.since >= STANDS_MS) return lone
      await new Promise<void>(done => void timers.after(FILE_LOOK_MS, done))
    }
  }
}
