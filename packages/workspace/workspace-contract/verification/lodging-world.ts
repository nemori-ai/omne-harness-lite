import { onCopy, type CopyState } from '../src/copy-states.ts'
import {
  isRecordedFrom,
  LAID_WITHIN_MS,
  onLodging,
  type Lodging,
  type LodgingAct,
} from '../src/copy-lodging.ts'

/** What a directory holds: `u` was in the source and nobody touched it, `m` is what the agent made. */
type Files = string
const has = (files: Files, one: string): boolean => files.includes(one)
const plus = (files: Files, more: Files): Files =>
  [...new Set([...files, ...more])].toSorted().join('')

/** `papers`: what is known of it outside of it, so that what is ignored there is in no checkpoint and git finds it. */
type Directory = Readonly<{ id: number; files: Files; papers: number | null }>
/** `close it`: it is done with, as far as one can see who looks at whether anybody works in it. */
type Doing = 'take it away' | 'bring it back' | 'close it'
type Step =
  | 'look'
  | 'close'
  | 'record'
  | 'settle'
  | 'take'
  | 'tidy up'
  | 'say it went'
  | 'stand again'
  | 'claim'
  | 'sweep'
  | 'lay'
  | 'move in'
  | 'bring its papers'
  | 'say it came'
/** Whoever takes the directory away or lays it out, in whichever process, between two things it does. */
type Worker = Readonly<{
  doing: Doing
  at: Step
  /** What was read before the commit. */
  seen: number | null
  /** What others left beside the place, by then. */
  besides: readonly string[]
  lodging: Lodging
  asOf: number
  since: number
  last: Files | null
  token: string
  own: number | null
  /** What it took away and has still to forget. */
  took: number | null
}>
export type WorkerName = 'x' | 'y'

export type World = Readonly<{
  source: Files
  copy: CopyState
  changed: number
  /** A round goes on in it. */
  isInUse: boolean
  rounds: number
  last: Files | null
  lodging: Lodging
  place: Directory | null
  beside: Readonly<Record<string, Directory>>
  /** Which directories the repository of the person knows of. */
  registered: readonly number[]
  workers: Readonly<Record<WorkerName, Worker | null>>
  made: Files
  ids: number
  now: number
  closes: number
  stops: number
  begun: number
  broken: string
}>

export const START: World = {
  source: 'u',
  copy: { kind: 'open' },
  changed: 0,
  isInUse: false,
  rounds: 0,
  last: null,
  lodging: { kind: 'whole' },
  place: { id: 1, files: 'u', papers: 1 },
  beside: {},
  registered: [1],
  workers: { x: null, y: null },
  made: '',
  ids: 1,
  now: 0,
  closes: 0,
  stops: 0,
  begun: 0,
  broken: '',
}

/** How it once was. Each lets a promise break. */
export type Plan = Readonly<{
  closes: number
  /** How often somebody sets about it, in either way. */
  begins: number
  stops: number
  /** Its time is over once anybody waited. */
  expires?: true
  /** How many rounds begin in it. */
  rounds?: number
  /** One that lays it out may stand still for longer than anybody waits for it. Then a directory may be left that nobody takes away, and nothing else. */
  outlasts?: true
  /** What it had last is recorded from the directory however much of that is there. */
  recordsAlways?: true
  /** The directory is taken for the copy as soon as there is one. */
  standsWhereverThereIsOne?: true
  /** It is laid out where it is to be, one file after the other, and taken away there. */
  worksInPlace?: true
  /** Whatever is at the place goes. */
  takesWhateverIsThere?: true
  /** One that is slow says that it is gone for a later one. */
  slowOneEnds?: true
  /** That a round began in it is not on record. */
  beginsUnseen?: true
  /** What is known of a directory is kept by its place, and follows it there and away from there one step later. */
  keepsByPlace?: true
  /** What was read may be old by the time it is acted on, and nobody asks. */
  neverMindsMeanwhile?: true
}>

