import { tenantCodec } from '@omne-harness/legal-identity'
import { nameMatching, nameTerms, foldName } from '@omne-harness/text-search'
import { type FileThing, type RelativePath } from '@omne-harness/workspace-contract'
import type { MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import type { Attachable, MentionPorts } from '@omne-harness/workspace-mention-source'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'1'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('no tenant')
const TENANT = parsed.value

export const wsp = (n: number) => `wsp_${String(n).padStart(26, '0')}`

export type Placed = Readonly<{
  kind: FileThing['kind']
  isIgnored?: boolean
  version?: string
  isBarred?: boolean
  bytes?: number
}>
/** The files of an instance by their paths, and why it cannot be read if it cannot. */
export type Instance = {
  files: Record<string, Placed>
  refused?: object
  isPartial?: boolean
  isWalked?: boolean
}

export const files = (...paths: string[]): Record<string, Placed> => {
  const all: Record<string, Placed> = {}
  for (const path of paths) {
    const parts = path.split('/')
    parts.slice(0, -1).forEach((_, at) => {
      all[parts.slice(0, at + 1).join('/')] = { kind: 'directory' }
    })
    all[path] = { kind: 'file', version: `v-${path}` }
  }
  return all
}

export const root = (
  n: number,
  name: string,
  over: object = {},
): MentionGiven['roots'][number] => ({
  workspace: wsp(n),
  instance: `i-${name}`,
  name,
  directory: `/home/${name}`,
  within: null,
  isMain: n === 1,
  isWritable: true,
  ...over,
})
export const identity = (n: number, name: string, path?: string) =>
  JSON.stringify(['workspace', wsp(n), `i-${name}`, ...(path === undefined ? [] : [path])])
export const given = (
  roots: MentionGiven['roots'],
  missing: MentionGiven['missing'] = [],
): MentionGiven => ({
  principal: 'session',
  tenant: TENANT,
  session: 's' as never,
  roots,
  missing,
  signal: new AbortController().signal,
})

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/') || '.'
const isBelow = (path: string, directory: string) =>
  directory === '.' || path.startsWith(`${directory}/`)

const namesIn = (
  { files: held, isWalked, isPartial }: Instance,
  sought: ReadonlySet<string>,
  except: readonly string[],
): ReadonlySet<string> | null =>
  isWalked || isPartial
    ? null
    : new Set(
        Object.keys(held)
          .filter(path => !except.some(each => path === each || isBelow(path, each)))
          .map(path => path.split('/').at(-1)!)
          .filter(name => sought.has(name)),
      )

export function world(
  instances: Record<string, Instance>,
  attachable: readonly Attachable[] = [],
): MentionPorts<unknown> & { asked: unknown[] } {
  const asked: unknown[] = []
  const answer = <T>(instance: string, run: (held: Instance) => T): T => {
    const held = instances[instance]
    if (held === undefined) return { kind: 'not-permitted' } as T
    return held.refused === undefined ? run(held) : (held.refused as T)
  }
  const thingOf = ({ kind, isIgnored = false, version, bytes = 3 }: Placed) => ({
    kind,
    ignored: isIgnored,
    ...(kind === 'file' && { bytes, version }),
  })
  return {
    asked,
    files: () =>
      ({
        look: async (_access: unknown, { instance, path }: { instance: string; path: string }) =>
          answer(instance, ({ files: held }) => {
            const found = held[path]
            return found === undefined
              ? { kind: 'absent' }
              : { kind: 'read', value: thingOf(found) }
          }),
        read: async () => ({ kind: 'unavailable', diagnostic: 'no' }),
        list: async (
          _access: unknown,
          { instance, path }: { instance: string; path: string },
          { after = '', limit = 500 }: { after?: string; limit?: number },
        ) =>
          answer(instance, ({ files: held }) => {
            const entries = Object.entries(held)
              .filter(([each]) => parentOf(each) === path)
              .map(([each, placed]) => ({ name: each.split('/').at(-1)!, ...thingOf(placed) }))
              .filter(({ name }) => name > after)
              .toSorted((one, other) => (one.name < other.name ? -1 : 1))
            const page = entries.slice(0, limit)
            return {
              kind: 'read',
              value: {
                entries: page,
                skipped: [],
                next: page.length < entries.length ? page.at(-1)!.name : null,
              },
            }
          }),
      }) as never,
    names: () => ({
      find: async (access, { instance, path: top }, finding) => {
        asked.push({ access, instance, ...finding })
        return answer(instance, ({ files: held, isPartial = false, isWalked = false }) => {
          const below = finding.below ?? top
          const terms = nameTerms(finding.words)
          const all = Object.entries(held)
            .filter(([path, { isIgnored }]) => isBelow(path, below) && isIgnored !== true)
            .toSorted(([one], [other]) => (one < other ? -1 : 1))
            .flatMap(([path, { kind }]) => {
              const seen = foldName(below === '.' ? path : path.slice(below.length + 1))
              const cut = seen.lastIndexOf('/')
              const matched = nameMatching(
                terms,
                seen.slice(0, Math.max(cut, 0)),
              )(seen.slice(cut + 1))
              return matched === null ? [] : [{ path: path as RelativePath, kind, matched }]
            })
          const left = all.filter(({ path }) => finding.after === undefined || path > finding.after)
          const page = isWalked ? left.slice(0, finding.limit) : left
          const next = page.length < left.length ? page.at(-1)!.path : null
          return {
            kind: 'read' as const,
            value: {
              matches: page,
              isAll: isWalked ? next === null : !isPartial,
              next,
              isWalked,
              holding: (sought, except = []) => namesIn(instances[instance]!, sought, except),
            },
          }
        })
      },
      known: async (_access, { instance }, sought, except = []) =>
        answer(instance, held => ({ kind: 'read' as const, value: namesIn(held, sought, except) })),
      readable: async (_access, { instance }, paths) =>
        answer(instance, ({ files: held }) => ({
          kind: 'read' as const,
          value: new Set(paths.filter(path => held[path] !== undefined && !held[path].isBarred)),
        })),
    }),
    changes: () => undefined,
    landed: () => undefined,
    attachable: async () => attachable,
    canAttach: async () => true,
    addressOf: async () => null,
    mayRead: async () => true,
    now: () => 7,
    withinMs: async () => 1_000,
  }
}
