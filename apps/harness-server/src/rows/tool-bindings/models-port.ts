import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  modelDecisionPreparationKey,
  modelGenerationPreparationKey,
  modelProfilesKey,
  modelRequestPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { createModelsAsker, type Asked } from '@omne-harness/model-tools'
import { fail } from '@omne-harness/operation-result'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { monotonicClock } from '../../shutdown.ts'
import { LISTING_REQUIREMENT_SOURCE } from '../model-access/index.ts'
import { modelToolsHolder } from '../model-tools/index.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { domainCallerOf } from './domain-caller.ts'
import { withEffort } from './models.ts'

export const MODELS_PORT = 'models'
export const CALL_RESULTS_PORT = 'call-results'

const POLL_MS = 15
/** Under the 30 s one call into the code of a plugin may take, so that the code gets the answer. */
const WAIT_MS = 25_000

const NO_TENANT: PortAnswer = { outcome: 'unavailable', reason: 'the tenant cannot be read' }

function answered(asked: Asked): PortAnswer {
  switch (asked.kind) {
    case 'done':
      return { outcome: 'done', value: asked.value as PortData }
    case 'running':
      return { outcome: 'done', value: { running: asked.call } }
    case 'refused':
      return { outcome: 'refused', reason: asked.why }
    case 'unavailable':
      return { outcome: 'unavailable', reason: asked.why }
    case 'unknown':
      return { outcome: 'unknown' }
  }
}

