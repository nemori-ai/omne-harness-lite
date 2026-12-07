import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { Adoption } from '@omne-harness/session-contract'
import { agentAdoptionsConfig, type AgentAdoptionsConfig } from './config.ts'
import { canonicalText, type DefinitionMappingEntry } from './definition-mappings.ts'
import { buildTable, type MappingTable } from './table.ts'

type Item = AgentAdoptionsConfig['mappings'][number]

export type ServedRead =
  | Readonly<{ kind: 'served'; table: MappingTable; entry: DefinitionMappingEntry }>
  | Readonly<{ kind: 'never' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

// What deployments on this state served, by exact candidate, kept past the release that served it (AC-14).
export type ServedDefinitions = Readonly<{
  keep(mappings: readonly Item[]): Promise<void>
  read(candidate: Adoption): Promise<ServedRead>
}>

export const servedNone: ServedDefinitions = Object.freeze({
  keep: async () => {},
  read: async (): Promise<ServedRead> => ({ kind: 'never' }),
})

export const SERVED_DEFINITIONS_DIRECTORY = 'served-definitions'

const keyOf = (candidate: Adoption): string =>
  createHash('sha256').update(canonicalText(candidate)).digest('hex')

const missing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function keepText(file: string, text: string): Promise<void> {
  const held = await readFile(file, 'utf8').catch((error: unknown) => {
    if (missing(error)) return undefined
    throw error
  })
  if (held === text) return
  const written = `${file}.${randomUUID()}.tmp`
  await writeFile(written, text, { encoding: 'utf8', flush: true })
  await rename(written, file)
}

async function readServed(file: string, candidate: Adoption): Promise<ServedRead> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (missing(error)) return { kind: 'never' }
    return {
      kind: 'unavailable',
      diagnostic: `the served definition cannot be read: ${said(error)}`,
    }
  }
  try {
    const table = await buildTable(agentAdoptionsConfig.parse({ mappings: [JSON.parse(text)] }))
    const entry = table.mappings.byCandidate(candidate)
    return entry === undefined
      ? { kind: 'unavailable', diagnostic: 'the served definition kept there is another candidate' }
      : { kind: 'served', table, entry }
  } catch (error) {
    return {
      kind: 'unavailable',
      diagnostic: `the served definition does not read back: ${said(error)}`,
    }
  }
}

export function directoryServed(directory: string): ServedDefinitions {
  const fileOf = (candidate: Adoption) => join(directory, `${keyOf(candidate)}.json`)
  const reads = new Map<string, Promise<ServedRead>>()
  return Object.freeze({
    async keep(mappings: readonly Item[]): Promise<void> {
      await mkdir(directory, { recursive: true })
      for (const item of mappings) {
        reads.delete(keyOf(item.candidate))
        await keepText(fileOf(item.candidate), canonicalText(item))
      }
    },
    read(candidate: Adoption): Promise<ServedRead> {
      const key = keyOf(candidate)
      const known = reads.get(key)
      if (known !== undefined) return known
      const read = readServed(fileOf(candidate), candidate)
      reads.set(key, read)
      void read.then(answer => {
        if (answer.kind !== 'served') reads.delete(key)
      })
      return read
    },
  })
}

export abstract class ServedDefinitionsService extends Service implements ServedDefinitions {
  static readonly provide = 'servedDefinitions'
  constructor(ctx: Context) {
    super(ctx, ServedDefinitionsService.provide)
  }
  abstract keep: ServedDefinitions['keep']
  abstract read: ServedDefinitions['read']
}

export const servedDefinitionsKey = ServedDefinitionsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    servedDefinitions: ServedDefinitionsService
  }
}

export function offerServed(ctx: Context, served: ServedDefinitions): ServedDefinitionsService {
  return new (class extends ServedDefinitionsService {
    readonly keep = served.keep
    readonly read = served.read
  })(ctx)
}
