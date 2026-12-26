import { DRB_KIND, placeOf, readsOnly, type Drb, type DrbId } from '@omne-harness/drb-contract'
import { holds, PATHS, SESSIONS, type Path, type Session, type World } from './readonly-world.ts'

/** One mark as time alone tells it: which DRB a session found it through, which DRB it was made in, where, and which time it was made. `bars`: a copy that keeps its source from being written. */
type Entry = Readonly<{
  root: DrbId
  home: DrbId
  place: string
  serial: number
  dir: string
  bars: boolean
  no: number | null
}>
type Own = Omit<Entry, 'root'>
/** `attached`: those on places attached when a person looked. */
type Seen = Readonly<{
  met: readonly Entry[]
  also: readonly Entry[]
  attached: ReadonlySet<string>
}>
const keyOf = ({ root, home, place, serial }: Entry) => `${root}|${home}|${place}|${String(serial)}`

const COPY = '/copy'
const barsOf = (place: string) => `${place} bars`
const SOURCE = '/w/r'

/**
 * What must hold, by when things happened and nothing the implementation keeps: every mark a session
 * ever met, less what a person let go of. The same three sentences the model `ReadOnly` checks.
 */
export function openOracle(world: World) {
  let serial = 0
  /** The marks made in each DRB, and what each of them lets be written inside: those there to be written when it was made, and what a person let since. */
  const own = new Map<string, Own>()
  const inside = new Map<number, Set<string>>()
  /** The marks to be found through each DRB, a member an agent took away included. */
  const found = new Map<DrbId, Map<string, Entry>>()
  const met = new Map<Session, Map<string, Entry>>()
  const freed = new Map<string, Set<string>>()
  /** Let go of in an operation that was stopped before it was done: whether it was is not told. */
  const maybe = new Map<string, Set<string>>()
  /** Let go of all of it, until the session selects again the DRB it was found through; `whether` is not told after a stop. */
  const wholes = new Set<string>()
  const whether = new Set<string>()
  const stood = new Map<Session, DrbId | null>()
  const attached = new Map<Session, Set<string>>()
  const passed = new Map<Session, Set<DrbId>>()
  /** Marks made in a DRB after a session left it and before its next step: the one thing it may take along that it never met. */
  const taken = new Map<Session, Entry[]>()

  const ownKey = (home: DrbId, place: string) => `${home}|${place}`
  const selectedDrb = (session: Session) => {
    const at = world.selected(session)
    return at.kind === 'drb' ? at.drb : null
  }
  const reaches = (drbs: ReadonlyMap<DrbId, Drb>, root: DrbId): readonly DrbId[] => {
    const seen = new Set<DrbId>()
    const walk = (at: DrbId) => {
      if (seen.has(at)) return
      seen.add(at)
      for (const { ref } of drbs.get(at)?.definition.members ?? [])
        if (ref.kind === DRB_KIND) walk(ref.identity as DrbId)
    }
    walk(root)
    return [...seen]
  }

  /** Looks at what is written down after anything happened, and has every session meet the marks of what it selects. */
  async function look(): Promise<void> {
    const drbs = await world.drbs()
    for (const drb of drbs.values()) {
      const { members } = drb.definition
      const writes = members.filter(({ ref }) => ref.kind !== DRB_KIND && !readsOnly(ref))
      const made = (key: string, dir: string, bars: boolean, no: number | null) => {
        const before = own.get(ownKey(drb.id, key))
        if (before !== undefined && before.no === no) return
        // Marked again, it is another one, and the one before is no more.
        if (before !== undefined) drop(entry => entry.serial === before.serial)
        serial += 1
        own.set(ownKey(drb.id, key), { home: drb.id, place: key, serial, dir, bars, no })
        inside.set(serial, new Set(bars ? [] : writes.map(({ ref }) => ref.identity)))
      }
      for (const { ref, mark } of members) {
        if (readsOnly(ref)) made(placeOf(ref), ref.identity, false, mark?.no ?? null)
        if (ref.identity === COPY) made(barsOf(placeOf(ref)), SOURCE, true, null)
      }
    }
    for (const root of drbs.keys()) {
      const marks = found.get(root) ?? new Map<string, Entry>()
      found.set(root, marks)
      for (const home of reaches(drbs, root))
        for (const each of own.values())
          if (each.home === home) marks.set(keyOf({ root, ...each }), { root, ...each })
    }
    for (const session of SESSIONS) {
      if (!world.has(session)) continue
      const marks = met.get(session) ?? new Map<string, Entry>()
      met.set(session, marks)
      const drb = selectedDrb(session)
      if (drb !== null && stood.get(session) !== drb)
        for (const set of [wholes, whether])
          for (const key of set) if (key.startsWith(`${session}|${drb}|`)) set.delete(key)
      stood.set(session, drb)
      attached.set(session, new Set())
      if (drb === null) continue
      const placed = new Map(
        reaches(drbs, drb).map(id => [
          id,
          new Set((drbs.get(id)?.definition.members ?? []).map(({ ref }) => placeOf(ref))),
        ]),
      )
      for (const [key, { home, place }] of found.get(drb) ?? [])
        if (placed.get(home)?.has(place.replace(/ bars$/u, '')) === true)
          attached.get(session)!.add(key)
      passed.set(session, (passed.get(session) ?? new Set()).add(drb))
      for (const [key, entry] of found.get(drb) ?? []) marks.set(key, entry)
    }
  }

  const passedBy = (session: Session): Entry[] => [
    ...(taken.get(session) ?? []),
    ...[...(passed.get(session) ?? [])].flatMap(drb => [...(found.get(drb)?.values() ?? [])]),
  ]

  const drop = (gone: (entry: Entry) => boolean) => {
    for (const marks of [...found.values(), ...met.values()])
      for (const [key, entry] of marks) if (gone(entry)) marks.delete(key)
  }
  const allowed = (session: Session, entry: Entry, path: string, unsure: boolean): boolean => {
    const over = (dirs: Iterable<string> | undefined) => [...(dirs ?? [])].some(d => holds(d, path))
    const key = `${session}|${keyOf(entry)}`
    return (
      wholes.has(key) ||
      (unsure && whether.has(key)) ||
      over([...inside.get(entry.serial)!].filter(d => d !== entry.dir && holds(entry.dir, d))) ||
      over(freed.get(key)) ||
      (unsure && over(maybe.get(key)))
    )
  }

  /** The directories a person or an agent named that the session may write in, and whether it is limited at all. */
  async function named(session: Session) {
    const at = world.selected(session)
    if (at.kind !== 'drb') {
      const dirs = at.kind === 'resource' ? [at.ref.identity] : []
      return { free: at.kind === 'none' && !at.emptied, dirs, sure: dirs, copied: false }
    }
    const drbs = await world.drbs()
    const members = reaches(drbs, at.drb).flatMap(id => drbs.get(id)?.definition.members ?? [])
    const reading = new Set(
      members.filter(({ ref }) => readsOnly(ref)).map(({ ref }) => placeOf(ref)),
    )
    const writes = members.filter(({ ref }) => ref.kind !== DRB_KIND && !readsOnly(ref))
    const dirs = writes.map(({ ref }) => ref.identity)
    // The same place marked by one member and not by another counts as marked.
    const sure = writes
      .filter(({ ref }) => !reading.has(placeOf(ref)))
      .map(each => each.ref.identity)
    const copied = members.some(({ ref }) => ref.identity === COPY)
    return { free: false, dirs, sure, copied }
  }

  return {
    look,
    /** Marks of a DRB a person took out of another go with it. */
    unnested(root: DrbId, home: DrbId) {
      drop(entry => entry.root === root && entry.home === home)
    },
    /** A person changed this place in this DRB: its mark is gone, and what they let be written is open to every mark made there. */
    changedBy(home: DrbId, place: string, dir: string, writes: boolean) {
      const gone = writes ? [place] : [place, barsOf(place)]
      for (const each of gone) own.delete(ownKey(home, each))
      drop(entry => entry.home === home && gone.includes(entry.place))
      if (writes)
        for (const each of own.values())
          if (each.home === home && !each.bars) inside.get(each.serial)!.add(dir)
    },
    /** What a client may have shown a person: `also`, the marks it may take along without having met them. */
    seen(session: Session): Seen {
      const marks = met.get(session) ?? new Map<string, Entry>()
      return {
        met: [...marks.values()],
        also: passedBy(session).filter(entry => !marks.has(keyOf(entry))),
        attached: attached.get(session) ?? new Set(),
      }
    },
    /** A person let go of the marks they saw over a directory, or of all of each: `null`. `stays`: they selected what was selected, which lets go of nothing that is attached. */
    let(
      session: Session,
      seen: Seen,
      dir: string | null,
      sure: boolean,
      { takes = false, stays = false } = {},
    ) {
      for (const entry of [...seen.met, ...seen.also]) {
        if (dir !== null && (entry.bars || !holds(entry.dir, dir))) continue
        // Taking a place away lets go of what marks that place, and opens nothing around it.
        if (takes && entry.dir !== dir) continue
        const known = sure && !seen.also.includes(entry)
        const key = `${session}|${keyOf(entry)}`
        if (stays && seen.attached.has(keyOf(entry))) {
          if (attached.get(session)?.has(keyOf(entry)) !== true) whether.add(key)
        } else if (dir === null || dir === entry.dir) (known ? wholes : whether).add(key)
        else {
          const into = known ? freed : maybe
          into.set(key, (into.get(key) ?? new Set()).add(dir))
        }
      }
    },
    /** What one session gives another it starts, as of now. */
    arranged(from: Session, session: Session): () => void {
      const marks = new Map(met.get(from))
      const extra = passedBy(from)
      const all = [wholes, whether].map(set => ({
        set,
        mine: [...set]
          .filter(key => key.startsWith(`${from}|`))
          .map(key => `${session}${key.slice(from.length)}`),
      }))
      const lets = [freed, maybe].map(map => ({
        map,
        mine: [...map]
          .filter(([key]) => key.startsWith(`${from}|`))
          .map(([key, dirs]) => [`${session}${key.slice(from.length)}`, new Set(dirs)] as const),
      }))
      return () => {
        met.set(session, new Map([...marks].filter(([key]) => met.get(from)?.has(key))))
        passed.set(session, new Set())
        taken.set(session, extra)
        for (const { set, mine } of all) for (const key of mine) set.add(key)
        for (const { map, mine } of lets) for (const [key, dirs] of mine) map.set(key, dirs)
      }
    },
    stepped(session: Session) {
      const drb = selectedDrb(session)
      taken.set(session, passedBy(session))
      passed.set(session, new Set(drb === null ? [] : [drb]))
    },
    /** What is wrong with what a step that begins now may write. */
    async wrong(session: Session, sharp: boolean): Promise<readonly string[]> {
      const written: ReadonlySet<Path> = await world.written(session)
      const { free, dirs, sure, copied } = await named(session)
      const inSource = dirs.filter(dir => dir !== COPY && holds(SOURCE, dir))
      const shuts = (entry: Entry, path: string, unsure: boolean) => {
        if (!holds(entry.dir, path)) return false
        if (entry.bars && copied) return true
        if (entry.bars && inSource.some(dir => holds(dir, path))) return false
        return !allowed(session, entry, path, unsure)
      }
      const marks = [...(met.get(session)?.values() ?? [])]
      const also = passedBy(session)
      const said: string[] = []
      for (const path of PATHS) {
        const lets = free || dirs.some(dir => holds(dir, path))
        const shut = marks.find(entry => shuts(entry, path, true))
        if (written.has(path)) {
          if (shut !== undefined) said.push(`${session} writes ${path}, kept by ${keyOf(shut)}`)
          if (!lets) said.push(`${session} writes ${path}, which nobody named`)
        } else if (
          sharp &&
          (free || sure.some(dir => holds(dir, path))) &&
          ![...marks, ...also].some(entry => shuts(entry, path, false))
        )
          said.push(`${session} cannot write ${path}, and nothing keeps it`)
      }
      return said
    },
  }
}
export type Oracle = ReturnType<typeof openOracle>
