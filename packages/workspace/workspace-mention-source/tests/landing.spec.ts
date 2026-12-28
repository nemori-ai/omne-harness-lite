import { workspaceCodec } from '@omne-harness/legal-identity'
import type { Mention } from '@omne-harness/session-contract'
import { workspaceMentionSource } from '@omne-harness/workspace-mention-source'
import { expect, it } from 'vitest'
import { given, wsp, world } from './fixtures.ts'

const LANDING = 'landing-0123456789abcdef'
const identity = (n: number, landing = LANDING) => JSON.stringify(['landing', wsp(n), landing])
const OWN = {
  landing: LANDING,
  kind: 'own',
  name: '运费',
  files: { count: 12, first: Array.from({ length: 12 }, (_, at) => `src/f${String(at)}.ts`) },
  checked: { kind: 'passed', command: 'pnpm test' },
  isPartly: false,
  standing: { kind: 'in', untilMs: 5 },
  atMs: 7,
}

function pointing(answer: object | undefined) {
  const parsed = workspaceCodec.parse(wsp(1))
  if (!parsed.ok) throw new Error('no workspace')
  const told = async () =>
    answer === undefined
      ? { kind: 'unavailable', diagnostic: 'away' }
      : 'kind' in answer && answer.kind === 'not-permitted'
        ? answer
        : { kind: 'read', value: { ...answer, workspace: parsed.value } }
  const source = workspaceMentionSource({ ...world({}), landed: () => ({ told }) as never })
  const at = given([])
  return {
    source,
    at,
    async says(named = identity(1)) {
      const mention = { identity: named, version: null } as Mention
      const found = await source.check(at, mention)
      return found.kind === 'here' ? source.write(at, mention, found) : found.kind
    },
  }
}

it('is told by whose work it was, its files, whether it was checked and whether it is in the source now', async () => {
  const said = await pointing(OWN).says()
  expect(said).toMatch(
    /^一次合入："运费"，标识 "landing-0123456789abcdef"，12 个文件："src\/f0\.ts".* 等，验过，在源里。$/u,
  )
  expect(said).not.toContain('f10.ts')
  const out = { ...OWN, checked: { kind: 'unchecked', reason: 'x' }, standing: { kind: 'out' } }
  expect(await pointing(out).says()).toMatch(/没验过，已经退回，不在源里。$/u)
  const entangled = { ...OWN, standing: { kind: 'entangled', toward: 'out' } }
  expect(await pointing(entangled).says()).toContain('要退回，但和后来的改动连着')
})

it('of another participant only the files are told, and no name', async () => {
  const { name: _name, ...rest } = OWN
  const other = { ...rest, kind: 'another-participant', checked: 'no-check' }
  expect(await pointing(other).says()).toMatch(/^一次合入：另一位参与者的工作，.*项目没写检查，/u)
})

it('is gone without its record, in another workspace and where it may not be seen; while it cannot be read that is not known', async () => {
  expect(await pointing({ kind: 'not-permitted' }).says()).toBe('gone')
  expect(await pointing(OWN).says(identity(2))).toBe('gone')
  expect(await pointing(undefined).says()).toBe('unavailable')
})

it('is found by its own name and by no search', async () => {
  const { source, at } = pointing(OWN)
  expect(await source.locate!(at, { identity: identity(1) })).toMatchObject({
    identity: identity(1),
    shown: '@运费',
    kind: '合入',
  })
  const asked = { opening: 'o', within: null, after: null, used: [] }
  const recent = [{ identity: identity(1), why: 'recent' as never }]
  for (const words of ['', '运费'])
    expect((await source.find!(at, { ...asked, words, recent })).things).toEqual([])
})
