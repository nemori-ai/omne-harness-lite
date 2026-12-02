import { createHash } from 'node:crypto'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import type { ToolProgramAccess, ToolReturnDeclaration } from '@omne-harness/tool-contract'
import { describedAdoption, type ToolProgramOutput } from '@omne-harness/tool-contract/provider'
import { schedulesAdoption, tree } from './protocol.ts'

const OWNER = '@omne-harness/schedule-tools'
const DATA_MAX_BYTES = 1024 * 1024
const LIMITS = {
  maxBytes: DATA_MAX_BYTES,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: DATA_MAX_BYTES,
  maxNumberLength: 32,
}

const string = { type: 'string' } as const
const stringOrNull = { type: ['string', 'null'] } as const
const object = { type: 'object' } as const
const objectOrNull = { type: ['object', 'null'] } as const
const SUMMARY = {
  schedule: string,
  label: string,
  control: string,
  revision: { type: 'integer' },
  author: string,
  next: objectOrNull,
  subscription: object,
} as const
const SUMMARY_REQUIRED = ['schedule', 'label', 'control', 'revision', 'author', 'next'] as const
const written = {
  type: 'object',
  required: [...SUMMARY_REQUIRED, 'operation'],
  properties: { ...SUMMARY, operation: string },
} as const
/** The value of each open command is the one its text shows after the head line. */
const DOCUMENTS = {
  Schedules: {
    pause: written,
    resume: written,
    show: {
      type: 'object',
      required: [...SUMMARY_REQUIRED, 'definition'],
      properties: { ...SUMMARY, definition: object },
    },
  },
  Jobs: {
    start: {
      type: 'object',
      required: ['job', 'state', 'outcome', 'stop', 'acceptedAt', 'schedule', 'slot', 'work'],
      properties: {
        job: string,
        state: string,
        outcome: stringOrNull,
        stop: string,
        acceptedAt: string,
        schedule: stringOrNull,
        slot: stringOrNull,
        work: objectOrNull,
        reason: stringOrNull,
        where: objectOrNull,
        steps: { type: 'array', items: string },
      },
    },
  },
} as const
type Tool = keyof typeof DOCUMENTS
type Document = Readonly<Record<string, unknown>>
type Documents = Readonly<Record<string, Document>>

const documentOf = (tool: Tool, name: string): Document | undefined =>
  (DOCUMENTS[tool] as Documents)[name]

export const programAccessOf = (tool: Tool, name: string): ToolProgramAccess =>
  documentOf(tool, name) === undefined ? { kind: 'closed' } : { kind: 'open', unless: [] }

const sha256 = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')}`
const identityOf = (id: string, document: Document) => ({
  id,
  revision: '1',
  digest: sha256(JSON.stringify(document)),
})
const dataContract = describedAdoption({
  owner: OWNER,
  name: 'program-data-json',
  revision: '1',
  changes: 'The value a Schedules or Jobs command gives a program: the JSON its done text shows.',
})

type Ordinary = Extract<ToolReturnDeclaration, { kind: 'ordinary' }>

/** The return of a command: an open one also declares the value a program gets. */
export function returnsOf(tool: Tool, name: string, text: Ordinary): Ordinary {
  const document = documentOf(tool, name)
  if (document === undefined) return text
  return {
    ...text,
    program: {
      kind: 'json',
      contract: dataContract,
      schema: identityOf(`${OWNER}/program/${tool}/${name}`, document),
      definition: { schema: tree(document), vocabulary: schedulesAdoption, descriptions: [] },
      maxBytes: DATA_MAX_BYTES,
      external: false,
    },
  }
}

const DONE = /^done [A-Za-z]+ [a-z]+\n/u

/** A done text is its head line and the JSON of its value: a program gets that value; any other line has none. */
export function programOf(tool: Tool, name: string): ToolProgramOutput<string> {
  const document = documentOf(tool, name)
  if (document === undefined) return { kind: 'none' }
  const id = `${OWNER}/program/${tool}/${name}`
  return {
    kind: 'json',
    adoption: dataContract,
    schema: {
      identity: identityOf(id, document),
      maxBytes: DATA_MAX_BYTES,
      ref: defineSchema<unknown>({
        id,
        load: async () => jsonSchemaDefinition<unknown>({ document, numbers: 'exact-or-reject' }),
      }),
    },
    encode(text) {
      const head = DONE.exec(text)
      if (head === null) return succeed(null)
      const read = readJsonText(text.slice(head[0].length), LIMITS)
      return read.kind === 'ok' ? succeed(read.value) : fail({ reason: 'data-not-bounded-json' })
    },
  }
}
