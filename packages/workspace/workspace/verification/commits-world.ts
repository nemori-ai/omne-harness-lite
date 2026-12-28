import {
  actingIn,
  giveTurn,
  type CheckpointId,
  type InstanceId,
  type LandingEnd,
  type LandingId,
  type LandingStop,
  type LineOfWork,
  type OperationId,
  type Rework,
} from '@omne-harness/workspace-contract'
import type { CopyScripts } from '../src/copy-store.ts'
import type { LandingTerms, OwedTelling, Taking, WorkInHand } from '../src/copy-txn.ts'
import { COPY_SCRIPTS } from '../src/transactions/copy-scripts.ts'
import type { OperationRecord, WorkspaceTxn } from '../src/txn.ts'
import { NOTHING, txnOn, type Held } from './facts-on.ts'

/** The commits of the copies of one source, by whoever makes them: two lines of work, what is done before their steps, the one who does the landings, a person, and whoever tells. Contents are left out: those are for the models of landing itself. */
export type Who = 'a' | 'b'
const WHO: readonly Who[] = ['a', 'b']
const TENANT = 'alice'
const SOURCE = 'source' as InstanceId
const copyOf = (who: Who) => who as unknown as InstanceId
const point = (name: string) => name as CheckpointId
const NO_FILES = { count: 0, first: [] }
const FILES = { count: 1, first: [] }

/** Everything happens at once, and a wait is over at that moment too: only whoever looks before it finds it going on. */
const UP = 0
const BEFORE = -1
const TERMS: LandingTerms = {
  holdAfter: 1,
  giveUpAfter: 3,
  holdMs: 0,
  checkMs: 0,
  awayMs: 0,
  keepMs: 0,
}

type Scripts = typeof COPY_SCRIPTS
export type Plan = Readonly<{
  lines: readonly Who[]
  /** How often each line says that it is done. */
  passes: number
  early: number
  undoings: number
  stops: number
  /** What comes in at a landing clashes. */
  clashes?: true
  /** A person or the agent may discard the copy, or have it go back. */
  closes?: true
  goesBack?: true
  /** How often it is brought back after that. */
  backs?: number
  scripts?: Partial<Scripts>
}>

/** What the one who does the landings read last, and goes by until it reads again. */
type Hand = Readonly<{
  landing: LandingId
  at: 'look' | 'early' | 'take' | 'write' | 'written'
  who: Who | null
  /** What it brings into the copy. */
  taking: Taking | null
}>

export type World = Readonly<{
  held: Held
  hand: Hand | null
  /** The pass each line waits for, and how many it asked for. */
  waits: Readonly<Record<Who, Readonly<{ pass: number | null; asked: number }>>>
  /** What is under way before a step of a line. */
  steps: Readonly<Record<Who, Taking | null>>
  /** What came into each copy was begun, and nobody was through with it yet. */
  halves: Readonly<Record<Who, CheckpointId | null>>
  /** What came in clashed, and the line was not sent back for it. */
  untold: Readonly<Record<Who, boolean>>
  told: readonly string[]
  early: number
  undoings: number
  stops: number
  backs: number
  broken: string
}>

const passOf = (who: Who, pass: number) => `${who}-pass-${pass}` as OperationId

/** Two copies of the source, as the scripts begin them. */
const BUILT: Held = WHO.reduce((held, who) => {
  const on = txnOn(held)
  const [copy, directory] = [copyOf(who), `/${who}`]
  const start = point('0')
  COPY_SCRIPTS['begin-copy'](on.txn, {
    tenant: TENANT,
    operation: `begin ${who}`,
    digest: '',
    copy,
    workspace: 'w',
    origin: { source: SOURCE, start, base: start, line: who as unknown as LineOfWork, name: who },
    branch: null,
    directory,
    as: 'plain',
    most: 9,
    atMs: 0,
  })
  const place = { node: 'n', occupancy: directory, address: directory, material: null }
  COPY_SCRIPTS['copy-built'](on.txn, { tenant: TENANT, copy, ...place, atMs: 0 })
  return { ...on.now, ends: {} }
}, NOTHING)

