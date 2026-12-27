import { readJsonText } from '@omne-harness/json-text'
import { tenantEquals, type Access, type TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import type { ToolProgramDeclaration, ToolResultData } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type ToolEntrySource,
  type ToolMessageContentBlock,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import { PROGRAM_DATA_MAX_BYTES } from '@omne-harness/tool-definitions'

/** What the tenant sets for each plugin with tools; only the value the tenant set counts. */
export const GUEST_TOOL_PROGRAM_CALLS = Object.freeze({
  id: 'tools.program-calls',
  title: '许可程序调用它的工具',
  description: '这份插件的工具许不许被 agent 写的程序和 DRB 的操作调用。',
  impact: '开启后，程序可以直接调用这份插件里能给程序答完整值的工具；每次调用仍各自过放行判断。',
  clear: '这一层不再表态；没有设时不许。',
})

const OWNER = '@omne-harness/tool-host-local'
const SCHEMA_ID = `${OWNER}/guest-program-data`
const contract = describedAdoption({ owner: OWNER, name: 'guest-program-data', revision: '1' })
const schema = {
  id: SCHEMA_ID,
  revision: '1',
  digest: describedAdoption({ owner: OWNER, name: SCHEMA_ID, revision: '1', schema: '{}' }).digest,
}

/** The value a function of a plugin returns, as a program is given it: any JSON, whole. */
export const anyJsonProgram: Extract<ToolProgramDeclaration, { kind: 'json' }> = {
  kind: 'json',
  contract,
  schema,
  definition: {
    schema: { kind: 'object', entries: [] },
    vocabulary: describedAdoption({
      owner: OWNER,
      name: 'json-schema',
      revision: '2020-12',
      dialect: 'https://json-schema.org/draft/2020-12/schema',
    }),
    descriptions: [],
  },
  maxBytes: PROGRAM_DATA_MAX_BYTES,
  external: true,
}

// The number of bytes is for the declaration above to hold: what is too large is told as a result that is, not as no JSON.
const WHOLE = {
  maxBytes: Number.MAX_SAFE_INTEGER,
  maxDepth: 128,
  maxItems: Number.MAX_SAFE_INTEGER,
  maxMembers: Number.MAX_SAFE_INTEGER,
  maxStringLength: Number.MAX_SAFE_INTEGER,
  maxNumberLength: 128,
} as const

export function dataForProgram(value: unknown): Extract<ToolResultData, { kind: 'json' }> {
  const text = JSON.stringify(value ?? null)
  if (text === undefined) throw new Error('a program cannot be given it (not JSON)')
  const read = readJsonText(text, WHOLE)
  if (read.kind !== 'ok') throw new Error(`a program cannot be given it (${read.kind})`)
  return { kind: 'json', contract, schema, value: read.value }
}

const SHOWN_BYTES = 8_192

/** What is kept to be looked at of a call a program made: the value too when it is short. */
export function shownBesideData(text: string): string {
  const bytes = Buffer.byteLength(text)
  return bytes <= SHOWN_BYTES ? text : `${String(bytes)} bytes of JSON went to the program whole`
}

/** Said under what is shown of a result that gives a program something else than it shows. */
export const givenBesides = (value: unknown): string =>
  `Besides this, ${String(Buffer.byteLength(JSON.stringify(value) ?? ''))} bytes of JSON went to the program.`

/** A tool as it is listed: `open` where the tenant lets programs call it, absent when it answers them no whole value. */
type Offered = Readonly<{ entry: ToolSourceEntry; open?: ToolSourceEntry }>

/** The tenant is asked at each listing, so what it takes back holds for the next call; what is selected is what it was last told. */
export function offered<P>(
  known: ReadonlyMap<string, Offered>,
  programs: ((tenant: TenantId) => Promise<boolean>) | undefined,
): Pick<ToolEntrySource<P, ToolMessageContentBlock>, 'list' | 'select'> {
  const mayOpen = [...known.values()].some(({ open }) => open !== undefined)
  let openedTo: TenantId | null = null
  const entryFor = ({ entry, open }: Offered, isOpen: boolean) => (isOpen ? (open ?? entry) : entry)
  return {
    async list({ tenant }: Access<P>) {
      const isOpen = mayOpen && (await programs?.(tenant).catch(() => false)) === true
      openedTo = isOpen ? tenant : null
      const entries = [...known.values()].map(each => entryFor(each, isOpen))
      return succeed({ entries, withheld: [] })
    },
    select({ tenant }: Access<P>, name) {
      const found = known.get(name)
      return found && entryFor(found, openedTo !== null && tenantEquals(openedTo, tenant))
    },
  }
}