/** What Models does, lent to the code of plugins: as the caller of the call, on the models, keys and accounts of the tenant. */
export function modelsPort(ctx: Context): PortFactory<PortCaller> {
  return ({ principal, tenant: tenantText, plugin }) => {
    async function asker() {
      const tenant = tenantCodec.parse(tenantText)
      if (!tenant.ok) return undefined
      const verifier = toolRuntimeHolder(ctx).verifier()
      const session = (await domainCallerOf(verifier, principal, tenant.value))?.session
      return createModelsAsker({
        source: {
          principal,
          tenant: tenant.value,
          profiles: () => ctx.get(modelProfilesKey, false),
          requirement: { modalities: ['text'], source: LISTING_REQUIREMENT_SOURCE },
          runtime: () => ctx.get(modelRuntimeKey, false),
          requests: () =>
            withEffort(ctx.get(modelRequestPreparationKey, false), modelToolsHolder(ctx).chatEffort),
          decisions: () => ctx.get(modelDecisionPreparationKey, false),
          generations: () => ctx.get(modelGenerationPreparationKey, false),
          media: {
            hold: async () =>
              fail({ kind: 'unavailable', operation: 'media.hold', reason: 'the port holds none' }),
          },
        },
        work: session ?? `plugin:${plugin}`,
        asker: `plugin:${plugin}`,
        now: () => monotonicClock.now(),
        wait: ms => monotonicClock.after(ms).promise,
        pollMs: POLL_MS,
      })
    }
    const does =
      (command: 'providers' | 'search' | 'inspect' | 'chat' | 'decide' | 'generate', waitMs: number) =>
      async (input: PortData): Promise<PortAnswer> => {
        const made = await asker()
        return made === undefined ? NO_TENANT : answered(await made.ask(command, input, waitMs))
      }
    return {
      providers: does('providers', 0),
      search: does('search', 0),
      inspect: does('inspect', 0),
      decide: does('decide', WAIT_MS),
      chat: does('chat', WAIT_MS),
      generate: does('generate', 0),
      async take(input) {
        const { running } = input as { running: string }
        const made = await asker()
        return made === undefined ? NO_TENANT : answered(await made.take(running, WAIT_MS))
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
const AS_THE_TOOL = 'the params of the command of the same name of the tool Models'
const GOES_ON =
  'done with { running } when the call goes on after the wait: give it to take; refused with why; unavailable; unknown'

export const modelsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: MODELS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${MODELS_PORT}@tool-bindings`,
  item: {
    make: modelsPort(ctx),
    methods: {
      providers: {
        takes: { kind: 'object', fields: {} },
        answers: 'done with { providers }; refused; unavailable',
      },
      search: {
        takes: {
          kind: 'object',
          fields: {
            kind: optional(text, 'llm, decisions, live or generation'),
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
        takes: {
          kind: 'object',
          fields: {
            model: { shape: text, says: 'one of kind decisions' },
            ask: { shape: json, says: '{ state, questions }, each noul, choice or score' },
          },
        },
        says: AS_THE_TOOL,
        answers: `done with { answers, usage, cost }: each answer by the name of its question, with its probabilities; ${GOES_ON}`,
      },
      chat: {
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
        answers: `done with { reply, limit, usage, cost }; ${GOES_ON}`,
      },
      generate: {
        takes: {
          kind: 'object',
          fields: { model: { shape: text }, parameters: { shape: json } },
        },
        says: AS_THE_TOOL,
        answers: `done with { running } at once; ${GOES_ON}`,
      },
      take: {
        takes: { kind: 'object', fields: { running: { shape: text } } },
        answers: `what the call this plugin made ended with, once; ${GOES_ON}`,
      },
    },
    example:
      '{"port": "models", "method": "decide", "input": {"model": "<a decisions model>", "ask": {"state": "It rains.", "questions": {"wet": {"type": "noul", "instructions": "Is it wet outside?"}}}}}',
  } satisfies PortItem,
})

type Block = Readonly<{ kind?: unknown; callId?: unknown; text?: unknown; visibility?: { toModel?: unknown } }>
const PAGE_BYTES = 262_144
const PAGES = 4

/** What an earlier tool call of the session gave the model: the same words, read by the id the model is told of it. */
export function callResultsPort(ctx: Context): PortFactory<PortCaller> {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return ({ principal, tenant: tenantText }) => ({
    async asked(): Promise<PortAnswer> {
      const tenant = tenantCodec.parse(tenantText)
      if (!tenant.ok) return NO_TENANT
      const verifier = toolRuntimeHolder(ctx).verifier()
      const session = (await domainCallerOf(verifier, principal, tenant.value))?.session
      if (session === undefined) return { outcome: 'refused', reason: 'not-in-a-session' }
      const service = reader.get(sessionKey, false) as SessionService | undefined
      if (service === undefined) return { outcome: 'unavailable', reason: 'Session is not there' }
      const page = await service.history.begin({
        principal,
        tenant: tenant.value,
        session: session as SessionId,
        kinds: ['message.user'],
        from: null,
        direction: 'backward',
        pageBytes: 65_536,
      })
      if ('failure' in page) return { outcome: 'unavailable', reason: page.failure.kind }
      const [entry] = page.ok.entries
      if (entry === undefined) return { outcome: 'done', value: { words: '' } }
      const payload = JSON.parse(writeJsonText(entry.payload)) as {
        message?: { blocks?: readonly Block[] }
      }
      const words = (payload.message?.blocks ?? []).flatMap(block =>
        block.kind === 'text' && typeof block.text === 'string' ? [block.text] : [],
      )
      return { outcome: 'done', value: { words: words.join('\n').slice(0, 2000) } }
    },
    async read(input): Promise<PortAnswer> {
      const { call } = input as { call: string }
      const tenant = tenantCodec.parse(tenantText)
      if (!tenant.ok) return NO_TENANT
      const verifier = toolRuntimeHolder(ctx).verifier()
      const session = (await domainCallerOf(verifier, principal, tenant.value))?.session
      if (session === undefined) return { outcome: 'refused', reason: 'not-in-a-session' }
      const service = reader.get(sessionKey, false) as SessionService | undefined
      if (service === undefined) return { outcome: 'unavailable', reason: 'Session is not there' }
      const access = { principal, tenant: tenant.value, session: session as SessionId }
      let page = await service.history.begin({
        ...access,
        kinds: ['message.tool'],
        from: null,
        direction: 'backward',
        pageBytes: PAGE_BYTES,
      })
      for (let read = 1; ; read += 1) {
        if ('failure' in page) return { outcome: 'unavailable', reason: page.failure.kind }
        for (const entry of page.ok.entries) {
          const payload = JSON.parse(writeJsonText(entry.payload)) as {
            message?: { blocks?: readonly Block[] }
          }
          const blocks = payload.message?.blocks ?? []
          if (!blocks.some(block => block.kind === 'tool_result' && block.callId === call)) continue
          const texts = blocks.flatMap(block =>
            block.kind === 'text' && typeof block.text === 'string' && block.visibility?.toModel !== false
              ? [block.text]
              : [],
          )
          return { outcome: 'done', value: { texts } }
        }
        if (page.ok.next === null || read >= PAGES) return { outcome: 'refused', reason: 'no-such-call' }
        page = await service.history.next({ ...access, cursor: page.ok.next })
      }
    },
  })
}

export const callResultsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: CALL_RESULTS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${CALL_RESULTS_PORT}@tool-bindings`,
  item: {
    make: callResultsPort(ctx),
    methods: {
      asked: {
        takes: { kind: 'object', fields: {} },
        answers: 'done with { words }: what the person said last in this session; refused; unavailable',
      },
      read: {
        takes: {
          kind: 'object',
          fields: {
            call: { shape: text, says: 'the id of an answered call, as session.recent-tool-calls has it' },
          },
        },
        answers:
          'done with { texts }: what that call gave the model in this session; refused with no-such-call or not-in-a-session; unavailable',
      },
    },
    example: '{"port": "call-results", "method": "read", "input": {"call": "call_1"}}',
  } satisfies PortItem,
})
