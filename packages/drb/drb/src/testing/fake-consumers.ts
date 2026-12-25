import {
  readsOnly,
  writtenIn,
  type Actor,
  type Asker,
  type Consumer,
  type Consumers,
  type DrbId,
  type Instant,
  type Opened,
  type PortAnswer,
  type ResourceRef,
  type Selected,
  type SelectedMember,
  type Selecting,
  type TenantId,
  type WriteChange,
} from '@omne-harness/drb-contract'

const read = <T>(value: T) => ({ kind: 'read', value }) as const

const givenBy = ({ gave }: SelectedMember) =>
  gave.state === 'given' ? gave.roots.map(each => each.directory) : []

function opensOverDirectories({ before, after, kept }: WriteChange): Opened {
  if (before === null) return { kind: 'no' }
  const reading = [...before, ...kept].filter(each => readsOnly(each.ref)).flatMap(givenBy)
  const closed = after.filter(each => readsOnly(each.ref)).flatMap(givenBy)
  const old = writtenIn(before).flatMap(givenBy)
  const holds = (outer: string, inner: string) => `${inner}/`.startsWith(`${outer}/`)
  for (const at of writtenIn(after).flatMap(givenBy))
    for (const each of reading)
      if ((holds(at, each) || holds(each, at)) && !old.includes(at) && !closed.includes(each))
        return { kind: 'opens', reason: `${each} is there for reading only` }
  for (const each of reading)
    if (
      !closed.includes(each) &&
      writtenIn(after)
        .flatMap(givenBy)
        .some(at => holds(at, each))
    )
      if (!old.includes(each)) return { kind: 'opens', reason: `${each} is there for reading only` }
  return { kind: 'no' }
}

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
  }>[] = []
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
    async using(_tenant: TenantId, drbs: readonly DrbId[]) {
      const using: Consumer[] = []
      for (const [ref, at] of selected)
        if (at !== null && drbs.includes(at) && !archived.has(ref) && !gone.has(ref))
          using.push({ ref, idleSince: idle.get(ref) ?? null })
      return read(using)
    },
    async select(asker, by, consumer, to, request, seen) {
      selecting.push({ by: by.kind, consumer, to, request })
      const key = JSON.stringify([consumer, request, to])
      const before = taken.get(key)
      if (before !== undefined) return before
      if (answer().kind !== 'done') return answer()
      if (seen !== undefined && JSON.stringify(seen) !== JSON.stringify(selectedBy(consumer)))
        return { kind: 'changed' }
      const drb = to.kind === 'drb' ? to.drb : null
      selected.set(consumer, drb)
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
    opens: opensOverDirectories,
  }
  return {
    consumers,
    selected,
    resources,
    selecting,
    whole,
    idle,
    archived,
    gone,
    follow(next: Follow) {
      follower = next
    },
  }
}
