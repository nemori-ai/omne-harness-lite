import type { Plugin } from '@deepseek-ai/cordis'
import { loadVersion, type Refusal } from '@omne-harness/assembly-cordis'
import { z } from 'zod'
import members from './contract-members.json' with { type: 'json' }
import type { RowId, ServiceName } from './types.ts'

const contractName = z.string().regex(/^[^\s/]+\/[1-9]\d*$/u)

const externalRow = z.strictObject({
  declaration: z.strictObject({
    row: z.string().min(1),
    provides: z.array(z.string().min(1)),
    requires: z.record(z.string().min(1), contractName),
    contracts: z.record(z.string().min(1), contractName).optional(),
  }),
  plugin: z.custom<Plugin.Object>(
    value =>
      typeof value === 'object' &&
      value !== null &&
      typeof Reflect.get(value, 'apply') === 'function',
  ),
})

export type ExternalDeclaration = z.infer<typeof externalRow>['declaration']

export type ExternalRefusal =
  | 'manifest-missing'
  | 'manifest-invalid'
  | 'file-missing'
  | 'entry-invalid'
  | 'row-mismatch'
  | 'not-for-external-rows'
  | 'contract-missing'
  | 'contract-mismatch'
  | 'provides-conflict'

type LoadRefusal = Extract<
  ExternalRefusal,
  'manifest-missing' | 'manifest-invalid' | 'file-missing' | 'entry-invalid'
>

export type ExternalLoad =
  | Readonly<{ kind: 'loaded'; declaration: ExternalDeclaration; plugin: Plugin.Object }>
  | Readonly<{ kind: 'refused'; reason: LoadRefusal; detail: string }>

export type Admission =
  | Readonly<{
      kind: 'admitted'
      id: RowId
      declaration: ExternalDeclaration
      plugin: Plugin.Object
    }>
  | Readonly<{ kind: 'refused'; id: RowId; reason: ExternalRefusal; detail: string }>

export type ExternalKit = Readonly<{ use(specifier: string): Promise<unknown> }>

/** An operator-named directory is not checked for signature or digests, so those refusals never come back. */
const LOAD_REASON: Readonly<Record<Refusal, LoadRefusal>> = {
  'manifest-missing': 'manifest-missing',
  'manifest-invalid': 'manifest-invalid',
  'file-missing': 'file-missing',
  'signature-missing': 'manifest-invalid',
  'signature-invalid': 'manifest-invalid',
  'unlisted-file': 'manifest-invalid',
  'digest-mismatch': 'file-missing',
}

const packageOf = (specifier: string): string =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

/** The kit an external row's `row(kit)` gets: the contract members of the installation, nothing the release ships. */
export function externalKit(contractMembers: ReadonlySet<string>): ExternalKit {
  return {
    use(specifier) {
      if (!contractMembers.has(packageOf(specifier)))
        return Promise.reject(
          new Error(`${specifier} is not a contract member of the installation`),
        )
      return import(specifier)
    },
  }
}

export const installationKit: ExternalKit = externalKit(new Set(members))

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const entryInvalid = (detail: string): ExternalLoad => ({
  kind: 'refused',
  reason: 'entry-invalid',
  detail,
})

/** Loads the directory the operator named and calls its `row(kit)`; nothing about the tree is judged here. */
export async function loadExternal(directory: string, kit: ExternalKit): Promise<ExternalLoad> {
  const version = await loadVersion(directory, { publisherKeys: [], named: [directory] })
  if (version.kind === 'refused')
    return { kind: 'refused', reason: LOAD_REASON[version.reason], detail: version.detail }
  const make: unknown = Reflect.get(Object(version.module), 'row')
  if (typeof make !== 'function') return entryInvalid('the entry file exports no function `row`')
  let made: unknown
  try {
    made = await make(kit)
  } catch (error) {
    return entryInvalid(`row(kit) threw: ${messageOf(error)}`)
  }
  const parsed = externalRow.safeParse(made)
  if (!parsed.success)
    return entryInvalid(`row(kit) gives no external row: ${parsed.error.issues[0]?.message ?? ''}`)
  return { kind: 'loaded', ...parsed.data }
}

export type AdmissionInput = Readonly<{
  id: RowId
  load: ExternalLoad
  offered: ReadonlyMap<ServiceName, string>
  providers: ReadonlyMap<ServiceName, string>
  provided: ReadonlySet<ServiceName>
}>

/** Judges one external row, item by item in the assembly's order; the first item it fails is the outcome. */
export function admitExternal(input: AdmissionInput): Admission {
  const { id, load } = input
  const refuse = (reason: ExternalRefusal, detail: string): Admission => ({
    kind: 'refused',
    id,
    reason,
    detail,
  })
  if (load.kind === 'refused') return refuse(load.reason, load.detail)
  const { declaration, plugin } = load
  if (declaration.row !== id)
    return refuse(
      'row-mismatch',
      `the directory declares row ${declaration.row}; the configuration names ${id}`,
    )
  const required = Object.entries(declaration.requires)
  const unoffered = required.find(([key]) => !input.offered.has(key))
  if (unoffered !== undefined)
    return refuse('not-for-external-rows', `${unoffered[0]} is not offered to external rows`)
  for (const [key, wanted] of required) {
    const given = input.providers.get(key)
    if (given === undefined) return refuse('contract-missing', `no row of this tree gives ${key}`)
    if (given !== wanted)
      return refuse(
        'contract-mismatch',
        `${key}: the row wants ${wanted}, this tree gives ${given}`,
      )
  }
  const taken = declaration.provides.find(key => input.provided.has(key))
  if (taken !== undefined) return refuse('provides-conflict', `another row provides ${taken}`)
  return { kind: 'admitted', id, declaration, plugin }
}
