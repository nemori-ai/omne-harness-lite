import { workspaceCodec } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import { bindPorts, type PortAnswer, type PortData } from '@omne-harness/plugin-protocol'
import type { PinnedInstance } from '@omne-harness/tool-contract'
import {
  instanceId,
  relativePath,
  type ConventionOperation,
  type FilePart,
  type ContentsAnswer,
} from '@omne-harness/workspace-contract'
import { workspaceFilesPort } from '../../../src/rows/workspace/files-port.ts'
import type { FilesPortPorts } from '../../../src/rows/workspace/files-port.ts'
import type { PortContents } from '../../../src/rows/workspace/reading-turns.ts'

const TENANT =
  '{"organization":"org_0123456789abcdefghjkmnpqrs","account":"acc_0123456789abcdefghjkmnpqrs"}'
const parsed = workspaceCodec.parse('wsp_0000000000000000000000000a')
if (!parsed.ok) throw new Error('no workspace')
const WORKSPACE = parsed.value
export const HERE = instanceId(`wsi_${'a'.repeat(26)}`)!
export const THERE = instanceId(`wsi_${'b'.repeat(26)}`)!

const SETTINGS = '.omne/workspace.json'
export const declaring = (conventions: Readonly<Record<string, string>>): string =>
  JSON.stringify({ conventions })

export type Given = Readonly<{
  declared?: string
  pinned?: readonly (PinnedInstance & Readonly<{ root?: string }>)[]
  held?: readonly (typeof HERE)[] | 'one-away' | null
  call?: string | null
  interpreters?: Readonly<Record<string, string>> | null
  asked?: PortCaller['asked']
  operations?: readonly ConventionOperation[] | null
  texts?: Readonly<Record<string, string | Uint8Array | ContentsAnswer<FilePart>>>
}>

export const HELD: PinnedInstance = { id: WORKSPACE, instance: HERE }

/** The port as the plugin `notes` has it, over an instance made of these texts. */
export function portOf({
  declared = declaring({ docs: 'vault' }),
  pinned = [HELD],
  held = [HERE, THERE],
  call = 'call-1',
  interpreters = { vault: 'notes' },
  asked: made,
  operations = [],
  texts = {},
}: Given = {}) {
  const asked: unknown[] = []
  const contents: PortContents = {
    spelled: async ({ path }) => ({ kind: 'read', value: path }),
    async list({ root, path }, page) {
      asked.push([root, path, page])
      return { kind: 'read', value: { entries: [], skipped: [], next: 'z' } }
    },
    async read({ path }, range) {
      const found = path === SETTINGS ? declared : texts[path]
      if (found === undefined) return { kind: 'absent' }
      if (typeof found === 'object' && 'kind' in found) return found
      const whole = typeof found === 'string' ? new TextEncoder().encode(found) : found
      const { from } = range
      const part = whole.subarray(from, from + range.bytes)
      return { kind: 'read', value: { version: 'sha256:0', bytes: whole.length, from, part } }
    },
    async find({ root, path }, page) {
      asked.push([root, path, page])
      const hit = (path: string) => ({
        path: relativePath(path)!,
        kind: 'file' as const,
        line: null,
      })
      return {
        kind: 'read',
        value: {
          hits: [hit('docs/a.md'), hit('docs/code/x.ts')],
          skipped: [],
          end: {
            kind: 'more',
            after: { path: relativePath('docs/b.md')!, line: 3 },
            stopped: 'hits',
          },
        },
      }
    },
  }
  const ports: FilesPortPorts = {
    reading: (_, ask) => ask(contents),
    catalog: () => ({
      list: async () =>
        held === null
          ? { kind: 'unavailable', diagnostic: 'x' }
          : {
              kind: 'read',
              value: [
                {
                  workspace: WORKSPACE,
                  type: 'directory' as never,
                  standing: 'owner',
                  rules: 'own-files',
                },
              ],
            },
      describe: async () => {
        if (typeof held === 'string') return { kind: 'unavailable', diagnostic: 'x' }
        return {
          kind: 'read',
          value: {
            workspace: WORKSPACE,
            type: 'directory' as never,
            standing: 'owner',
            rules: 'own-files',
            instances: (held ?? []).map((instance, at) => ({
              instance,
              address: `/work/place-${String(at)}`,
              copyOf: null,
              availability: { kind: 'unknown', diagnostic: '' },
            })),
          },
        }
      },
    }),
    instances: () => ({
      verify: async (_, { instance }) =>
        ({ kind: 'attachable', directory: `/work/${instance}`, rootIdentity: '1:2' }) as never,
    }),
    pinned: (_, reference) =>
      reference === 'call-1' ? { instances: pinned, files: {} } : undefined,
    interpreterOf(_, convention) {
      if (interpreters === null) throw new Error('away')
      return interpreters[convention] ?? null
    },
    operationsOf() {
      if (operations === null) throw new Error('away')
      return operations
    },
    mayRead: async () => true,
  }
  const caller = {
    principal: 'alice',
    tenant: TENANT,
    plugin: 'notes',
    ...(call === null ? {} : { call }),
    ...(made === undefined ? {} : { asked: made }),
  }
  const port = workspaceFilesPort(ports)
  const { ports: lent } = bindPorts({ files: () => port }, caller)
  const ask = (method: string, input: PortData): Promise<PortAnswer> =>
    lent['files']![method]!(input)
  return { ask, asked }
}