const breaks = (world: World, what: string): World =>
  world.broken === '' ? { ...world, broken: what } : world

export function lodgingModel(plan: Plan) {
  const keepMs = plan.expires === true ? LAID_WITHIN_MS : 100 * LAID_WITHIN_MS
  const FACTS = { hasChanges: false, hasMarkers: false, keepMs }
  const mayComeBack = ({ copy, now: nowMs }: World): boolean =>
    onCopy(copy, 'bring-back', { ...FACTS, nowMs }).kind === 'do'
  const act = (world: World, by: LodgingAct): World | null => {
    const decision = onLodging(world.lodging, by)
    return decision.kind === 'do' ? { ...world, lodging: decision.next } : null
  }
  const put = (world: World, name: WorkerName, worker: Worker | null): World => ({
    ...world,
    workers: { ...world.workers, [name]: worker },
  })
  const opened = (world: World): World => ({
    ...world,
    copy: { kind: 'open' },
    changed: world.changed + 1,
  })
  const withRegistered = (world: World, id: number): World => ({
    ...world,
    ids: id,
    registered: [...world.registered, id],
  })
  /** Of a directory that is written or removed one file after the other, the first of it. */
  const half = (files: Files): Files => files.slice(0, -1)
  const isOwn = (world: World, { seen }: Worker) =>
    world.place !== null && (plan.takesWhateverIsThere === true || world.place.id === seen)

  /** Forgets those that are nowhere any more: neither at the place nor beside it. */
  function tidied(from: World, { took, besides }: Worker): World {
    const left = Object.entries(from.beside).filter(([token]) => !besides.includes(token))
    const world = { ...from, beside: Object.fromEntries(left) }
    const { place, beside } = world
    if (plan.keepsByPlace === true && took !== null && place !== null) {
      const registered = world.registered.filter(id => id !== took && id !== place.id)
      return { ...world, registered, place: { ...place, papers: null } }
    }
    const there = [place, ...Object.values(beside)].flatMap(each => (each === null ? [] : each.id))
    return { ...world, registered: world.registered.filter(id => there.includes(id)) }
  }

  const asOfNow = (world: World, worker: Worker): Worker =>
    plan.neverMindsMeanwhile === true && (worker.at === 'settle' || worker.at === 'claim')
      ? { ...worker, lodging: world.lodging, asOf: world.changed, since: world.now }
      : worker

  /** Also what a process still writes after it was closed, up to where somebody begins to take it away. */
  function edit(world: World): World {
    const { copy, place } = world
    if (place === null || has(world.made, 'm') || !isRecordedFrom(world.lodging)) return world
    if (Object.values(world.workers).some(each => each?.doing === 'take it away')) return world
    if (copy.kind !== 'open' && copy.kind !== 'closed') return world
    return { ...world, made: 'm', place: { ...place, files: plus(place.files, 'm') } }
  }

  /** What the copy has goes in, and what it was laid out with and has no more goes out. */
  function land(world: World): World {
    const { copy, place } = world
    if (copy.kind !== 'open') return world
    if (place === null) return breaks(world, 'a copy is open and nothing is at its place')
    if (!has(place.files, 'u')) return breaks(world, 'a file nobody touched goes from the source')
    return { ...world, source: plus(world.source, place.files) }
  }

  function close(world: World): World {
    if (world.copy.kind !== 'open' || world.closes >= plan.closes || world.place === null)
      return world
    const decision = onCopy(world.copy, 'discard', { ...FACTS, nowMs: world.now })
    if (decision.kind !== 'do') return world
    return {
      ...world,
      copy: decision.next,
      changed: world.changed + 1,
      closes: world.closes + 1,
      last: world.place.files,
      lodging: { kind: 'whole' },
    }
  }

  /** A person says so, whoever works in it: its round is of no copy any more. */
  function discard(world: World): World {
    const next = close(world)
    return next === world ? world : { ...next, isInUse: false }
  }

  function begin(world: World, name: WorkerName, doing: Doing): World {
    if (world.workers[name] !== null) return world
    if (world.copy.kind !== (doing === 'close it' ? 'open' : 'closed')) return world
    if (doing === 'close it' && world.closes >= plan.closes) return world
    if (world.begun >= plan.begins || (name === 'y' && world.workers.x === null)) return world
    return put({ ...world, begun: world.begun + 1 }, name, {
      doing,
      at: 'look',
      seen: null,
      besides: [],
      lodging: world.lodging,
      asOf: world.changed,
      since: world.now,
      last: world.last,
      token: '',
      own: null,
      took: null,
    })
  }

  function takeAway(world: World, name: WorkerName, read: Worker): World {
    const worker = asOfNow(world, read)
    const to = (next: World, change: Partial<Worker>) => put(next, name, { ...worker, ...change })
    switch (worker.at) {
      case 'look':
        return to(world, {
          at: 'record',
          seen: world.place?.id ?? null,
          besides: Object.keys(world.beside),
        })
      case 'record': {
        const isRead = plan.recordsAlways === true || isRecordedFrom(worker.lodging)
        return to(world, {
          at: 'settle',
          last: isRead && world.place !== null ? world.place.files : null,
        })
      }
      case 'settle': {
        if (world.copy.kind !== 'closed' || world.changed !== worker.asOf)
          return put(world, name, null)
        const isSettled = !isRecordedFrom(world.lodging) && plan.recordsAlways !== true
        const token = `t${String(world.ids + 1)}`
        const next = act(world, {
          act: 'go',
          token,
          seen: worker.lodging,
          sinceMs: worker.since,
        })
        if (next === null) return put(world, name, null)
        const last = isSettled ? world.last : (worker.last ?? world.last)
        return to({ ...next, last, ids: world.ids + 1 }, { at: 'take', token })
      }
      case 'take': {
        if (!isOwn(world, worker)) return to(world, { at: 'tidy up' })
        const { place } = world
        if (plan.worksInPlace === true && place!.files.length > 1)
          return { ...world, place: { ...place!, files: half(place!.files) } }
        return to({ ...world, place: null }, { at: 'tidy up', took: place!.id })
      }
      case 'tidy up':
        return to(tidied(world, worker), { at: 'say it went' })
      default:
        return put(
          act(world, {
            act: 'went',
            token:
              plan.slowOneEnds === true && world.lodging.kind === 'going'
                ? world.lodging.token
                : worker.token,
          }) ?? world,
          name,
          null,
        )
    }
  }

  function bringBack(world: World, name: WorkerName, read: Worker): World {
    const worker = asOfNow(world, read)
    const to = (next: World, change: Partial<Worker>) => put(next, name, { ...worker, ...change })
    const done = (next: World) => put(next, name, null)
    const withoutOwn = (next: World): World => {
      const { [worker.token]: _own, ...beside } = next.beside
      const isThere = next.place !== null && next.place.id === worker.own
      const registered = next.registered.filter(id => id !== worker.own)
      return { ...next, beside, registered, place: isThere ? null : next.place }
    }
    switch (worker.at) {
      case 'look': {
        const isThere =
          world.place !== null &&
          (worker.lodging.kind === 'whole' ||
            (plan.standsWhereverThereIsOne === true && worker.lodging.kind !== 'gone'))
        return to(world, {
          at: isThere ? 'stand again' : 'claim',
          seen: world.place?.id ?? null,
          besides: Object.keys(world.beside),
        })
      }
      case 'stand again': {
        if (!mayComeBack(world)) return done(world)
        const next = act(world, { act: 'stand-again' })
        if (next !== null) return done(opened(next))
        return done(
          plan.standsWhereverThereIsOne === true && world.lodging.kind !== 'gone'
            ? opened({ ...world, lodging: { kind: 'whole' } })
            : world,
        )
      }
      case 'claim': {
        if (!mayComeBack(world) || world.changed !== worker.asOf) return done(world)
        const token = `t${String(world.ids + 1)}`
        const { lodging: seen } = worker
        const next = act(world, { act: 'lay-anew', token, seen, nowMs: world.now })
        return next === null
          ? done(world)
          : to({ ...next, ids: world.ids + 1 }, { at: 'sweep', token })
      }
      case 'sweep':
        return isOwn(world, worker)
          ? to({ ...world, place: null }, { at: 'tidy up', took: world.place!.id })
          : to(world, { at: 'tidy up' })
      case 'tidy up':
        return to(tidied(world, worker), { at: 'lay', took: null })
      case 'lay': {
        const files = world.last ?? 'u'
        const id = world.ids + 1
        if (plan.worksInPlace === true) {
          if (world.place !== null && world.place.id !== worker.own)
            return done(breaks(world, 'two lay it out at one place'))
          if (worker.own === null)
            return to(
              { ...withRegistered(world, id), place: { id, files: half(files), papers: id } },
              { own: id },
            )
          const whole = { id: worker.own, files, papers: worker.own }
          return to({ ...world, place: whole }, { at: 'say it came' })
        }
        const beside = { ...world.beside, [worker.token]: { id, files, papers: id } }
        return to({ ...withRegistered(world, id), beside }, { at: 'move in', own: id })
      }
      case 'move in': {
        const mine = world.beside[worker.token]
        if (mine === undefined || world.place !== null) return done(withoutOwn(world))
        const { [worker.token]: _moved, ...beside } = world.beside
        if (plan.keepsByPlace !== true)
          return to({ ...world, beside, place: mine }, { at: 'say it came' })
        const bare = { ...mine, papers: null }
        return to({ ...world, beside, place: bare }, { at: 'bring its papers' })
      }
      case 'bring its papers': {
        const { place } = world
        if (place?.id !== worker.own) return done(withoutOwn(world))
        return to({ ...world, place: { ...place, papers: place.id } }, { at: 'say it came' })
      }
      default: {
        const next =
          world.copy.kind === 'closed' ? act(world, { act: 'came', token: worker.token }) : null
        return done(next === null ? withoutOwn(world) : opened(next))
      }
    }
  }

  /** As it was looked at, or not at all. */
  function closeIt(world: World, name: WorkerName, worker: Worker): World {
    if (worker.at === 'look')
      return put(world, name, world.isInUse ? null : { ...worker, at: 'close' })
    const after = put(world, name, null)
    return world.changed === worker.asOf ? close(after) : after
  }

  /** The line goes on in it: what closed by itself is there again before it does anything. */
  function beginRound(world: World, name: WorkerName): World {
    if (world.isInUse || world.rounds >= (plan.rounds ?? 0)) return world
    const next = { ...world, rounds: world.rounds + 1 }
    if (world.copy.kind === 'closed') return begin(next, name, 'bring it back')
    const changed = plan.beginsUnseen === true ? world.changed : world.changed + 1
    return { ...next, changed, isInUse: true }
  }

  function goOn(world: World, name: WorkerName): World {
    const worker = world.workers[name]
    if (worker === null) return world
    if (worker.doing === 'close it') return closeIt(world, name, worker)
    return worker.doing === 'take it away'
      ? takeAway(world, name, worker)
      : bringBack(world, name, worker)
  }

  /** The process of that one is gone: what is on record and on the disk is all there is. */
  function stop(world: World, name: WorkerName): World {
    if (world.workers[name] === null || world.stops >= plan.stops) return world
    return { ...put(world, name, null), stops: world.stops + 1 }
  }

  /** Whoever lays one out has ended by then or is gone, unless `outlasts` says that it may come late all the same. */
  function later(world: World): World {
    const isAtIt = Object.values(world.workers).some(each => each?.doing === 'bring it back')
    if (world.now > 0 || (isAtIt && plan.outlasts !== true)) return world
    return { ...world, now: LAID_WITHIN_MS }
  }

  /** With nobody else at it, whoever does that comes to its end. */
  function ended(world: World, doing: Doing): World {
    let now = begin({ ...world, begun: 0, workers: { x: null, y: null } }, 'x', doing)
    for (let left = 14; left > 0 && now.workers.x !== null; left -= 1) now = goOn(now, 'x')
    return now
  }

  function broken(world: World): string {
    if (world.broken !== '') return world.broken
    const { copy, place, lodging, made, source, last } = world
    if (world.isInUse && copy.kind !== 'open')
      return 'it is closed under the round that goes on in it'
    if (copy.kind === 'open') {
      if (place === null) return 'a copy is open and nothing is at its place'
      if (place.papers !== place.id) return 'what is known of an open copy is lost'
      if (!world.registered.includes(place.id)) return 'git does not know an open copy'
      if (!has(place.files, 'u')) return 'an open copy lacks a file nobody took out of it'
      if (made !== '' && !has(place.files, 'm') && !has(source, 'm')) return 'work is lost'
      return ''
    }
    const kept = plus(last ?? '', lodging.kind === 'whole' ? (place?.files ?? '') : '')
    if (made !== '' && !has(kept, 'm') && !has(source, 'm')) return 'work is lost'
    if (!has(kept, 'u')) return 'what it had last lacks a file nobody took out of it'
    const later = { ...world, now: world.now + LAID_WITHIN_MS }
    const cleared = ended(later, 'take it away')
    if (cleared.lodging.kind !== 'gone' || (cleared.place !== null && plan.outlasts !== true))
      return 'nobody can end what was begun'
    if (cleared.registered.length > 0 && plan.outlasts !== true)
      return 'git knows of one that is gone'
    if (!mayComeBack(world)) return ''
    const back = ended(world, 'bring it back')
    if (back.copy.kind !== 'open' || back.place === null) return 'it cannot be brought back'
    if (!has(back.place.files, 'u') || (made !== '' && !has(back.place.files + source, 'm')))
      return 'it comes back without what it had'
    return ''
  }

  /** How it is after somebody did that, up to the end or to where it says. */
  function after(world: World, name: WorkerName, doing: Doing, upTo: Step | null): World {
    let now = begin(world, name, doing)
    for (let at = now.workers[name]?.at; at !== undefined && at !== upTo;) {
      now = goOn(now, name)
      at = now.workers[name]?.at
    }
    return now
  }

  return { edit, land, close: discard, begin, beginRound, goOn, stop, later, broken, after }
}

