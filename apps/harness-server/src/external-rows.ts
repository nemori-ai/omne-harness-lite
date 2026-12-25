import type { Plugin } from '@deepseek-ai/cordis'
import { loadVersion, type Refusal } from '@omne-harness/assembly-cordis'
import { z } from 'zod'
import members from './contract-members.json' with { type: 'json' }
import { installed } from './installed.ts'
import type { ExternalRowSpec, RowSpec } from './loader.ts'
import { describeRow, type LoadedRow } from './readiness.ts'
import {
  isDirectoryRow,
  type DirectoryRow,
  type RowId,
  type ServiceName,
  type TreeRow,
} from './types.ts'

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
      return installed(specifier)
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
  let version: Awaited<ReturnType<typeof loadVersion>>
  try {
    version = await loadVersion(directory, { publisherKeys: [], named: [directory] })
  } catch (error) {
    return entryInvalid(`the entry file threw when it was imported: ${messageOf(error)}`)
  }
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

export function offeredBy(
  declarations: Iterable<
    Readonly<{
      forExternalRows?: readonly ServiceName[]
      contracts?: Readonly<Record<ServiceName, string>>
    }>
  >,
): ReadonlyMap<ServiceName, string> {
  const offered = new Map<ServiceName, string>()
  for (const { forExternalRows, contracts } of declarations)
    for (const name of forExternalRows ?? []) {
      const contract = contracts?.[name]
      if (contract !== undefined) offered.set(name, contract)
    }
  return offered
}

/** Loads and judges the external rows of one start in the order of the tree; an admitted row takes its names before the next is judged. */
export async function admitExternalRows(
  rows: readonly DirectoryRow[],
  official: readonly RowSpec[],
  offered: ReadonlyMap<ServiceName, string>,
  kit: ExternalKit = installationKit,
): Promise<Admission[]> {
  const providers = new Map(official.flatMap(spec => Object.entries(spec.contracts ?? {})))
  const provided = new Set(official.flatMap(spec => spec.manifest.provides))
  const admissions: Admission[] = []
  for (const row of rows) {
    const load = await loadExternal(row.directory, kit)
    const admission = admitExternal({ id: row.id, load, offered, providers, provided })
    if (admission.kind === 'admitted')
      for (const name of admission.declaration.provides) provided.add(name)
    admissions.push(admission)
  }
  return admissions
}

const admissionOf = (admission: Admission): Readonly<Record<string, unknown>> =>
  admission.kind === 'refused'
    ? { id: admission.id, admission: 'refused', reason: admission.reason, detail: admission.detail }
    : { id: admission.id, admission: 'admitted' }

export type ExternalStart = Readonly<{
  admissions: readonly Admission[]
  specs: readonly ExternalRowSpec[]
  /** Every external row of the tree, admitted or not: the swap entry refuses them all. */
  ids: readonly RowId[]
}>

export type ExternalLog = Readonly<{
  write: (record: Readonly<Record<string, unknown>> & Readonly<{ kind: string }>) => void
  refused: (line: string) => void
}>

export async function externalStart(
  rows: readonly TreeRow[],
  official: readonly RowSpec[],
  offered: ReadonlyMap<ServiceName, string>,
  log: ExternalLog,
  kit: ExternalKit = installationKit,
): Promise<ExternalStart> {
  const directories = rows.filter(isDirectoryRow)
  const admissions = await admitExternalRows(directories, official, offered, kit)
  for (const admission of admissions) {
    log.write({ kind: 'external-row', ...admissionOf(admission) })
    if (admission.kind === 'refused')
      log.refused(`external row ${admission.id}: ${admission.reason}: ${admission.detail}`)
  }
  const specs = admissions.flatMap((admission, index) =>
    admission.kind === 'admitted'
      ? [
          {
            id: admission.id,
            config: directories[index]?.config,
            manifest: {
              provides: admission.declaration.provides,
              injects: Object.keys(admission.declaration.requires),
              phase: null,
              sameProviderGroup: null,
            },
            plugin: admission.plugin,
          },
        ]
      : [],
  )
  return { admissions, specs, ids: directories.map(row => row.id) }
}

export function externalSection(
  admissions: readonly Admission[],
  started: Readonly<{ rows: readonly LoadedRow[]; external: readonly LoadedRow[] }>,
): readonly Readonly<Record<string, unknown>>[] {
  const all = [...started.rows, ...started.external]
  return admissions.map(admission => {
    const loaded = started.external.find(row => row.id === admission.id)
    return { ...admissionOf(admission), ...(loaded === undefined ? {} : describeRow(loaded, all)) }
  })
}
