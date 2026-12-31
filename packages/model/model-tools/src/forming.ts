import { createHash } from 'node:crypto'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  formNamedChat,
  formNamedDecision,
  formNamedEmbedding,
  formNamedGeneration,
  formNamedRerank,
  type FixedModelRequest,
  type LlmModelRequest,
  type NamedCallOrigin,
  type NamedCallRefusal,
} from '@omne-harness/model-contract'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { batchWaitOf } from './course.ts'
import { FREE } from './failing.ts'
import { MODELS_SOURCE } from './identities.ts'
import type { Kind } from './listing.ts'
import { modelRefused } from './naming.ts'
import type { ModelsCallSource } from './port.ts'
import { OWNER, type ArgumentsOf, type CallCommand } from './protocol.ts'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Whose call a request is formed for: this tool call and nothing else. */
const originOf = ({ call }: ModelsCallSource): NamedCallOrigin => ({
  evidence: { owner: OWNER, record: call, revision: '1', digest: sha256(`${OWNER}:${call}`) },
  message: `msg_models_${sha256(`${call}/message`).slice(0, 40)}`,
  source: MODELS_SOURCE,
})

const WANTED: Readonly<Record<CallCommand, Kind>> = {
  chat: 'llm',
  decide: 'decisions',
  generate: 'generation',
  embed: 'embedding',
  rerank: 'rerank',
}
const ABOUT_THE_MODEL: ReadonlySet<NamedCallRefusal['code']> = new Set([
  'no-such-model',
  'not-selectable',
  'cannot-generate',
  'cannot-decide',
  'cannot-embed',
  'cannot-rerank',
])

function batched<F>(
  request: Outcome<LlmModelRequest, F>,
  course: string | undefined,
): Outcome<LlmModelRequest, F> {
  const waitMs = batchWaitOf(course)
  return waitMs === null || 'failure' in request
    ? request
    : succeed({ ...request.ok, batchFirst: { waitMs } })
}

/** Through the batch interface nothing asks for the opening in time: an entry there is written and not read. */
function unkept(
  { opening, ...chat }: ArgumentsOf<'chat'>['params'],
  course: string | undefined,
): ArgumentsOf<'chat'>['params'] {
  if (opening === undefined) return chat
  return { ...chat, opening: batchWaitOf(course) === null ? opening : { ...opening, again: false } }
}

type Problems = NonNullable<NamedCallRefusal['problems']>

/** Every place to correct, that it was free, and the nearest parameters the model would take. */
function toCorrect(
  command: CallCommand,
  [first, ...rest]: Problems,
  example: unknown,
): CallFailure {
  const placed = ({ at, given: got, takes }: Problems[number]) => ({ at, got, takes })
  const problems = [placed(first), ...rest.map(placed)] as const
  const wrong = callFailureText(`Models ${command}`, { kind: 'invalid', problems })
  const free = `${FREE.charAt(0).toUpperCase()}${FREE.slice(1)}.`
  const shown = example === undefined ? '' : ` An example it takes: ${JSON.stringify(example)}`
  return { kind: 'reported', text: `${wrong} ${free}${shown}` }
}

async function told(
  source: ModelsCallSource,
  { command, params }: ArgumentsOf<CallCommand>,
  { kind, code, text, problems, example }: NamedCallRefusal,
): Promise<CallFailure> {
  if (kind === 'unavailable')
    return { kind: 'busy', why: `${text.replace(/\.$/u, '')}; ${FREE}`, again: 'later' }
  if (ABOUT_THE_MODEL.has(code)) return modelRefused(source, params.model, WANTED[command])
  if (problems !== undefined) return toCorrect(command, problems, example)
  if (code === 'denied')
    return { kind: 'denied', why: `you may not ask ${params.model}; ${FREE}`, change: null }
  return { kind: 'fault', what: text, effect: 'none' }
}

async function formed(source: ModelsCallSource, args: ArgumentsOf<CallCommand>) {
  const access = { principal: source.principal, tenant: source.tenant }
  const origin = originOf(source)
  switch (args.command) {
    case 'chat':
      return batched(
        await formNamedChat(source, access, origin, unkept(args.params, source.course)),
        source.course,
      )
    case 'decide':
      return formNamedDecision(source, access, origin, args.params)
    case 'generate':
      return formNamedGeneration(source, access, origin, args.params)
    case 'embed':
      return formNamedEmbedding(source, access, origin, args.params)
    case 'rerank':
      return formNamedRerank(source, access, origin, args.params)
  }
}

/** The fixed request of a call command: Model's named call forms it from what the agent gave. */
export async function requestOf(
  source: ModelsCallSource,
  args: ArgumentsOf<CallCommand>,
): Promise<Outcome<FixedModelRequest, CallFailure>> {
  const request = await formed(source, args)
  return 'failure' in request
    ? fail(await told(source, args, request.failure))
    : succeed(request.ok)
}
