import {
  comes,
  leaves,
  NOBODY,
  takes,
  tells,
  type Audience,
  type Weight,
} from '@omne-harness/audience'
import type {
  AgentStep,
  PersonHoldView,
  WindowSight,
  WindowSights,
} from '@omne-harness/computer-contract'
import { randomInt } from 'node:crypto'
import type { DesktopEyes } from './eyes.ts'
import { seenNow } from './seen-window.ts'
import type { LiveNews } from './live.ts'
import type { Timers } from './timers.ts'

const FACE_MS = 2_000
export const TAKES_WITHIN_MS = 10_000
const WAIT_MS = 4_000

const weigh = (sight: WindowSight): Weight =>
  sight.kind === 'picture'
    ? { as: 'picture', number: sight.picture.number, alone: sight.picture.codec !== null }
    : { as: 'now', name: sight.kind, lasts: sight.kind !== 'agent' }

type Watched = {
  readonly id: string
  audience: Audience<WindowSight>
  held: string
  face: string
  look: (() => void) | undefined
}
type Viewer = {
  readonly window: string
  over: 'closed' | 'broke' | null
  wake: (() => void) | undefined
  late: () => void
}

type Parts = Readonly<{
  eyes: Pick<DesktopEyes, 'windows' | 'mayBeThere' | 'live'>
  timers: Timers
  holdOf: (window: string) => PersonHoldView
  closed: (window: string) => void
}>

/** Those who watch the windows, each by a watch of their own. Pictures of a window are taken only while somebody does, and
 * whoever has not taken what there is for a while is gone. */
export class Watching {
  private readonly parts: Parts
  private readonly windows = new Map<string, Watched>()
  private readonly viewers = new Map<number, Viewer>()
  /** Not from one on: a watch kept with who held this before is nobody's here, least of all another's. */
  private came = randomInt(2 ** 47)

  constructor(parts: Parts) {
    this.parts = parts
    parts.eyes.live.listen((id, news) => this.heard(id, news))
  }

  async watch(window: string, pixels: number): Promise<number | 'gone' | 'unsure'> {
    const seen = await seenNow(this.parts.eyes, window)
    if (typeof seen === 'string') return seen
    const who = (this.came += 1)
    const known = this.windows.get(window)
    const watched: Watched = known ?? {
      id: seen.id,
      audience: NOBODY,
      held: '',
      face: '',
      look: undefined,
    }
    this.windows.set(window, watched)
    this.changed()
    this.face(window, watched, seen)
    this.viewers.set(who, { window, over: null, wake: undefined, late: this.expires(who) })
    const { audience, look } = comes(watched.audience, who, pixels)
    watched.audience = audience
    this.look(window, watched, look)
    if (known === undefined) this.follow(window, watched)
    return who
  }
  /** What there is for this watch, or what comes within a while. */
  async sights(who: number): Promise<WindowSights> {
    const viewer = this.viewers.get(who)
    if (viewer === undefined) return { sights: [], over: 'broke' }
    viewer.late()
    let sights = this.taken(who, viewer)
    if (sights.length === 0 && viewer.over === null) {
      await new Promise<void>(done => {
        const enough = this.parts.timers.after(WAIT_MS, done)
        viewer.wake = () => (enough(), done())
      })
      viewer.wake = undefined
      sights = this.taken(who, viewer)
    }
    const { over } = viewer
    if (over === null) viewer.late = this.expires(who)
    else this.viewers.delete(who)
    return { sights, over }
  }
  leave(who: number): void {
    const viewer = this.viewers.get(who)
    if (viewer === undefined) return
    viewer.late()
    this.viewers.delete(who)
    if (viewer.over === null) this.ends(who, viewer, 'broke')
  }
  private ends(who: number, viewer: Viewer, over: 'closed' | 'broke'): void {
    viewer.over = over
    viewer.wake?.()
    const watched = this.windows.get(viewer.window)
    if (watched === undefined) return
    const { audience, rest } = leaves(watched.audience, who)
    watched.audience = audience
    if (!rest) return
    this.windows.delete(viewer.window)
    watched.look?.()
    void this.parts.eyes.live.unwatch(watched.id).catch(() => undefined)
  }
  readonly wanted = (window: string): boolean => this.windows.has(window)
  readonly step = (window: string, step: AgentStep): void => {
    const watched = this.windows.get(window)
    if (watched !== undefined) this.tell(window, watched, { kind: 'agent', ...step })
  }
  /** Whose a window is may be another now. */
  changed(): void {
    for (const [window, watched] of this.windows) {
      const hold = this.parts.holdOf(window)
      const held = JSON.stringify(hold)
      if (held === watched.held) continue
      watched.held = held
      this.tell(window, watched, { kind: 'held', hold })
    }
  }
  closed(window: string): void {
    this.over(window, 'closed')
  }
  end(): void {
    for (const window of this.windows.keys()) this.over(window, 'broke')
  }
  private over(window: string, why: 'closed' | 'broke'): void {
    for (const [who, viewer] of this.viewers)
      if (viewer.window === window && viewer.over === null) this.ends(who, viewer, why)
  }

  private taken(who: number, { window }: Viewer): readonly WindowSight[] {
    const watched = this.windows.get(window)
    const all: WindowSight[] = []
    for (;;) {
      if (watched === undefined) return all
      const { audience, sight, seen } = takes(watched.audience, who, weigh)
      watched.audience = audience
      if (seen !== null) this.parts.eyes.live.seen(watched.id, seen)
      if (sight === undefined) return all
      all.push(sight)
    }
  }
  private expires(who: number): () => void {
    return this.parts.timers.after(TAKES_WITHIN_MS, () => this.leave(who))
  }
  private heard(id: string, news: LiveNews): void {
    for (const [window, watched] of this.windows) {
      if (watched.id !== id) continue
      if (news.kind === 'picture') this.tell(window, watched, news)
      else this.over(window, 'broke')
    }
  }
  private tell(window: string, watched: Watched, sight: WindowSight): void {
    const { audience, look } = tells(watched.audience, sight, weigh)
    watched.audience = audience
    this.look(window, watched, look)
    for (const who of audience.lines.keys()) this.viewers.get(who)?.wake?.()
  }
  private look(window: string, watched: Watched, pixels: number | null): void {
    if (pixels === null) return
    void this.parts.eyes.live
      .watch(watched.id, pixels)
      .catch(() => 'gone' as const)
      .then(answer => {
        if (this.windows.get(window) !== watched || answer === 'comes') return
        if (answer === 'withheld') this.tell(window, watched, { kind: 'dark' })
        else this.over(window, 'broke')
      })
  }

  private face(
    window: string,
    watched: Watched,
    { title, onScreen }: Readonly<{ title: string; onScreen: boolean }>,
  ): void {
    const face = JSON.stringify([title, onScreen])
    if (face === watched.face) return
    watched.face = face
    this.tell(window, watched, { kind: 'face', title, onScreen })
  }
  private follow(window: string, watched: Watched): void {
    watched.look = this.parts.timers.after(FACE_MS, () => void this.looked(window, watched))
  }
  private async looked(window: string, watched: Watched): Promise<void> {
    const seen = await seenNow(this.parts.eyes, window)
    if (this.windows.get(window) !== watched) return
    if (seen === 'gone') return this.parts.closed(window)
    if (seen !== 'unsure') this.face(window, watched, seen)
    this.follow(window, watched)
  }
}