const STILL = { pass: null, asked: 0 }
export const START: World = {
  held: BUILT,
  hand: null,
  waits: { a: STILL, b: STILL },
  steps: { a: null, b: null },
  halves: { a: null, b: null },
  untold: { a: false, b: false },
  told: [],
  early: 0,
  undoings: 0,
  stops: 0,
  backs: 0,
  broken: '',
}

export type OfLine =
  | 'says it is done'
  | 'asks how far it is'
  | 'goes on working'
  | 'ran the check'
  | 'takes in before a step'
  | 'has taken in'
export type OfLanding = 'reads on' | 'goes on' | 'is sent back' | 'cannot' | 'met another'
export type OfOthers =
  | 'time is up'
  | 'stop'
  | 'the round of a is taken for over'
  | 'tell'
  | 'undo the first'
  | 'discard a'
  | 'bring a back'
  | 'a goes back'

const REWORK: Rework = { kind: 'markers-left', files: FILES }
const CLASHING: Rework = { kind: 'clashing', clashes: [], count: 1, source: point('source') }
const STOPPED: LandingStop = { kind: 'source-gone', reason: 'gone' }

export function commitsModel(plan: Plan) {
  const scripts: Scripts = { ...COPY_SCRIPTS, ...plan.scripts }

  function run<N extends keyof CopyScripts>(
    world: World,
    name: N,
    command: CopyScripts[N][0],
  ): readonly [World, CopyScripts[N][1]] {
    const on = txnOn(world.held)
    let broken = ''
    const { insertOperation, insertTelling } = on.txn
    const watched: WorkspaceTxn = Object.assign(on.txn, {
      insertOperation(record: OperationRecord) {
        if (record.operation in on.now.ends) broken = 'what is answered already is answered anew'
        insertOperation(record)
      },
      insertTelling(telling: OwedTelling) {
        if (world.told.includes(telling.telling) || telling.telling in on.now.tellings)
          broken = 'one is told twice'
        insertTelling(telling)
      },
    })
    const script = scripts[name] as (txn: WorkspaceTxn, asked: unknown) => CopyScripts[N][1]
    const answer = script(watched, command)
    const { held } = world
    const isOver = held.work?.hasWritten === true && on.now.work === null
    if (isOver && Object.keys(on.now.landings).length === Object.keys(held.landings).length)
      broken = 'a part is in the source and not on record'
    return [{ ...world, held: on.now, broken: world.broken || broken }, answer]
  }

  const begins = (world: World, who: Who, { left }: Taking): World => ({
    ...world,
    halves: { ...world.halves, [who]: left },
    broken:
      world.broken ||
      (world.halves[who] === null ? '' : 'half of what came in is taken for work of the copy'),
  })
  const isUntold = (world: World, who: Who, untold: boolean): World => ({
    ...world,
    untold: { ...world.untold, [who]: untold },
  })
  const through = (world: World, who: Who, named: Taking | null): World => {
    if (world.halves[who] !== (named?.left ?? null)) return world
    const now = { ...world, halves: { ...world.halves, [who]: null } }
    return named !== null && named.rework !== null ? isUntold(now, who, true) : now
  }
  const clashOf = ({ rework, left, into }: Taking) =>
    rework === null ? null : { clashes: [], own: left, source: into }

  const recordOf = ({ held }: World, who: Who) => held.copies[who]!
  const standingOf = ({ held }: World) => held.standing
  const askOf = (world: World, who: Who) =>
    standingOf(world)?.asks.find(({ copy }) => copy === copyOf(who))
  const isClosed = (world: World, who: Who) => recordOf(world, who).state.kind === 'closed'
  /** Whether it is another one than before is all that counts. */
  const nextBase = (world: World, who: Who) =>
    point(recordOf(world, who).origin.base === point('1') ? '2' : '1')
  const takingOf = (world: World, who: Who, base: CheckpointId): Taking => ({
    left: point(`${who} at ${recordOf(world, who).origin.base}`),
    into: point(`${who} is to be`),
    base,
    rework: null,
    brought: null,
    sinceMs: 0,
  })

  /** What the session of a line does each time it asks, by the same name until it hears how it ended. */
  function ask(world: World, who: Who): World {
    const { pass } = world.waits[who]
    if (pass === null || isClosed(world, who)) return world
    const name = passOf(who, pass)
    const heard = (now: World) => ({
      ...now,
      waits: { ...now.waits, [who]: { ...now.waits[who], pass: null } },
    })
    if (name in world.held.ends) return heard(world)
    if (askOf(world, who)?.pass === name) return world
    const [now, answer] = run(world, 'ask-to-land', {
      tenant: TENANT,
      copy: copyOf(who),
      pass: name,
      landing: `landing-${name}` as LandingId,
      terms: TERMS,
      about: '',
      uncheckedFor: null,
      hasChanges: true,
      marked: NO_FILES,
      at: null,
      atMs: 0,
    })
    return answer.kind === 'waiting' ? now : heard(now)
  }

  function callAway(world: World, who: Who): World {
    const named = askOf(world, who)?.pass
    const waits = { ...world.waits, [who]: { ...world.waits[who], pass: null } }
    if (named == null) return world.waits[who].pass === null ? world : { ...world, waits }
    const [now, { kind }] = run(world, 'call-away', {
      tenant: TENANT,
      copy: copyOf(who),
      pass: named,
      atMs: 0,
    })
    return kind === 'called-away' ? { ...now, waits } : world
  }

  function takeIn(world: World, who: Who): World {
    const record = recordOf(world, who)
    if (world.steps[who] !== null || isClosed(world, who)) return world
    const { base } = record.origin
    // One that was stopped on the way is gone on with, whoever began it.
    const known = record.more.taking
    if (known !== null) return { ...world, steps: { ...world.steps, [who]: known } }
    if (world.early >= plan.early) return world
    const taking = takingOf(world, who, nextBase(world, who))
    const [now, { kind }] = run(world, 'take-in', {
      copy: copyOf(who),
      from: base,
      taking,
      atMs: 0,
    })
    if (kind !== 'begun') return world
    return begins(
      { ...now, early: now.early + 1, steps: { ...now.steps, [who]: taking } },
      who,
      taking,
    )
  }

  function tookIn(world: World, who: Who): World {
    const taking = world.steps[who]
    if (taking === null) return world
    const clash = clashOf(taking)
    const command = { copy: copyOf(who), taking, base: taking.base, clash, brought: null, atMs: 0 }
    const [now, { kind }] = run(world, 'took-in', command)
    const next = { ...now, steps: { ...now.steps, [who]: null } }
    return kind === 'changed' ? through(next, who, taking) : next
  }

  function ofLine(world: World, who: Who, act: OfLine): World {
    if (world.broken !== '' || !plan.lines.includes(who)) return world
    const waiting = world.waits[who]
    switch (act) {
      case 'says it is done': {
        // The end of a round waits for what still comes into its copy.
        if (waiting.pass !== null || waiting.asked >= plan.passes) return world
        if (world.steps[who] !== null || isClosed(world, who)) return world
        const asked = waiting.asked + 1
        return ask({ ...world, waits: { ...world.waits, [who]: { pass: asked, asked } } }, who)
      }
      case 'asks how far it is':
        return ask(world, who)
      case 'goes on working':
        return callAway(world, who)
      case 'ran the check': {
        const check = askOf(world, who)?.check
        if (check == null || check.end !== null || waiting.pass === null) return world
        const { id } = check
        const end = { kind: 'passed' } as const
        const of = { tenant: TENANT, copy: copyOf(who), id, end, isPrepared: false, atMs: 0 }
        return run(world, 'check-ended', of)[0]
      }
      case 'takes in before a step':
        return waiting.pass === null ? takeIn(world, who) : world
      case 'has taken in':
        return tookIn(world, who)
    }
  }

  function readOn(world: World, atMs: number): World {
    const [turned, turn] = run(world, 'next-turn', { source: SOURCE, atMs })
    const landings = turn.over.map(({ landing }) => landing)
    const now =
      landings.length === 0 ? turned : run(turned, 'holds-let-go', { source: SOURCE, landings })[0]
    if (turn.acting === null) return { ...now, hand: null }
    if (turn.acting.kind === 'undoing') {
      const { landing } = turn.acting.ask
      const at = turn.work?.at === 'writing' ? 'write' : 'look'
      return { ...now, hand: { landing, at, who: null, taking: null } }
    }
    const { ask: asked, copy } = turn.acting
    const who = copy.copy as unknown as Who
    const at =
      turn.work?.at === 'writing'
        ? 'write'
        : copy.more.taking === null
          ? 'look'
          : copy.more.taking.by === asked.landing
            ? 'take'
            : 'early'
    const isWaiting = asked.check?.end === null && at === 'look'
    return isWaiting
      ? { ...now, hand: null }
      : { ...now, hand: { landing: asked.landing, at, who, taking: copy.more.taking } }
  }

  const workOf = (world: World, landing: LandingId): WorkInHand => ({
    source: SOURCE,
    landing,
    at: 'writing',
    seen: point('source'),
    people: point('source'),
    into: point('into'),
    aside: [],
    lookedAt: [],
    rounds: [],
    hasWritten: world.held.work?.hasWritten ?? false,
    baseIfStopped: null,
    files: FILES,
    checked: { kind: 'no-check' },
    recordedAtMs: 0,
  })

  /** One commit of the one who does the landings, after what it had read: a stop or another may have come since. */
  function goOn(world: World, act: Exclude<OfLanding, 'reads on'>): World {
    const { hand } = world
    if (hand === null) return world
    const { landing, who, at, taking } = hand
    const of = { source: SOURCE, landing, atMs: 0 }
    const then = (now: World, next: Hand | null): World => ({ ...now, hand: next })
    const written = (hasWritten: boolean) => {
      const { at: _at, source: _source, landing: _landing, ...known } = workOf(world, landing)
      const noted = { ...of, ...known, at: 'between' as const, hasWritten }
      return then(run(world, 'note-work', noted)[0], { ...hand, at: 'written' })
    }
    if (at === 'early') {
      if (act !== 'goes on' || who === null || taking === null) return world
      const { base } = taking
      const clash = clashOf(taking)
      const command = { copy: copyOf(who), taking, base, clash, brought: null, atMs: 0 }
      const [now, { kind }] = run(world, 'took-in', command)
      return then(kind === 'changed' ? through(now, who, taking) : now, null)
    }
    if (at === 'write') {
      if (act === 'goes on') return written(true)
      return act === 'cannot' ? written(workOf(world, landing).hasWritten) : world
    }
    if (who === null) {
      const isPartly = world.held.work?.hasWritten === true
      const ended = (end: Parameters<Scripts['end-undoing']>[1]['end']) => {
        const files = isPartly || end.kind === 'moved' ? FILES : NO_FILES
        return then(run(world, 'end-undoing', { ...of, end, files })[0], null)
      }
      if (at === 'look') {
        if (act === 'cannot') return ended({ kind: 'stopped', stop: STOPPED })
        if (act === 'met another')
          return ended({ kind: 'entangled', with: [], places: [], seen: null })
        if (act !== 'goes on') return world
        const command = { work: workOf(world, landing), base: null, atMs: 0 }
        return then(run(world, 'record-work', command)[0], { ...hand, at: 'write' })
      }
      if (act === 'goes on') return ended({ kind: 'moved' })
      return act === 'cannot' ? ended({ kind: 'stopped', stop: STOPPED }) : world
    }
    if (at === 'written' && act === 'goes on')
      return then(run(world, 'end-landing', { ...of, stop: null, commits: 0 })[0], null)
    // Another wrote meanwhile: it looks at the source again.
    if (at === 'written' && act === 'met another') return then(world, null)
    if (act === 'cannot')
      return then(run(world, 'end-landing', { ...of, stop: STOPPED, commits: 0 })[0], null)
    const isToBeTold =
      at === 'look'
        ? recordOf(world, who).more.isClashUntold === true
        : at === 'take' && taking !== null && taking.rework !== null
    const isSentBack = act === 'is sent back' || (act === 'goes on' && isToBeTold)
    if (isSentBack && (at === 'look' || at === 'take')) {
      const times = standingOf(world)?.queue.turns.find(({ copy }) => copy === copyOf(who))
      const base = nextBase(world, who)
      const cause = `cause ${times?.timesSentBack ?? 0}`
      const came = at === 'take' ? taking : null
      const more = { cause, rework: REWORK, base, clash: null, taking: came, brought: null }
      const [now, { kind }] = run(world, 'send-back', { ...of, ...more })
      if (kind !== 'sent-back') return then(now, null)
      return then(isUntold(through(now, who, taking), who, false), null)
    }
    if (at === 'take' && act === 'goes on' && taking !== null) {
      const { base } = taking
      const command = { ...of, taking, base, clash: null, brought: null }
      const [now, { kind }] = run(world, 'taken-in', command)
      return then(kind === 'acted' ? through(now, who, taking) : now, null)
    }
    if (at !== 'look' || isToBeTold) return world
    if (act === 'met another') {
      const isChecked = askOf(world, who)?.check?.end != null
      if (isChecked) {
        const comes = takingOf(world, who, nextBase(world, who))
        const rework = plan.clashes === true ? { cause: 'clash', asked: CLASHING } : null
        const next = { ...comes, rework }
        const [now, { kind }] = run(world, 'note-taking', { ...of, taking: next })
        if (kind !== 'acted') return then(now, null)
        return then(begins(now, who, next), { ...hand, at: 'take', taking: next })
      }
      const [id, command] = [`check of ${landing}`, 'test']
      const checkpoint = point('into')
      const asked = { id, checkpoint, prepare: null, command, askedAtMs: 0, untilMs: UP }
      return then(run(world, 'want-check', { ...of, check: asked })[0], null)
    }
    if (act !== 'goes on') return world
    const base = nextBase(world, who)
    const work = { ...workOf(world, landing), people: base }
    const [now] = run(world, 'record-work', { work, base, atMs: 0 })
    const broken = world.untold[who] ? 'what clashed is written over and nobody was told' : ''
    return then({ ...now, broken: now.broken || broken }, { ...hand, at: 'write' })
  }

  const ofLanding = (world: World, act: OfLanding): World =>
    world.broken !== '' ? world : act === 'reads on' ? readOn(world, BEFORE) : goOn(world, act)

  function undoFirst(world: World): World {
    const first = Object.values(world.held.landings).find(({ undoes }) => undoes === null)
    if (first === undefined || world.undoings >= plan.undoings) return world
    const nth = world.undoings + 1
    const [now, { kind }] = run(world, 'ask-to-undo', {
      operation: `undo-${nth}` as OperationId,
      landing: `undoing-${nth}` as LandingId,
      root: first.landing,
      toward: first.now?.isOut === true ? 'in' : 'out',
      tenant: TENANT,
      by: null,
      keepMs: 0,
      awayMs: 0,
      atMs: BEFORE,
    })
    return kind === 'accepted' ? { ...now, undoings: nth } : world
  }

  function goBack(world: World): World {
    const { origin } = recordOf(world, 'a')
    if (world.steps.a !== null || world.waits.a.pass !== null) return world
    const taking = takingOf(world, 'a', point('0'))
    const command = { copy: copyOf('a'), tenant: TENANT, from: origin.base, taking, atMs: 0 }
    const [now, { kind }] = run(world, 'go-back', command)
    if (kind !== 'begun') return world
    return begins({ ...now, steps: { ...now.steps, a: taking } }, 'a', taking)
  }

  function ofOthers(world: World, act: OfOthers): World {
    if (world.broken !== '') return world
    switch (act) {
      case 'time is up':
        return standingOf(world)?.queue.place?.untilMs == null ? world : readOn(world, UP)
      case 'stop':
        return world.stops >= plan.stops
          ? world
          : { ...world, stops: world.stops + 1, hand: null, steps: { a: null, b: null } }
      // It is not over: the session asks by the same name, and hears that it was called away.
      case 'the round of a is taken for over': {
        const pass = askOf(world, 'a')?.pass
        const of = { tenant: TENANT, copy: copyOf('a'), atMs: 0 }
        return pass == null ? world : run(world, 'call-away', { ...of, pass })[0]
      }
      case 'tell': {
        const [telling] = Object.keys(world.held.tellings)
        if (telling === undefined) return world
        const [now] = run(world, 'word-taken', { telling, taken: { kind: 'nobody' } })
        return { ...now, told: [...now.told, telling].toSorted() }
      }
      case 'undo the first':
        return undoFirst(world)
      case 'discard a': {
        if (plan.closes !== true || isClosed(world, 'a')) return world
        const why = { kind: 'discarded' } as const
        const of = { copy: copyOf('a'), tenant: TENANT, keepMs: 0, atMs: 0 }
        const more = { last: null, why, operation: null, asOfMs: null }
        return run(world, 'close-copy', { ...of, ...more })[0]
      }
      case 'bring a back': {
        if (world.backs >= (plan.backs ?? 0)) return world
        const { more, changedAtMs } = recordOf(world, 'a')
        const [now, { kind }] = run(world, 'bring-back', {
          copy: copyOf('a'),
          tenant: TENANT,
          most: 9,
          token: null,
          seen: more.lodging,
          asOfMs: changedAtMs,
          operation: null,
          atMs: BEFORE,
        })
        if (kind !== 'open') return world
        // Whoever waited in it asks anew: its round is another one.
        const { asked } = now.waits.a
        return { ...now, backs: now.backs + 1, waits: { ...now.waits, a: { pass: null, asked } } }
      }
      case 'a goes back':
        return plan.goesBack === true ? goBack(world) : world
    }
  }

  /** Every promise about a state; the empty text when all of them hold. */
  function broken(world: World): string {
    if (world.broken !== '') return world.broken
    const { held, waits, told } = world
    const standing = standingOf(world)
    const [turns, asks] = [standing?.queue.turns ?? [], standing?.asks ?? []]
    const named = (all: readonly Readonly<{ copy: InstanceId }>[]) =>
      all.map(({ copy }) => copy as string).toSorted()
    if (named(turns).join() !== named(asks).join()) return 'a turn is asked for by nobody'
    for (const who of plan.lines) {
      const { state } = recordOf(world, who)
      const turn = turns.find(({ copy }) => copy === copyOf(who))
      if (state.kind === 'landing' && turn === undefined) return 'one lands and has no turn'
      if (turn !== undefined && (turn.at === 'with-agent') === (state.kind === 'landing'))
        return 'a copy and its turn tell different things'
      if (world.halves[who] !== null && recordOf(world, who).more.taking === null)
        return 'half of what came in is on no record'
      if (world.halves[who] === null && recordOf(world, who).more.taking !== null)
        return 'what is in whole is on record as half'
      const { pass } = waits[who]
      if (pass === null || state.kind === 'closed') continue
      const name = passOf(who, pass)
      if (!(name in held.ends) && askOf(world, who)?.pass !== name)
        return 'a line waits for what nobody will answer'
    }
    const queue = standing?.queue
    if (held.work !== null && queue?.place == null && queue?.isUndoing !== true)
      return 'what is being written is nobody’s'
    const { place } = queue ?? {}
    const holder = turns.find(({ copy }) => copy === place?.copy)
    if (holder?.at === 'with-agent' && place?.untilMs == null)
      return 'an agent has the place for good'
    if (queue !== undefined && actingIn(giveTurn(queue)) !== null)
      if (held.dueMs === null) return 'one waits and nothing is due'
    for (const { landing, isPartly, undoes } of Object.values(held.landings)) {
      const telling = `${landing}:unfinished`
      if (isPartly && undoes === null && !(telling in held.tellings) && !told.includes(telling))
        return 'a landing ended half done and nobody hears of it'
    }
    return ''
  }

  /** Nothing is left to do for anybody but the agents and the people. */
  function isAtRest(world: World): boolean {
    const { held, waits, hand, steps } = world
    const standing = standingOf(world)
    const isTaking = plan.lines.some(
      who => !isClosed(world, who) && recordOf(world, who).more.taking !== null,
    )
    return (
      hand === null &&
      !isTaking &&
      plan.lines.every(who => waits[who].pass === null || isClosed(world, who)) &&
      plan.lines.every(who => steps[who] === null) &&
      Object.keys(held.tellings).length === 0 &&
      held.work === null &&
      (standing === null ||
        (standing.over.length + standing.undoings.length === 0 &&
          standing.queue.place === null &&
          standing.queue.turns.every(({ at }) => at === 'with-agent')))
    )
  }

  return { ofLine, ofLanding, ofOthers, broken, isAtRest }
}

export const endsIn = ({ held }: World): readonly LandingEnd['kind'][] =>
  Object.values(held.ends).flatMap(({ kind, value }) =>
    kind === 'land' ? [(value as LandingEnd).kind] : [],
  )
