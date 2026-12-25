import type {
  AttachedHere,
  AttachedSource,
  ChangeAnswer,
  ChangeAsked,
  HeldHere,
  PlaceHere,
  Together,
} from '../../src/cordis.ts'

type Rest = Partial<Omit<PlaceHere, 'key' | 'ref' | 'at'>>

/** A workspace attached as its keeper tells it: `wsp_<name>`, at `/srv/<name>`. */
export function placed(name: string, rest: Rest = {}): PlaceHere {
  const { readonly = false } = rest
  const scope = readonly ? { readonly: true } : {}
  return {
    key: name,
    ref: { kind: 'workspace', identity: `wsp_${name}`, ...scope },
    at: { workspace: `wsp_${name}`, instance: `wsi_${name}`, subdirectory: null },
    name,
    readonly,
    writable: !readonly,
    brought: null,
    standing: { kind: 'usable', directory: `/srv/${name}` },
    ...rest,
  }
}

export function markOn(name: string, rest: Partial<HeldHere> = {}): HeldHere {
  const directories = [`/srv/${name}`]
  return {
    mark: `mark-${name}`,
    name,
    directories,
    attached: false,
    ref: null,
    why: null,
    instead: null,
    ...rest,
  }
}

export function attachedHere(
  places: readonly PlaceHere[],
  rest: Partial<AttachedHere> = {},
): AttachedHere {
  const drb = places.length > 1 ? { drb: 'drb_own', title: 'own', named: false } : null
  return { seen: { kind: 'none' }, drb, places, held: [], ...rest }
}

/** What a session has attached as its keeper answers it, one version after another; an answer given ahead goes to the next change. */
export function attachedWorld(first: AttachedHere, older = false) {
  let here: AttachedHere = first
  let version = 0
  let away: string | null = null
  const asked: ChangeAsked[] = []
  const answers: (ChangeAnswer | (() => Promise<ChangeAnswer>))[] = []
  const listeners = new Set<() => void>()
  const starts: Parameters<NonNullable<AttachedSource['forNew']>>[] = []
  let together: Together | null = null
  let onRead: () => void = () => undefined
  const stamped = (next: AttachedHere): AttachedHere => ({
    ...next,
    seen: { kind: `v${String((version += 1))}` },
  })
  here = stamped(here)
  const source: AttachedSource = {
    several: () => !older,
    read: async () => {
      onRead()
      return older || away !== null
        ? { kind: 'unreadable', reason: away ?? '连不上服务' }
        : { kind: 'read', here }
    },
    change: async (_tenant, _session, change) => {
      asked.push(change)
      const next = answers.shift() ?? { kind: 'done', unfinished: [], still: [] }
      return typeof next === 'function' ? next() : next
    },
    watch(_tenant, listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    forNew: async (...given) => {
      starts.push(given)
      return together ?? { kind: 'ready', drb: 'drb_new' }
    },
  }
  return {
    source,
    asked,
    starts,
    answers,
    listeners,
    become: (next: AttachedHere) => void (here = stamped(next)),
    seen: () => here.seen,
    now: () => here,
    onRead: (told: () => void) => void (onRead = told),
    goAway: (why: string | null) => void (away = why),
    startWith: (next: Together | null) => void (together = next),
    tell: () => {
      for (const listener of listeners) listener()
    },
  }
}