/** The ways that were found broken, each as it was. */
export const BROKEN = {
  recordsAfterAStop: { closes: 1, begins: 2, stops: 1, recordsAlways: true, worksInPlace: true },
  standsWhereverThereIsOne: {
    closes: 1,
    begins: 2,
    stops: 1,
    standsWhereverThereIsOne: true,
    worksInPlace: true,
  },
  laysInPlace: { closes: 1, begins: 3, stops: 0, worksInPlace: true },
  takesWhateverIsThere: { closes: 1, begins: 2, stops: 0, takesWhateverIsThere: true },
  slowOneEnds: { closes: 1, begins: 3, stops: 1, slowOneEnds: true },
  keepsByPlace: { closes: 1, begins: 3, stops: 0, keepsByPlace: true },
  beginsUnseen: { closes: 1, begins: 1, stops: 0, rounds: 1, beginsUnseen: true },
  neverMindsMeanwhile: { closes: 2, begins: 3, stops: 1, neverMindsMeanwhile: true },
} as const satisfies Readonly<Record<string, Plan>>

/** Closed, and somebody was at it already: where the longer ways begin, so that they are found soon. */
export function closedAnd(
  plan: Plan,
  ...did: readonly Readonly<{ doing: Doing; upTo: Step | null }>[]
): World {
  const model = lodgingModel(plan)
  return did.reduce(
    (world, { doing, upTo }) =>
      model.after(world, world.workers.x === null ? 'x' : 'y', doing, upTo),
    model.close(START),
  )
}
