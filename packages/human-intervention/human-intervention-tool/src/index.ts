import { createHash } from 'node:crypto'
import {
  decisionRequestDocument,
  decisionResponseDocument,
  type DecisionRequest,
  type DecisionResponse,
} from '@omne-harness/human-intervention'
import type { Adoption } from '@omne-harness/tool-contract'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import {
  defineToolWaitContract,
  describedAdoption,
  type ToolValueSchema,
  type ToolWaitContract,
} from '@omne-harness/tool-contract/provider'

export type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionRequest,
  DecisionResponse,
} from '@omne-harness/human-intervention'

const OWNER = '@omne-harness/human-intervention-tool'
/** Leaves room for the registration around the cards within one human-intervention command. */
export const DECISION_REQUEST_MAX_BYTES = 196_608
export const DECISION_RESPONSE_MAX_BYTES = 393_216

function valueSchema<T>(
  { name, revision }: Readonly<{ name: string; revision: string }>,
  document: Readonly<Record<string, unknown>>,
  maxBytes: number,
): ToolValueSchema<T> {
  const id = `${OWNER}/decision-${name}`
  const digest = `sha256:${createHash('sha256').update(JSON.stringify(document)).digest('hex')}`
  return {
    identity: { id, revision, digest },
    maxBytes,
    ref: defineSchema<T>({
      id,
      load: async () => jsonSchemaDefinition<T>({ document, numbers: 'exact-or-reject' }),
    }),
  }
}

function decisionWait(
  named: Named,
  background?: 'waits',
): ToolWaitContract<DecisionResponse, 'ask'> {
  const defined = defineToolWaitContract<DecisionResponse, 'ask'>({
    kind: 'ask',
    adoption: describedAdoption({ owner: OWNER, ...named }),
    expiry: 'forbidden',
    request: valueSchema<DecisionRequest>(
      { name: 'request', revision: '4' },
      decisionRequestDocument,
      DECISION_REQUEST_MAX_BYTES,
    ),
    response: valueSchema<DecisionResponse>(
      { name: 'response', revision: '3' },
      decisionResponseDocument,
      DECISION_RESPONSE_MAX_BYTES,
    ),
    ...(background === undefined ? {} : { background }),
  })
  if ('failure' in defined) throw new TypeError(defined.failure.reason)
  return defined.ok
}

type Named = Readonly<{ name: string; revision: string; changes: string }>
const DECISION: Named = {
  name: 'decision-wait',
  revision: '5',
  changes:
    'An inquiry card may say that it may be answered outside the application, such as in a chat.',
}
const BACKGROUND: Named = {
  name: 'background-wait',
  revision: '2',
  changes: DECISION.changes,
}
/** By this a tool hands a decision to a person and reads the answer back, in the foreground. */
export const hitlDecisionWait: ToolWaitContract<DecisionResponse, 'ask'> = decisionWait(DECISION)
/** The same question, waited for in the background: the turn goes on, and the card outlives it. */
export const hitlBackgroundWait: ToolWaitContract<DecisionResponse, 'ask'> = decisionWait(
  BACKGROUND,
  'waits',
)

const published = (named: Named): Adoption => describedAdoption({ owner: OWNER, ...named })
/** A card somebody waits for may have been registered under the revision before, which reads the same. */
const KNOWN: readonly (readonly [Adoption, 'decision' | 'background'])[] = [
  [hitlDecisionWait.adoption, 'decision'],
  [hitlBackgroundWait.adoption, 'background'],
  [
    published({
      name: 'decision-wait',
      revision: '4',
      changes:
        'An inquiry card may carry a detail. A form card may offer to remember, and its answer says whether the person ticked it.',
    }),
    'decision',
  ],
  [
    published({ name: 'background-wait', revision: '1', changes: 'First published.' }),
    'background',
  ],
]
const FIELDS = ['owner', 'name', 'revision', 'digest'] as const
export const decisionWaitOf = (contract: Adoption): 'decision' | 'background' | undefined =>
  KNOWN.find(([known]) => FIELDS.every(field => known[field] === contract[field]))?.[1]
