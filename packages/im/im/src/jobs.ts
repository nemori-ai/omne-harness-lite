import {
  jobStep,
  stepOf,
  type Brief,
  type Exchange,
  type GivePreview,
  type Given,
  type ImExchanges,
  type ImOutcome,
  type Job,
  type JobAsked,
  type JobEvent,
  type NotBegun,
} from '@omne-harness/im-contract'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { BriefOf } from './briefs.ts'
import type { WriteCommand } from './command.ts'
import type { Deps } from './deps.ts'
import { answeredIn } from './finding.ts'
import { shownAs } from './previews.ts'
import type { Word } from './records.ts'
import { later, type Register } from './register.ts'
import { owedOf } from './taking-down.ts'
import { jobText, jobTitle } from './told.ts'

type Came = Readonly<{
  id: string
  kind: 'made' | 'unmade'
  text: string
  files: readonly string[]
}>
const LOOKS_LEFT_OUT = 20
const NEW = {
  state: 'opening',
  given: 0,
  told: false,
  due: null,
  at: '',
  revision: 0,
} as const
const COMING = { kind: 'colleague', addressed: true, brief: true } as const

/** What came of a job goes in as a word of the talk: whoever answers has to have read it before they say more, and it arrives once. */
function wordIn(now: Exchange, { id, kind, text, files }: Came, at: string): WriteCommand | null {
  const step = stepOf(now, COMING)
  if (step.kind === 'barred' || step.along.word !== 'give') return null
  const next = step.kind === 'to' ? step.next : now
  const no = now.heard + 1
  const word: Word = {
    id,
    account: now.account,
    exchange: now.id,
    no,
    kind,
    of: null,
    from: { id: '', name: '做好的东西', kind: 'bot' },
    own: false,
    meanwhile: false,
    text,
    files: files.map(name => ({ name, type: '' })),
    at,
  }
  return { exchange: { ...next, heard: no, lastAt: at }, word }
}

const shownOf = ({ job, exchange }: Readonly<{ job: Job; exchange: Exchange }>): GivePreview => ({
  to: shownAs(exchange.place, exchange.with?.name ?? exchange.place.name),
  outside: exchange.outsiders,
  wanted: job.wanted,
  lands: job.copy === 'held',
})

function createJobReads({ store }: Pick<Deps, 'store'>, briefOf: BriefOf) {
  async function covered(
    tenant: string,
    session: string,
  ): Promise<ImOutcome<Readonly<{ exchange: Exchange; brief: Brief }>>> {
    const found = await answeredIn(store, tenant, session)
    if (found.kind !== 'done') return found
    const exchange = found.value
    const brief = await briefOf(tenant, exchange)
    if (brief.kind !== 'read') return UNAVAILABLE
    return brief.value === null
      ? refused({ kind: 'answers-nobody' })
      : done({ exchange, brief: brief.value })
  }

  async function doneBy(
    tenant: string,
    session: string,
  ): Promise<ImOutcome<Readonly<{ job: Job; exchange: Exchange }>>> {
    const jobs = await store.jobs(tenant)
    if (jobs.kind !== 'read') return UNAVAILABLE
    const job = jobs.value.find(each => each.session === session)
    if (job === undefined) return refused({ kind: 'does-no-job' })
    const read = await store.exchange(tenant, job.exchange)
    if (read.kind !== 'read') return UNAVAILABLE
    const exchange = read.value
    if (exchange === null) return refused({ kind: 'does-no-job' })
    if (exchange.state === 'taken' || exchange.state === 'stopped') {
      const why = exchange.state === 'taken' ? 'taken-over' : 'stopped'
      return refused({ kind: 'not-clear', why, exchange })
    }
    const brief = await briefOf(tenant, exchange)
    if (brief.kind !== 'read') return UNAVAILABLE
    const stopped = { ...exchange, state: 'stopped', why: 'no-brief' } as const
    return brief.value === null
      ? refused({ kind: 'not-clear', why: 'stopped', exchange: stopped })
      : done({ job, exchange })
  }
  return { covered, doneBy }
}

