import type { WorkStanding, WorkStands } from '@omne-harness/session-contract'
import type { LandingStanding, LandingWord, LineOfWork } from '@omne-harness/workspace-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { createWordSide, type DispatchedAs } from '../../../src/rows/workspace-copies/word-side.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = tenantCodec.encode(fixtureTenant('a'))
if (!tenant.ok) throw new Error('no tenant')
const line = (of: string) => of as LineOfWork
const OUT: LandingStanding = { kind: 'out', atMs: 5, untilMs: 9, couldNot: null }
const word = (over: Partial<LandingWord> = {}, standing: LandingStanding = OUT): LandingWord => ({
  telling: 'l1:undone',
  workspace: 'wsp_1',
  tenant: tenant.value,
  line: line('worker'),
  askedBy: null,
  to: null,
  what: 'undone',
  sinceMs: 100,
  landing: {
    kind: 'own',
    landing: 'l1' as never,
    source: 'wsi_1' as never,
    position: 1,
    atMs: 1,
    files: { count: 1, first: ['src/fee.ts' as never] },
    isPartly: false,
    standing,
    copy: null,
    line: line('worker'),
    name: 'fee',
    about: '',
    checked: { kind: 'no-check' },
    commits: 0,
    aside: [],
  },
  ...over,
})

function side(
  options: Readonly<{
    dispatched?: DispatchedAs | null | 'unavailable'
    stands?: WorkStands | 'none' | 'unavailable'
    isAway?: boolean
    mayTell?: boolean
  }> = {},
) {
  const { dispatched = null, stands = 'quiet', isAway = false, mayTell = true } = options
  const said: { session: string; request: string; text: string; heard: unknown }[] = []
  const tell = createWordSide({
    lines: {
      standing: async (): Promise<WorkStanding> =>
        stands === 'none' || stands === 'unavailable'
          ? ({ kind: stands, diagnostic: '' } as never)
          : { kind: 'work', stands, work: {} as never },
    },
    dispatched: async () => dispatched,
    mayTell: async () => mayTell,
    async say({ session }, request, text, heard) {
      if (isAway) return null
      said.push({ session, request, text, heard })
      return 'in_1'
    },
  })
  return { tell, said }
}
const PARENT: DispatchedAs = { dispatcher: 'parent', callId: null, failure: null, endedAtMs: 50 }

it('tells whoever dispatched the work, and where nobody did, whoever did it, once by the same name', async () => {
  const by = side({ dispatched: PARENT })
  expect(await by.tell(word())).toEqual({ kind: 'told', line: 'parent' })
  expect(by.said).toMatchObject([{ session: 'parent', request: 'word/l1:undone' }])
  expect(by.said[0]?.text).toMatch(
    /a person took "fee" out again .*src\/fee\.ts.*do not bring it back/su,
  )
  const own = side()
  expect(await own.tell(word())).toEqual({ kind: 'told', line: 'worker' })
})

it('says that what a part of it had not removed is there again, once that is taken out', async () => {
  const by = side()
  await by.tell(word({ landing: { ...word().landing, isPartly: true } }))
  expect(by.said[0]?.text).toMatch(/a file you removed may be in your copy again/u)
  await by.tell(word())
  expect(by.said[1]?.text).not.toMatch(/you removed/u)
})

it('tells nobody where that session is archived, frozen or gone, and tries again while it cannot be told', async () => {
  for (const stands of ['archived', 'frozen', 'none'] as const) {
    const { tell, said } = side({ stands, dispatched: PARENT })
    expect([await tell(word()), said]).toEqual([{ kind: 'nobody' }, []])
  }
  for (const options of [
    { stands: 'unavailable' },
    { dispatched: 'unavailable' },
    { isAway: true },
  ] as const)
    expect(await side(options).tell(word())).toBeNull()
})

it('does not wake the one who asked for it, who has the answer, and tells the one a person chose', async () => {
  const asked = side()
  expect(await asked.tell(word({ askedBy: line('worker') }))).toEqual({
    kind: 'told',
    line: 'worker',
  })
  expect(asked.said).toEqual([])
  const chosen = side({ dispatched: PARENT })
  expect(await chosen.tell(word({ to: line('third') }))).toEqual({ kind: 'told', line: 'third' })
})

it('tells with it who did what to which landing, for whoever draws it', async () => {
  const change = {
    id: 'l1:undone',
    workspace: 'wsp_1',
    instance: 'wsi_1',
    by: { kind: 'person' },
    name: null,
    files: [{ path: 'src/fee.ts', how: 'changed', lines: null }],
    landing: { landing: 'l1', name: 'fee', toward: 'out', is: 'done', count: 1 },
  }
  const heardOf = async (...given: Parameters<typeof word>) => {
    const { tell, said } = side()
    await tell(word(...given))
    return said[0]?.heard
  }
  expect(await heardOf()).toEqual([change])
  expect(await heardOf({ what: 'redone', askedBy: line('other') })).toEqual([
    {
      ...change,
      by: { kind: 'agent', session: 'other' },
      landing: { ...change.landing, toward: 'in' },
    },
  ])
  const entangled = {
    kind: 'entangled',
    toward: 'in',
    with: [],
    places: [],
    why: null,
    moved: { count: 0, first: [] },
    sorting: { kind: 'nobody' },
  } as const
  expect(await heardOf({ what: 'entangled' }, entangled)).toEqual([
    { ...change, landing: { ...change.landing, toward: 'in', is: 'asked' } },
  ])
})

it('says nothing once another was named, though the word was read before', async () => {
  const late = side({ mayTell: false })
  expect(await late.tell(word({ what: 'entangled' }))).toEqual({ kind: 'nobody' })
  expect(late.said).toEqual([])
})

it('tells of a landing that stopped half done only where the end of the dispatch did not tell it', async () => {
  const half = word({ what: 'unfinished' }, { kind: 'in', untilMs: 9, couldNot: null })
  const nobody = { kind: 'nobody' }
  expect(await side({ dispatched: PARENT }).tell(half)).toEqual({ kind: 'told', line: 'parent' })
  for (const dispatched of [null, { ...PARENT, endedAtMs: null }, { ...PARENT, endedAtMs: 200 }])
    expect(await side({ dispatched }).tell(half)).toEqual(nobody)
})

it('says what hangs together, where and with whom, and what is left to do by hand', async () => {
  const entangled: LandingStanding = {
    kind: 'entangled',
    toward: 'out',
    with: [{ kind: 'named', landing: 'l2' as never, name: 'coupon' }],
    places: [{ path: 'src/cart.ts' as never, lines: [9], putAside: null }],
    why: null,
    moved: { count: 1, first: ['src/fee.ts' as never] },
    sorting: { kind: 'nobody' },
  }
  const { tell, said } = side()
  await tell(word({ what: 'entangled' }, entangled))
  expect(said[0]?.text).toMatch(
    /what "coupon" did later hangs together with it at src\/cart\.ts \(line 9\)/u,
  )
  expect(said[0]?.text).toMatch(/Done already: src\/fee\.ts\. Take out by hand/u)
})
