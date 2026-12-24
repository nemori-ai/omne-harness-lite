import type { ArgumentsOf } from './protocol.ts'
import { MODELS_BATCH_FIRST_SETTING, MODELS_BATCH_WAIT_SETTING } from './settings.ts'

type Question = Pick<ArgumentsOf<'chat' | 'decide'>, 'command' | 'params'>

/** The way a question to a model goes out first, settled before the call is accepted. */
export type AskCourse =
  | Readonly<{ kind: 'batch'; waitMs: number }>
  | Readonly<{ kind: 'normal'; why: 'plain' | 'model' | 'media' }>

const NORMAL: Readonly<Record<'plain' | 'model' | 'media', string>> = {
  plain: '.',
  model: ': the tenant prefers the batch interface, but this model is not offered through it.',
  media:
    ': the tenant prefers the batch interface, but it does not take the media of this question.',
}

function minutes(milliseconds: number): string {
  const count = milliseconds / 60_000
  return count === 1 ? '1 minute' : `${count} minutes`
}

/** What the agent reads of the course of its question when the call goes to the background. */
export function courseNote({ command, params }: Question, course: AskCourse): string {
  const asks = `Models ${command} asks ${params.model}`
  if (course.kind === 'normal') return `${asks} with a normal request${NORMAL[course.why]}`
  return `${asks} through the provider's batch interface first, as the tenant set for Models: it costs less and often takes several minutes. If the batch fails or gives nothing within ${minutes(course.waitMs)}, the same question goes out by itself as a normal request.`
}

/** Settles how a question goes out, once, before it is accepted. `offered` is asked only when the answer turns on it; null: it cannot be told now, and nothing is claimed of the model. */
export async function settleCourse(
  question: Question,
  settings: ReadonlyMap<string, unknown>,
  offered: (model: string) => Promise<boolean | null>,
): Promise<AskCourse> {
  const waitMs = settings.get(MODELS_BATCH_WAIT_SETTING)
  const wanted = settings.get(MODELS_BATCH_FIRST_SETTING) === true && typeof waitMs === 'number'
  if (question.command !== 'chat' || !wanted) return { kind: 'normal', why: 'plain' }
  const through = await offered(question.params.model)
  if (through !== true) return { kind: 'normal', why: through === null ? 'plain' : 'model' }
  const { params } = question
  const pictured =
    ('media' in params && params.media !== undefined) ||
    ('opening' in params && params.opening?.media !== undefined)
  return pictured ? { kind: 'normal', why: 'media' } : { kind: 'batch', waitMs }
}

/** The course as the request of the call keeps it; a normal one needs no keeping. */
export function courseText(course: AskCourse): string | undefined {
  return course.kind === 'batch' ? JSON.stringify({ batchWaitMs: course.waitMs }) : undefined
}

/** How long the batch interface is given first, by the course kept with the call; null: a normal request. */
export function batchWaitOf(kept: string | undefined): string | null {
  if (kept === undefined) return null
  const value: unknown = JSON.parse(kept)
  const wait = typeof value === 'object' && value !== null && Reflect.get(value, 'batchWaitMs')
  if (typeof wait !== 'number') throw new TypeError('the course kept with the call is not one')
  return String(wait)
}
