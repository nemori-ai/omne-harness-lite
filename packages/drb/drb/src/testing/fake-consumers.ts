import {
  type Actor,
  type Asker,
  type Consumer,
  type Consumers,
  type DrbId,
  type Freed,
  type HeldMark,
  type Instant,
  type PortAnswer,
  type ResourceRef,
  type Selected,
  type Selecting,
  type TenantId,
} from '@omne-harness/drb-contract'

const read = <T>(value: T) => ({ kind: 'read', value }) as const

const holds = (outer: string, inner: string) => `${inner}/`.startsWith(`${outer}/`)

const among = (drbs: readonly DrbId[] | 'any', drb: DrbId) => drbs === 'any' || drbs.includes(drb)

type Follow = (asker: Asker, consumer: string, to: DrbId | null) => Promise<unknown>

/** The session side as a double, but for the lines of work: what each consumer selected, what it was asked to select and what it answers. `follow` stands for the session adapter, which tells DRB what a consumer reaches after each selection. */
export function fakeConsumers(answer: () => PortAnswer) {
  const selected = new Map<string, DrbId | null>()
  const resources = new Map<string, ResourceRef>()
  const selecting: Readonly<{
    by: Actor['kind']
    consumer: string
    to: Selecting
    request: string
    frees?: readonly Freed[]
  }>[] = []
  /** The marks that keep each consumer from writing: a test sets them, and one let go of whole goes. */
  const marks = new Map<string, readonly Omit<HeldMark, 'over'>[]>()
  const whole = new Set<string>()
  const taken = new Map<string, PortAnswer>()
  const idle = new Map<string, Instant | null>()
  const archived = new Set<string>()
  const gone = new Set<string>()
  let follower: Follow | null = null
  const selectedBy = (consumer: string): Selected => {
    const drb = selected.get(consumer)
    if (drb !== undefined && drb !== null) return { kind: 'drb', drb }
    const ref = resources.get(consumer)
    if (ref !== undefined)
      return { kind: 'resource', ref, name: ref.identity.split('/').at(-1) ?? '' }
    return { kind: 'none', emptied: drb === null }
  }
  const consumers: Omit<Consumers, 'lineOf'> = {
    async using(_tenant: TenantId, drbs: readonly DrbId[] | 'any') {
      const using: Consumer[] = []
      for (const [ref, drb] of selected)
        if (drb !== null && among(drbs, drb) && !archived.has(ref) && !gone.has(ref))
          using.push({ ref, drb, idleSince: idle.get(ref) ?? null })
      return read(using)
    },
    async kept(_tenant, drbs) {
      const kept = [...selected].flatMap(([ref, drb]) =>
        drb !== null && among(drbs, drb) && archived.has(ref) && !gone.has(ref) ? [drb] : [],
      )
      return read(new Set(kept))
    },
    async select(asker, by, consumer, to, request, seen, frees = []) {
      const letGo = frees.length === 0 ? {} : { frees }
      selecting.push({ by: by.kind, consumer, to, request, ...letGo })
      const key = JSON.stringify([consumer, request, to])
      const before = taken.get(key)
      if (before !== undefined) return before
      if (answer().kind !== 'done') return answer()
      if (seen !== undefined && JSON.stringify(seen) !== JSON.stringify(selectedBy(consumer)))
        return { kind: 'changed' }
      const whole = new Set(frees.filter(each => each.allows === null).map(each => each.mark))
      const stay = (marks.get(consumer) ?? []).filter(each => !whole.has(each.mark))
      marks.set(consumer, stay)
      const drb = to.kind === 'drb' ? to.drb : null
      selected.set(consumer, drb)
      if (to.kind === 'none') selected.delete(consumer)
      if (to.kind === 'resource') resources.set(consumer, to.ref)
      else resources.delete(consumer)
      taken.set(key, { kind: 'done' })
      await follower?.(asker, consumer, drb)
      return { kind: 'done' }
    },
    selected: async (_tenant, consumer) => read(selectedBy(consumer)),
    stands: async (_tenant, consumer) =>
      read(
        gone.has(consumer)
          ? ({ kind: 'absent' } as const)
          : ({
              kind: 'there',
              archived: archived.has(consumer),
              selected: selectedBy(consumer),
            } as const),
      ),
    selectable: async (_asker, ref) => read(whole.has(ref.identity)),
    held: async (_asker, consumer, over) =>
      read(
        (marks.get(consumer) ?? []).map(each => ({
          ...each,
          over: over
            .filter(directory => each.directories.some(root => holds(root, directory)))
            .map(directory => ({ directory, whole: each.directories.includes(directory) })),
        })),
      ),
  }
  return {
    consumers,
    selected,
    resources,
    selecting,
    marks,
    whole,
    idle,
    archived,
    gone,
    follow(next: Follow) {
      follower = next
    },
  }
}
