import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { Asked, createModelsAsking } from '@omne-harness/model-tools'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import { MODELS_CONSENT } from '../../entry/plugin-consents.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'
import { askerOf } from './asker.ts'

export const MODELS_PORT = 'models'

/** Under the 30 s one call into the code of a plugin may take, so that the code gets the answer. */
const WAIT_MS = 25_000

type Asking = ReturnType<typeof createModelsAsking>
type Command =
  | 'providers'
  | 'search'
  | 'inspect'
  | 'chat'
  | 'decide'
  | 'embed'
  | 'rerank'
  | 'generate'

const away = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })

function answered(asked: Asked): PortAnswer {
  switch (asked.kind) {
    case 'done':
      return { outcome: 'done', value: asked.value as PortData }
    case 'running':
      return { outcome: 'done', value: { running: asked.call } }
    case 'refused':
      return { outcome: 'refused', reason: asked.why }
    case 'unavailable':
      return away(asked.why)
    case 'unknown':
      return { outcome: 'unknown' }
  }
}

/** The models of the tenant lent to plugins: what the tool Models does, as the caller of the call and on the account of its session. */
export function modelsPort(ctx: Context, asking: Asking): PortFactory<PortCaller> {
  return ({ principal, tenant: tenantRef, plugin }) => {
    async function asker() {
      const tenant = tenantCodec.parse(tenantRef)
      if (!tenant.ok) return 'the tenant cannot be read'
      const verifier = toolRuntimeHolder(ctx).verifier()
      const work = await verifySessionWork(verifier, principal, tenant.value)
      if (work.kind === 'unavailable') return work.diagnostic
      const who = `plugin:${plugin}`
      const identity = { work: work.kind === 'session' ? work.session : who, asker: who }
      return askerOf(ctx, asking, { principal, tenant: tenant.value }, identity)
    }
    const does =
      (command: Command, waitMs = WAIT_MS) =>
      async (input: PortData): Promise<PortAnswer> => {
        const made = await asker()
        return typeof made === 'string'
          ? away(made)
          : answered(await made.ask(command, input, waitMs))
      }
    return {
      providers: does('providers'),
      search: does('search'),
      inspect: does('inspect'),
      decide: does('decide'),
      chat: does('chat'),
      embed: does('embed'),
      rerank: does('rerank'),
      generate: does('generate'),
      async take(input) {
        const { running } = input as { running: string }
        const made = await asker()
        return typeof made === 'string' ? away(made) : answered(await made.take(running, WAIT_MS))
      },
    }
  }
}

const text = { kind: 'text' } as const
const json = { kind: 'json' } as const
const optional = (shape: typeof text | typeof json, says?: string) => ({
  shape,
  optional: true as const,
  ...(says === undefined ? {} : { says }),
})
const AS_THE_TOOL = 'as the command of the tool Models'
const ENDS = 'refused with why; unavailable, also when it did not end in 25 s; unknown'

export const modelsPortEntry = (ctx: Context, asking: Asking) => ({
  point: PORTS_POINT,
  key: MODELS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${MODELS_PORT}@model-tools`,
  item: {
    make: modelsPort(ctx, asking),
    methods: {
      providers: {
        takes: { kind: 'object', fields: {} },
        answers: 'done with { providers }; refused; unavailable',
      },
      search: {
        takes: {
          kind: 'object',
          fields: {
            kind: optional(text, 'llm, decisions, live, generation, embedding or rerank'),
            input: optional(json),
            output: optional(json),
          },
        },
        says: AS_THE_TOOL,
        answers: 'done with { models, supply }; refused; unavailable',
      },
      inspect: {
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text },
            kind: optional(text),
            values: optional(text),
            after: optional(text),
            limit: optional(json),
          },
        },
        says: AS_THE_TOOL,
        answers: 'done with { models }; refused; unavailable',
      },
      decide: {
        carriesCredential: true,
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text, says: 'one of kind decisions' },
            ask: { shape: json, says: '{ state, questions }, each noul, choice or score' },
          },
        },
        says: AS_THE_TOOL,
        answers: `done with { answers, usage, cost }: each answer by the name of its question, with its probabilities; ${ENDS}`,
      },
      chat: {
        carriesCredential: true,
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text },
            prompt: { shape: text },
            system: optional(text),
            media: optional(json),
            opening: optional(json),
            maxOutputTokens: optional(json),
            reasoningEffort: optional(text),
            output: optional(json, 'a JSON Schema the reply is held to'),
          },
        },
        says: AS_THE_TOOL,
        answers: `done with { reply, limit, usage, cost }; ${ENDS}`,
      },
      embed: {
        carriesCredential: true,
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text, says: 'one of kind embedding' },
            items: { shape: json, says: 'a list of texts, content references, or lists of those' },
            purpose: optional(text, 'one of the purposes inspect gives'),
            dimensions: optional(json),
            documents: optional(json),
            form: optional(text),
          },
        },
        says: AS_THE_TOOL,
        answers: `done with { space, dimensions, vectors, usage, cost }: a vector of unit length for each item, in their order, to compare only with vectors of the same space and dimensions; ${ENDS}`,
      },
      rerank: {
        carriesCredential: true,
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text, says: 'one of kind rerank' },
            query: { shape: json, says: 'a text, a content reference, or a list of those' },
            documents: { shape: json, says: 'a list of such' },
            top: optional(json),
            instructions: optional(text),
          },
        },
        says: AS_THE_TOOL,
        answers: `done with { ranking, usage, cost }: { document, score } by the place of each in documents, the best first; a score compares within this answer only; ${ENDS}`,
      },
      generate: {
        carriesCredential: true,
        takes: {
          kind: 'object',
          fields: { model: { shape: text }, parameters: { shape: json } },
        },
        says: AS_THE_TOOL,
        answers:
          'done with { running } at once: give it to take; refused with why; unavailable; unknown',
      },
      take: {
        takes: { kind: 'object', fields: { running: { shape: text } } },
        answers:
          'done with { products }, once; done with { running } while it goes on: take it again; refused with why, also for a call of another or one kept no longer (30 minutes); unavailable; unknown',
      },
    },
    example:
      '{"port": "models", "method": "decide", "input": {"model": "<a decisions model>", "ask": {"state": "It rains.", "questions": {"wet": {"type": "noul", "instructions": "Is it wet outside?"}}}}}',
    consent: MODELS_CONSENT,
  } satisfies PortItem,
})
