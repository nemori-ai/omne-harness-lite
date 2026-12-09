import type { SlotStanding } from './call-placement.ts'

export type OwnStanding = Omit<SlotStanding, 'slot'>

const RESOURCES: ReadonlySet<unknown> = new Set(['mcp-endpoint', 'plugin-tool', 'workspace-mount'])
const EXECUTIONS: ReadonlySet<unknown> = new Set(['pure', 'pty', 'host-files'])

const count = (value: unknown, least: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= least

const listOf = (value: unknown, known: ReadonlySet<unknown>): value is readonly never[] =>
  Array.isArray(value) && value.every(each => known.has(each))

function standingOf(said: unknown): SlotStanding | undefined {
  if (typeof said !== 'object' || said === null) return undefined
  const { slot, queued, capacity, resources, executions } = said as Record<string, unknown>
  if (typeof slot !== 'string' || slot === '') return undefined
  if (!count(queued, 0) || !count(capacity, 1)) return undefined
  if (!listOf(resources, RESOURCES) || !listOf(executions, EXECUTIONS)) return undefined
  return { slot, queued, capacity, resources, executions }
}

type Telling = Readonly<{ slot: string; read(): OwnStanding | undefined }>

/** In a worker: how full its own slot is, as it tells the daemon at each beat, and the other slots as the daemon told them last. */
export class SlotStandings {
  #telling: Telling | undefined
  #heard: readonly SlotStanding[] = []

  tells(slot: string, read: Telling['read']): () => void {
    const telling = { slot, read }
    this.#telling = telling
    return () => {
      if (this.#telling === telling) this.#telling = undefined
    }
  }

  own(): SlotStanding | undefined {
    const told = this.#telling?.read()
    return told === undefined ? undefined : { slot: (this.#telling as Telling).slot, ...told }
  }

  beat(): Readonly<{ standing?: SlotStanding }> {
    const standing = this.own()
    return standing === undefined ? {} : { standing }
  }

  heard(said: unknown): void {
    this.#heard = Array.isArray(said) ? said.flatMap(each => standingOf(each) ?? []) : []
  }

  others(): readonly SlotStanding[] {
    const self = this.#telling?.slot
    return this.#heard.filter(each => each.slot !== self)
  }
}

/** In the daemon: the standing each worker answered its last beat with; a worker that fell, or said none, has none. */
export class SlotsHeard {
  readonly #said = new Map<number, SlotStanding>()

  said(slot: number, pong: unknown): void {
    const standing =
      typeof pong === 'object' && pong !== null
        ? standingOf((pong as Record<string, unknown>)['standing'])
        : undefined
    if (standing === undefined) this.#said.delete(slot)
    else this.#said.set(slot, standing)
  }

  gone(slot: number): void {
    this.#said.delete(slot)
  }

  all(): readonly SlotStanding[] {
    return [...this.#said].sort(([left], [right]) => left - right).map(([, standing]) => standing)
  }
}

export const slotStandings = new SlotStandings()
