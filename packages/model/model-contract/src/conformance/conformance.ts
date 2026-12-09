import { admissionChecks } from './conformance-admission.ts'
import { boundedSubject } from './conformance-bounded.ts'
import { contactChecks } from './conformance-contact.ts'
import { controlChecks } from './conformance-control.ts'
import { DEFAULT_CONSUMER, DEFAULT_REQUEST } from './conformance-defaults.ts'
import { within } from './conformance-kit.ts'
import { liveChecks } from './conformance-live.ts'
import { observationChecks } from './conformance-observation.ts'
import { routeChecks } from './conformance-routes.ts'
import { settlementChecks } from './conformance-settlement.ts'
import { transportChecks } from './conformance-transport.ts'
import {
  ConformanceFailure,
  ConformanceSkip,
  type Check,
  type ConformanceOptions,
  type ConformanceReport,
  type ConformanceSubject,
  type ObligationResult,
  type Requirement,
  type Scene,
} from './conformance-types.ts'

const DEFAULT_WAIT_MS = 1000

function checksOf<P>(): readonly Check<P>[] {
  return [
    ...admissionChecks<P>(),
    ...settlementChecks<P>(),
    ...controlChecks<P>(),
    ...contactChecks<P>(),
    ...observationChecks<P>(),
    ...routeChecks<P>(),
    ...transportChecks<P>(),
    ...liveChecks<P>(),
  ]
}

function unmet<P>(subject: ConformanceSubject<P>, requires: readonly Requirement[]): string[] {
  return requires.filter(name => partOf(subject, name) === undefined)
}

function partOf<P>(subject: ConformanceSubject<P>, name: Requirement): unknown {
  if (name === 'transport') return subject.transport
  if (name === 'live-direct') return subject.live?.direct
  return name === 'live' ? subject.live : subject.hooks?.[name]
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function verdictOf(error: unknown): Pick<ObligationResult, 'status' | 'detail'> {
  if (error instanceof ConformanceSkip) return { status: 'not-applicable', detail: error.message }
  if (error instanceof ConformanceFailure) return { status: 'fail', detail: error.message }
  return { status: 'fail', detail: `the subject threw ${describe(error)}` }
}

type Built<P> = Readonly<{ subject: ConformanceSubject<P> }> | Readonly<{ detail: string }>

async function build<P>(options: ConformanceOptions<P>, waitMs: number): Promise<Built<P>> {
  try {
    const subject = await within(waitMs, (async () => options.subject())(), 'the subject factory')
    return { subject }
  } catch (error) {
    const detail =
      error instanceof ConformanceFailure
        ? error.message
        : `the subject factory threw ${describe(error)}`
    return { detail }
  }
}

async function release<P>(subject: ConformanceSubject<P>, waitMs: number): Promise<string | null> {
  try {
    await within(waitMs, (async () => subject.dispose?.())(), 'the dispose of the subject')
    return null
  } catch (error) {
    return error instanceof ConformanceFailure
      ? error.message
      : `the dispose of the subject threw ${describe(error)}`
  }
}

function withReleaseFailure(result: ObligationResult, reason: string): ObligationResult {
  return {
    ...result,
    status: 'fail',
    detail: result.status === 'fail' ? `${result.detail}; also ${reason}` : reason,
  }
}

async function runBody<P>(
  subject: ConformanceSubject<P>,
  check: Check<P>,
  waitMs: number,
): Promise<ObligationResult> {
  const absent = unmet(subject, check.requires)
  if (absent.length > 0) {
    return {
      obligation: check.name,
      status: 'not-applicable',
      detail: `the subject gives no ${absent.join(', ')}`,
    }
  }
  const scene: Scene<P> = {
    subject: boundedSubject(subject, waitMs),
    request: subject.request ?? DEFAULT_REQUEST,
    consumer: subject.consumer ?? DEFAULT_CONSUMER,
    waitMs,
  }
  try {
    await check.run(scene)
    return { obligation: check.name, status: 'pass', detail: '' }
  } catch (error) {
    return { obligation: check.name, ...verdictOf(error) }
  }
}

async function runCheck<P>(
  options: ConformanceOptions<P>,
  check: Check<P>,
  waitMs: number,
): Promise<ObligationResult> {
  const built = await build(options, waitMs)
  if ('detail' in built) return { obligation: check.name, status: 'fail', detail: built.detail }
  const result = await runBody(built.subject, check, waitMs)
  const failed = await release(built.subject, waitMs)
  return failed === null ? result : withReleaseFailure(result, failed)
}

export async function checkModelProviderConformance<P>(
  options: ConformanceOptions<P>,
): Promise<ConformanceReport> {
  const waitMs = options.waitMs ?? DEFAULT_WAIT_MS
  if (!Number.isSafeInteger(waitMs) || waitMs < 1)
    throw new RangeError('waitMs must be a positive integer number of milliseconds')
  const results: ObligationResult[] = []
  for (const check of checksOf<P>()) results.push(await runCheck(options, check, waitMs))
  return { ok: results.every(result => result.status !== 'fail'), results }
}
