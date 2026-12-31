import type { Member, PluginKind } from './manifest.ts'
import {
  UNWANTED,
  stepSide,
  type Absent,
  type Aside,
  type SideEvent,
  type SideState,
} from './side-state.ts'

/** One plugin as the list has it for this side; `fault` is why it cannot be loaded as listed. */
export type Listed = Readonly<{
  name: string
  version: string
  kind?: PluginKind
  members: readonly Member[]
  needs?: readonly string[]
  fault?: string
  present?: readonly string[]
}>

/** A state the loader keeps for a plugin: one it does not want it keeps nothing for. */
export type Kept = Exclude<SideState, { kind: 'unwanted' }>

export type Outcome =
  | Readonly<{ kind: 'installed'; remove: () => unknown; aside?: readonly Aside[] }>
  | Readonly<{ kind: 'failed'; reason: string }>
  | Readonly<{ kind: 'waiting'; lacks: readonly Absent[]; until?: Promise<unknown> }>
  | Readonly<{ kind: 'held' }>

export type LoaderDeps = Readonly<{
  install: (listed: Listed) => Promise<Outcome>
  /** What the last process kept: the plugins the floor held back, and in which version. */
  held?: ReadonlyMap<string, string>
  reasons?: ReadonlyMap<string, string>
}>

export type Loader = Readonly<{
  converge(list: readonly Listed[]): void
  states(): ReadonlyMap<string, Kept>
  held(): ReadonlyMap<string, string>
  /** What a waiting plugin lacks is there now: it is loaded again in the same version. */
  appeared(name: string): void
  renewed(): void
  lost(name: string, lacks: readonly Absent[]): void
  halt(name: string, version: string, reason: string): void
  watch(listener: () => void): () => void
  idle(): Promise<void>
  stop(): Promise<void>
}>

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

function attempt(install: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return install()
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
}

/** Brings what is loaded to what the list has, one plugin at a time, by the table of `stepSide`. */
export function createLoader(deps: LoaderDeps): Loader {
  const sides = new Map<string, Kept>()
  const live = new Map<string, () => unknown>()
  const listeners = new Set<() => void>()
  const work = new Set<Promise<void>>()
  let latest = new Map<string, Listed>()
  let stopped = false
  for (const [name, version] of deps.held ?? []) {
    const reason = deps.reasons?.get(name)
    sides.set(name, { kind: 'held', version, ...(reason !== undefined && { reason }) })
  }

  const tagOf = (name: string, version: string, present: readonly string[] = []): string =>
    `${name}\n${version}\n${present.join('\n')}`

  function track(job: Promise<void>): void {
    const tracked = job.catch(() => undefined).finally(() => work.delete(tracked))
    work.add(tracked)
  }

  const removing = (remove: (() => unknown) | undefined): void =>
    track(
      Promise.resolve()
        .then(remove)
        .then(() => undefined),
    )

  function unload(name: string, version: string, present?: readonly string[]): void {
    const tag = tagOf(name, version, present)
    removing(live.get(tag))
    live.delete(tag)
  }

  function land(
    name: string,
    version: string,
    present: readonly string[] | undefined,
    outcome: Outcome,
  ): void {
    if (stopped) return removing(outcome.kind === 'installed' ? outcome.remove : undefined)
    if (outcome.kind === 'installed') {
      live.set(tagOf(name, version, present), outcome.remove)
      return move(name, {
        kind: 'done',
        ...(outcome.aside !== undefined && { aside: outcome.aside }),
      })
    }
    if (outcome.kind === 'waiting') {
      move(name, { kind: 'lacking', lacks: outcome.lacks })
      const over = (): void => {
        if (stopped || latest.get(name)?.version !== version) return
        move(name, { kind: 'appeared' })
        move(name, { kind: 'listed', version, ...(present !== undefined && { present }) })
      }
      void outcome.until?.then(over, over)
      return
    }
    move(
      name,
      outcome.kind === 'held' ? { kind: 'held' } : { kind: 'broke', reason: outcome.reason },
    )
  }

  /** A load is asked for only in the version the list has last, so the list has the plugin. */
  function listedNow(name: string): Listed {
    const listed = latest.get(name)
    if (listed === undefined) throw new Error(`${name} is not listed`)
    return listed
  }

  function generationOf(name: string, present: readonly string[] | undefined): Listed {
    const { present: _, ...listed } = listedNow(name)
    return present === undefined ? listed : { ...listed, present }
  }

  function begin(name: string, version: string, present: readonly string[] | undefined): void {
    track(
      attempt(() => deps.install(generationOf(name, present)))
        .catch((error: unknown): Outcome => ({ kind: 'failed', reason: reasonOf(error) }))
        .then(outcome => land(name, version, present, outcome)),
    )
  }

  function move(name: string, event: SideEvent): void {
    const before = sides.get(name) ?? UNWANTED
    const step = stepSide(before, event)
    if (step.state.kind === 'unwanted') sides.delete(name)
    else sides.set(name, step.state)
    for (const effect of step.effects) {
      if (effect.kind === 'load') begin(name, effect.version, effect.present)
      else unload(name, effect.version, effect.present)
    }
    if (step.state !== before) for (const listener of listeners) listener()
  }

  async function idle(): Promise<void> {
    while (work.size > 0) await Promise.all(work)
  }

  return {
    converge(list) {
      if (stopped) return
      latest = new Map(list.map(each => [each.name, each]))
      for (const { name, version, present } of list)
        move(name, { kind: 'listed', version, ...(present !== undefined && { present }) })
      for (const name of sides.keys()) if (!latest.has(name)) move(name, { kind: 'unlisted' })
    },
    states: () => new Map(sides),
    held: () =>
      new Map(
        [...sides].flatMap(([name, state]) =>
          state.kind === 'held' ? [[name, state.version] as const] : [],
        ),
      ),
    appeared(name) {
      if (!stopped && latest.has(name)) move(name, { kind: 'appeared' })
    },
    renewed() {
      if (stopped) return
      for (const name of sides.keys()) move(name, { kind: 'renewed' })
    },
    lost(name, lacks) {
      if (!stopped && latest.has(name)) move(name, { kind: 'lost', lacks })
    },
    halt(name, version, reason) {
      if (!stopped) move(name, { kind: 'stopped', version, reason })
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    idle,
    async stop() {
      stopped = true
      const leaving = Array.from(live.values(), remove =>
        Promise.resolve()
          .then(remove)
          .catch(() => undefined),
      )
      live.clear()
      await Promise.all(leaving)
    },
  }
}
