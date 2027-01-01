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
} from '@omne-harness/im-contract'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { BriefOf } from './briefs.ts'
import type { WriteCommand } from './command.ts'
import type { Deps } from './deps.ts'
import { answeredIn } from './finding.ts'
import { shownAs } from './previews.ts'
import type { Word } from './records.ts'
import { later, type Register } from './register.ts'
import { jobText, jobTitle } from './told.ts'

type Came = Readonly<{
  id: string
  kind: 'made' | 'unmade'
  text: string
  files: readonly string[]
}>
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
})

function createJobReads({ store }: Pick<Deps, 'store'>, briefOf: BriefOf) {
  /** The talk that is answered here, and the note it is answered by. */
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

  /** The job this conversation does, and the talk it is for. */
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

/** What is made for colleagues, each in a conversation of its own that the person attends. */
export function createJobs(
  { store, talks, clock, limits }: Pick<Deps, 'store' | 'talks' | 'clock' | 'limits'>,
  register: Register,
  briefOf: BriefOf,
) {
  const { covered, doneBy } = createJobReads({ store }, briefOf)
  /** Writes what a step makes of a job, with what those who answer are told of it. What can no more be told there is dropped with it: the person sees the conversation that made it. */
  async function steps(tenant: string, id: string, event: JobEvent): Promise<Job | null> {
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.job(tenant, id)
      if (read.kind !== 'read' || read.value === null) return null
      const job = read.value
      const { next, word, again } = jobStep(job, event)
      const due = again ? later(clock.now(), limits.jobMs) : null
      const written = { ...job, ...next, due }
      const exchange = word === null ? null : await store.exchange(tenant, job.exchange)
      if (exchange !== null && exchange.kind !== 'read') return job
      const now = exchange?.value ?? null
      const unmade = {
        id: `job/${id}/unmade`,
        kind: 'unmade',
        text: job.wanted,
        files: [],
      } as const
      const told = now?.state === 'talking' ? wordIn(now, unmade, clock.now()) : null
      const answer = await register.write(tenant, { ...told, job: written })
      if (answer === 'repeated') await register.write(tenant, { job: written })
      if (answer !== 'stale') return answer === 'written' || answer === 'repeated' ? written : job
    }
    return null
  }

  async function opens(tenant: string, job: Job): Promise<Job | null> {
    const read = await store.exchange(tenant, job.exchange)
    if (read.kind !== 'read' || read.value === null) return job
    const exchange = read.value
    const { request, shows, wanted, session } = job
    const title = jobTitle(exchange, wanted)
    const answer = await talks
      .opensJob(tenant, { request, shows, title })
      .catch(() => 'unknown' as const)
    if (answer === 'refused') return steps(tenant, job.id, 'refused')
    if (answer !== 'open') return steps(tenant, job.id, 'going')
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

  const face: Pick<ImExchanges, 'hasPlace' | 'start' | 'give' | 'previewGive' | 'working'> = {
    async hasPlace(tenant, session) {
      const found = await covered(tenant, session)
      return found.kind === 'done' ? done(found.value.brief.shows !== null) : found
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
        job = {
          id,
          exchange: exchange.id,
          session: talks.named(tenant, request),
          request,
          wanted,
          quoted,
          shows: brief.shows,
          state: 'opening',
          given: 0,
          told: false,
          due: clock.now(),
          at: clock.now(),
          revision: 0,
        }
        const written = await register.write(tenant, { job })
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
      for (let attempt = 0; attempt < register.attempts; attempt += 1) {
        const found = await doneBy(tenant, session)
        if (found.kind !== 'done') return found
        const { job, exchange } = found.value
        const word = wordIn(
          exchange,
          { id: `job/${job.id}/${id}`, kind: 'made', text, files },
          clock.now(),
        )
        if (word === null) return refused({ kind: 'not-clear', why: 'stopped', exchange })
        const { next } = jobStep(job, 'gives')
        const answer = await register.write(tenant, {
          ...word,
          job: { ...job, ...next, due: null },
        })
        if (answer === 'written' || answer === 'repeated') return done(shownOf(found.value))
        if (answer !== 'stale') return UNAVAILABLE
      }
      return UNAVAILABLE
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
      const is = await talks.rests(tenant, job.session).catch(() => 'unknown' as const)
      await steps(tenant, id, is === 'unknown' ? 'going' : is)
    },
    /** Those whose conversation was put away are over. */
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