/** What a step makes of a job, with what those who answer are told of it. What can no more be told there is dropped with it: the person sees the conversation that made it. Null: it cannot be read now. */
function createSteps(
  { store, clock, limits }: Pick<Deps, 'store' | 'clock' | 'limits'>,
  register: Register,
) {
  async function stepped(
    tenant: string,
    job: Job,
    event: JobEvent,
  ): Promise<(WriteCommand & Readonly<{ job: Job }>) | null> {
    const { next, word, again } = jobStep(job, event)
    const after = (looks: number) => later(clock.now(), looks * limits.jobMs)
    const isLetting = job.copy === 'letting'
    const written = { ...job, ...next, due: again || isLetting ? after(1) : null }
    if (word === null) return { job: written }
    const read = await store.exchange(tenant, job.exchange)
    if (read.kind !== 'read') return null
    const exchange = read.value
    // While the person has the talk nobody can be told: it is looked at again once they may have handed it back.
    if (exchange?.state === 'taken') return { job: { ...job, due: after(LOOKS_LEFT_OUT) } }
    if (exchange?.state !== 'talking') return { job: written }
    const unmade = {
      id: `job/${job.id}/unmade`,
      kind: 'unmade',
      text: job.wanted,
      files: [],
    } as const
    return { ...wordIn(exchange, unmade, clock.now()), job: written }
  }

  async function notBegun(tenant: string, job: Job, why: NotBegun) {
    const read = await store.exchange(tenant, job.exchange)
    if (read.kind !== 'read' || read.value === null) return {}
    const about = { who: '', text: job.wanted, at: clock.now() }
    return { owes: [{ ...owedOf('not-begun', job.id, read.value, about), why }] }
  }

  async function steps(
    tenant: string,
    id: string,
    event: JobEvent,
    why: NotBegun | null = null,
  ): Promise<Job | null> {
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.job(tenant, id)
      if (read.kind !== 'read' || read.value === null) return null
      const command = await stepped(tenant, read.value, event)
      if (command === null) return read.value
      const owes = why === null ? {} : await notBegun(tenant, command.job, why)
      const answer = await register.write(tenant, { ...command, ...owes })
      if (answer === 'written') return command.job
      if (answer === 'repeated') {
        await register.write(tenant, { job: command.job })
        return command.job
      }
      if (answer !== 'stale') return read.value
    }
    return null
  }
  return steps
}

