import { createHash } from 'node:crypto'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  formNamedChat,
  formNamedDecision,
  formNamedGeneration,
  type FixedModelRequest,
  type LlmModelRequest,
  type NamedCallOrigin,
  type NamedCallRefusal,
} from '@omne-harness/model-contract'
import { batchWaitOf } from './course.ts'
import { MODELS_SOURCE } from './identities.ts'
import type { ModelsCallSource } from './port.ts'
import { OWNER, type ArgumentsOf, type CallCommand } from './protocol.ts'
import { NOW, refused, unavailable, type Refusal } from './refusals.ts'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Whose call a request is formed for: this tool call and nothing else. */
const originOf = ({ call }: ModelsCallSource): NamedCallOrigin => ({
  evidence: { owner: OWNER, record: call, revision: '1', digest: sha256(`${OWNER}:${call}`) },
  message: `msg_models_${sha256(`${call}/message`).slice(0, 40)}`,
  source: MODELS_SOURCE,
})

/** What Models adds to a refusal of Model's named call: where the agent looks next. */
const NEXT: Partial<Record<NamedCallRefusal['code'], string>> = {
  'no-such-model': ' Use search to list the models.',
  'cannot-generate': ' Use search with kind generation to list the models you can use.',
}
const NOT_A_DECISION = 'ask is not a decision: it takes state and questions; see help decide.'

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

function told({ kind, code, text }: NamedCallRefusal): Refusal {
  if (kind === 'unavailable') return unavailable(`${text} ${NOW}`)
  return refused(code === 'not-a-decision' ? NOT_A_DECISION : `${text}${NEXT[code] ?? ''}`)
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
  }
}

/** The fixed request of a call command: Model's named call forms it from what the agent gave. */
export async function requestOf(
  source: ModelsCallSource,
  args: ArgumentsOf<CallCommand>,
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const request = await formed(source, args)
  return 'failure' in request ? fail(told(request.failure)) : succeed(request.ok)
}
