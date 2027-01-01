import { workspaceCodec } from '@omne-harness/legal-identity'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import type {
  InstanceView,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { rulesAwayBlock } from '../../../src/rows/workspace/rules-away-block.ts'
import { fixtureTenant } from '../../entry/support.ts'

const asked = {
  principal: 'coordinator',
  tenant: fixtureTenant('a'),
  session: 'ses_1' as SessionId,
}
const idOf = (letter: string) => `wsp_${letter.repeat(26)}`
const summary = (letter: string, rules: WorkspaceSummary['rules']): WorkspaceSummary => {
  const workspace = workspaceCodec.parse(idOf(letter))
  if (!workspace.ok) throw new Error(letter)
  return { workspace: workspace.value, type: 'directory' as never, standing: 'owner', rules }
}
const instance = (name: string, copyOf: string | null = null, isThere = true): InstanceView => ({
  instance: `wsi_${name}` as never,
  address: `/work/${name}`,
  copyOf: copyOf as never,
  availability: isThere
    ? { kind: 'available', directory: `/work/${name}`, basis: 'b' as never }
    : { kind: 'unavailable', reason: 'gone' as never },
})

function blockOf(
  listed: Awaited<ReturnType<WorkspaceCatalog<unknown>['list']>>,
  here: readonly string[] | null,
  instances: readonly InstanceView[] = [instance('house')],
) {
  const described: string[] = []
  const located: string[] = []
  const block = rulesAwayBlock({
    async attached(_tenant, session) {
      located.push(session)
      if (here === null) return null
      const instances = here.map(letter => ({
        workspace: idOf(letter),
        instance: 'i',
        name: letter,
      }))
      return { principal: 'session-work', instances, directory: undefined }
    },
    inTime: async (_tenant, work) => work,
    catalog: () => ({
      list: async () => listed,
      async describe({ principal }, workspace) {
        described.push(String(principal))
        return { kind: 'read', value: { ...summary('a', 'everywhere'), workspace, instances } }
      },
    }),
  })
  const workOf = (creation: Readonly<{ sealed?: true }>) => ({ creation }) as WorkSnapshot
  return {
    read: (creation = {}) => block.read(asked, workOf(creation)),
    described,
    located,
  }
}
const read = (...value: readonly WorkspaceSummary[]) => ({ kind: 'read', value }) as const

it('names, as the session may see it, only what the person said holds everywhere and the session has not', async () => {
  const all = read(
    summary('a', 'own-files'),
    summary('b', 'everywhere'),
    summary('c', 'everywhere'),
  )
  const w = blockOf(all, ['c'])
  expect(await w.read()).toMatchObject({
    workspaces: [
      {
        name: 'house',
        directory: '/work/house',
        member: {
          ref: {
            kind: 'workspace',
            identity: idOf('b'),
            scope: { instance: 'wsi_house', readonly: true },
          },
          role: { name: 'house', purpose: 'rules that hold for all work' },
        },
      },
    ],
  })
  expect(w.described).toEqual(['session-work'])
})

it('tells nothing, and looks at no directory, when nobody said so or all of it is attached', async () => {
  for (const w of [
    blockOf(read(summary('a', 'own-files')), []),
    blockOf(read(summary('b', 'everywhere')), ['b']),
  ]) {
    expect(await w.read()).toBeNull()
    expect(w.described).toEqual([])
  }
})

it('a tenant that said nothing of any workspace pays one read of the list, and not where its session works', async () => {
  const w = blockOf(read(summary('a', 'own-files')), ['a'])
  expect(await w.read()).toBeNull()
  expect(w.located).toEqual([])
})

it('gives no copy and no directory that is gone as the place of the rules', async () => {
  const places = [instance('copy', 'wsi_house'), instance('gone', null, false)]
  expect(await blockOf(read(summary('b', 'everywhere')), [], places).read()).toMatchObject({
    workspaces: [{ workspace: idOf('b'), unavailable: true }],
  })
})

it('what cannot be read now is not told as nothing', async () => {
  expect(await blockOf(read(summary('b', 'everywhere')), null).read()).toBeUndefined()
  expect(await blockOf({ kind: 'unavailable', diagnostic: 'store' }, []).read()).toBeUndefined()
})

it('a session that speaks for the person to others never hears of a workspace it was not given', async () => {
  const w = blockOf(read(summary('b', 'everywhere')), [])
  expect(await w.read()).not.toBeNull()
  expect(await w.read({ sealed: true })).toBeNull()
  const unreadable = blockOf({ kind: 'unavailable', diagnostic: 'store' }, [])
  expect(await unreadable.read({ sealed: true })).toBeNull()
})