/** What is made for colleagues, each in a conversation of its own that the person attends. */
export function createJobs(
  { store, talks, clock, limits }: Pick<Deps, 'store' | 'talks' | 'clock' | 'limits'>,
  register: Register,
  briefOf: BriefOf,
) {
  const { covered, doneBy } = createJobReads({ store }, briefOf)
  const steps = createSteps({ store, clock, limits }, register)
  async function opens(tenant: string, job: Job): Promise<Job | null> {
    const read = await store.exchange(tenant, job.exchange)
    if (read.kind !== 'read' || read.value === null) return job
    const exchange = read.value
    const { request, shows, wanted, session, copy } = job
    const title = jobTitle(exchange, wanted)
    const answer = await talks
      .opensJob(tenant, { request, shows, title, isApart: copy !== undefined })
      .catch(() => 'unknown' as const)
    const isLate = Date.parse(clock.now()) - Date.parse(job.at) >= limits.beginsWithinMs
    if (answer === 'unknown')
      return isLate ? steps(tenant, job.id, 'refused', 'no-answer') : steps(tenant, job.id, 'going')
    if (answer !== 'open') return steps(tenant, job.id, 'refused', answer)
    const said = await talks
      .say(tenant, {
        session,
        request: `${request}/asked`,
        text: jobText(exchange, job),
        about: 'notice',
      })
      .catch(() => 'unknown' as const)
    return steps(tenant, job.id, said === 'sent' ? 'opened' : said === 'gone' ? 'gone' : 'going')
  }

  async function letsLand(tenant: string, id: string): Promise<void> {
    const read = await store.job(tenant, id)
    if (read.kind !== 'read' || read.value?.copy !== 'letting') return
    const is = await talks.letsLand(tenant, read.value.session).catch(() => 'unknown' as const)
    const next: Job =
      is === 'let'
        ? { ...read.value, copy: 'let', due: null }
        : { ...read.value, due: later(clock.now(), limits.jobMs) }
    await register.write(tenant, { job: next })
  }

  const face: Pick<ImExchanges, 'placeOf' | 'start' | 'give' | 'previewGive' | 'working'> = {
    async placeOf(tenant, session) {
      const found = await covered(tenant, session)
      if (found.kind !== 'done') return found
      const { shows } = found.value.brief
      return done(shows === null ? 'none' : shows.madeThere === true ? 'workspace' : 'copy')
    },
    async start(tenant, { id, session, wanted, quoted }: JobAsked) {
      const before = await store.job(tenant, id)
      if (before.kind !== 'read') return UNAVAILABLE
      let job = before.value
      if (job === null) {
        const found = await covered(tenant, session)
        if (found.kind !== 'done') return found
        const { exchange, brief } = found.value
        if (brief.shows === null) return refused({ kind: 'no-place' })
        const request = `im/job/${id}`
        const { shows } = brief
        const maker = { session: talks.named(tenant, request), request }
        const where = shows.madeThere === true ? { shows } : { shows, copy: 'held' as const }
        job = { ...NEW, id, ...maker, exchange: exchange.id, ...where, wanted, quoted }
        job = { ...job, due: clock.now(), at: clock.now() }
        let written = await register.write(tenant, { job })
        // Written again it is the same job: the first may have arrived.
        if (written === 'unknown') written = await register.write(tenant, { job })
        if (written === 'unknown') throw new Error('whether it is started is not known')
        if (written !== 'written' && written !== 'stale') return UNAVAILABLE
      }
      const now = job.state === 'opening' ? await opens(tenant, job) : job
      return done(now?.state === 'working' ? 'started' : 'starting')
    },
    async previewGive(tenant, session) {
      const found = await doneBy(tenant, session)
      return found.kind === 'done' ? done(shownOf(found.value)) : found
    },
    async give(tenant, { id, session, text, files }: Given) {
      let isLost = false
      const lost = (): never => {
        throw new Error('whether it was handed over is not known')
      }
      for (let attempt = 0; attempt < register.attempts; attempt += 1) {
        const found = await doneBy(tenant, session)
        if (found.kind !== 'done') return isLost ? lost() : found
        const { job, exchange } = found.value
        const word = wordIn(
          exchange,
          { id: `job/${job.id}/${id}`, kind: 'made', text, files },
          clock.now(),
        )
        if (word === null) return refused({ kind: 'not-clear', why: 'stopped', exchange })
        const { next } = jobStep(job, 'gives')
        const isHeld = job.copy === 'held'
        const given: Job = { ...job, ...next, due: job.copy === 'letting' ? job.due : null }
        const answer = await register.write(tenant, {
          ...word,
          job: isHeld ? { ...given, copy: 'letting', due: clock.now() } : given,
        })
        if (answer === 'written' || answer === 'repeated') {
          await letsLand(tenant, job.id)
          return done(shownOf(found.value))
        }
        // Once it may have arrived, only the same one written again tells: a new call would bring it twice.
        isLost ||= answer === 'unknown'
        if (answer === 'unavailable' && !isLost) return UNAVAILABLE
      }
      return isLost ? lost() : UNAVAILABLE
    },
    async working(tenant) {
      const read = await store.jobs(tenant)
      return read.kind === 'read'
        ? { kind: 'read', value: read.value.map(({ session }) => session) }
        : read
    },
  }

  return {
    face,
    async looksAfter(tenant: string, id: string): Promise<void> {
      const read = await store.job(tenant, id)
      if (read.kind !== 'read' || read.value === null) return
      const job = read.value
      if (job.state === 'opening') return void (await opens(tenant, job))
      if (job.copy === 'letting') return letsLand(tenant, id)
      const is = await talks.rests(tenant, job.session).catch(() => 'unknown' as const)
      await steps(tenant, id, is === 'unknown' ? 'going' : is === 'failed' ? 'rests' : is)
    },
    async tidies(tenant: string): Promise<void> {
      const read = await store.jobs(tenant)
      for (const { id, session, state } of read.kind === 'read' ? read.value : []) {
        if (state !== 'working') continue
        const is = await talks.rests(tenant, session).catch(() => 'unknown' as const)
        if (is === 'gone') await steps(tenant, id, 'gone')
      }
    },
  }
}
export type Jobs = ReturnType<typeof createJobs>
