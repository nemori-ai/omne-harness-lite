import {
  readBodyText,
  readSnapshot,
  refusal,
  type SyncBodyContract,
  type CategoryDisplay,
  type JsonValue,
  type Judgment,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import {
  CONVERTER_KIND_FACT,
  isDefinitionName,
  isEngineName,
  type EngineEgress,
  type EngineParameters,
} from '@omne-harness/media-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { Shape } from '@omne-harness/shape'

export const CONVERTER_CATEGORY = 'converter'

export const converterCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '转换件',
  summary: '一种媒体交给哪个转换引擎、带什么参数、内容送到哪里。',
  when: '某一种文件要先换成另一种，agent 才读得了的时候，做这一类。',
  trial:
    '发布之后在设置「转换件」里为这种媒体点它的名，再交一个这种文件：它按你写的引擎与参数转过之后再给 agent。',
  creation: '一份数据：转的是哪一种、交给哪个引擎、带什么参数、内容送到哪里。',
  authoring: [
    'A converter is data, not a directory. Publish with data, whole and minimal:',
    '{"kind":"<what it converts>","engine":"<an engine of this deployment>","parameters":{},"egress":{"kind":"in-process"}}',
    'kind is what it converts: a modality (image, voice, video, file), or a media type written as lower-case words joined by - (a name with no hyphen is refused). The name it is published under is your own choice and says nothing of the kind.',
    'engine names the engine that does the work. parameters is what that engine reads; an engine that reads nothing takes {}.',
    'egress says where the content goes: {"kind":"in-process"} converts in this process, {"kind":"host"} on the host, {"kind":"remote","destination":"https://..."} sends it to that address.',
    'Published, it converts nothing yet: a person names it for its kind in the setting media/converters. From then on a file of that kind is converted by your engine and parameters before the agent reads it.',
  ].join('\n'),
})

export type ConverterBody = Readonly<{
  /** A modality, or a media type written as an asset name. */
  kind: string
  engine: string
  parameters: EngineParameters
  egress: EngineEgress
}>

export type ConverterBodyRejection =
  | 'not-an-object'
  | 'invalid-kind'
  | 'invalid-engine'
  | 'invalid-parameters'
  | 'invalid-egress'

const schemaRead = readBodyText(
  '{"kind":"converter-body","properties":{"kind":"string","engine":"string","parameters":"object","egress":{"kind":"in-process|host|remote","destination":"string"}}}',
  {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 8,
    maxStringLength: 200,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok') throw new TypeError('converter schema text is not a document')
const schema: JsonValue = schemaRead.value

type Fields = ReadonlyMap<string, JsonValue>

/** Reads a body; the engine named need not be there now. */
export function parseConverterBody(
  body: JsonValue | undefined,
): Outcome<ConverterBody, ConverterBodyRejection> {
  const fields = fieldsOf(body)
  if (fields === undefined) return fail('not-an-object')
  const kind = nameAt(fields, 'kind', isDefinitionName)
  if (kind === undefined) return fail('invalid-kind')
  const engine = nameAt(fields, 'engine', isEngineName)
  if (engine === undefined) return fail('invalid-engine')
  const parameters = fields.get('parameters')
  if (parameters?.kind !== 'object') return fail('invalid-parameters')
  const egress = egressOf(fieldsOf(fields.get('egress')))
  if (egress === undefined) return fail('invalid-egress')
  return succeed({ kind, engine, parameters: plain(parameters), egress })
}

const text = { kind: 'text' } as const

/** What one converter looks like: which kind it converts, by which engine, with what, and where the content goes. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one converter',
  fields: {
    kind: {
      says: 'what it converts',
      shape: {
        kind: 'one-of',
        says: 'a modality, or a media type as lower-case words joined by -',
        shapes: [
          { kind: 'literal', values: ['image', 'voice', 'video', 'file'] },
          { kind: 'pattern', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)+$', says: 'a media type name' },
        ],
      },
    },
    engine: {
      shape: {
        kind: 'pattern',
        pattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$',
        says: 'an engine name',
      },
      says: 'the engine that does the work',
    },
    parameters: {
      shape: { kind: 'record', value: { kind: 'json' } },
      says: 'what that engine reads',
    },
    egress: {
      says: 'where the content goes',
      shape: {
        kind: 'one-of',
        shapes: [
          {
            kind: 'object',
            fields: { kind: { shape: { kind: 'literal', values: ['in-process', 'host'] } } },
          },
          {
            kind: 'object',
            fields: {
              kind: { shape: { kind: 'literal', values: ['remote'] } },
              destination: { shape: text },
            },
          },
        ],
      },
    },
  },
}

export function converterBodyContract(): SyncBodyContract {
  return {
    category: CONVERTER_CATEGORY,
    schema,
    shape: bodyShape,
    judge,
    deriveDeclarations(body) {
      typed(body)
      return { entries: [] }
    },
    references(body) {
      typed(body)
      return []
    },
    summarize(body, context) {
      const { kind, engine } = typed(body)
      return {
        title: context?.capabilityName ?? kind,
        description: '',
        facts: [
          { name: CONVERTER_KIND_FACT, text: kind },
          { name: '引擎', text: engine },
        ],
      }
    },
  }
}

/** The assets judge only a body they read themselves: an object literal is refused. */
function judge(body: unknown): Judgment {
  const parsed = parseConverterBody(readSnapshot(body))
  return 'ok' in parsed ? { ok: true } : refusal(parsed.failure)
}

function typed(body: JsonValue): ConverterBody {
  const parsed = parseConverterBody(body)
  if (!('ok' in parsed)) throw new TypeError(`converter body failed judgment: ${parsed.failure}`)
  return parsed.ok
}

function egressOf(fields: Fields | undefined): EngineEgress | undefined {
  const kind = textOf(fields?.get('kind'))
  if (kind === 'in-process' || kind === 'host') return { kind }
  if (kind !== 'remote') return undefined
  const destination = textOf(fields?.get('destination'))
  return destination === undefined || destination === '' ? undefined : { kind, destination }
}

function nameAt(fields: Fields, key: string, valid: (name: string) => boolean): string | undefined {
  const text = textOf(fields.get(key))
  return text !== undefined && valid(text) ? text : undefined
}

function fieldsOf(value: JsonValue | undefined): Fields | undefined {
  if (value?.kind !== 'object') return undefined
  return new Map(value.entries.map(entry => [entry.key, entry.value]))
}

function textOf(value: JsonValue | undefined): string | undefined {
  return value?.kind === 'string' ? value.value : undefined
}

function plain(value: JsonValue): EngineParameters {
  return JSON.parse(writeJsonText(value)) as EngineParameters
}
