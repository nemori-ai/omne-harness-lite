import { describe, expect, it } from 'vitest'
import type { PermissionRule } from '@omne-harness/permissions'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
import {
  createSessionDenials,
  type SessionDenialPorts,
} from '../../../src/rows/authorization/session-denials.ts'
import { TOOL_RELEASE_TENANT, loadProductionRelease } from '../../../src/entry/tool-release.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const declarations = release.manifest.entries.map(releasedDeclaration)
const shell = declarations.find(entry => entry.asset.name === 'Shell')
if (shell === undefined) throw new Error('Shell release missing')

const card = { owner: 'human-intervention', record: 'card/1', revision: '1', digest: 'card' }
const source = { owner: 'human-intervention', record: 'reply/1', revision: '1', digest: 'said' }
const gate = {
  tenant: TOOL_RELEASE_TENANT,
  capability: shell.asset,
  definition: shell.definition!,
  gate: { id: 'run', title: '执行', default: 'ask' as const },
}
const asked = { capabilityId: 'tool.Shell', enforcementKey: 'tool.run', basis: 'b' }
const denial = { ...gate, principal: {} as never, session: 'ses-1', asked, card, source }

type Answer = NonNullable<Awaited<ReturnType<SessionDenialPorts['change']>>>
type Written = Parameters<SessionDenialPorts['change']>
const failed = (kind: string) => ({ failure: { kind } }) as unknown as Answer

function world(held: PermissionRule | null = null, answers: readonly Answer[] = []) {
  const wrote: Written[] = []
  let reads = 0
  const assignment = { ...asked, rule: held }
  const denials = createSessionDenials({
    declarations: () => declarations,
    readWork: async () => {
      reads += 1
      const permissions = {
        revision: String(reads),
        assignments: held === null ? [] : [assignment],
      }
      return { ok: { permissions } } as never
    },
    change: async (...input) => {
      wrote.push(input)
      return answers[wrote.length - 1] ?? ({ ok: null } as Answer)
    },
  })
  return { denials, wrote }
}

describe('a gate prohibited for one session on the answer of a card', () => {
  it('writes the prohibition of the gate, naming the card, the answer and what it was read at', async () => {
    const { denials, wrote } = world()
    expect(denials.writable(gate)).toBe(true)
    expect(await denials.deny(denial)).toBe('written')
    expect(wrote).toHaveLength(1)
    expect(wrote[0]?.[0]).toMatchObject({ session: 'ses-1' })
    expect(wrote[0]?.[2]).toMatchObject({
      kind: 'permission-assignment',
      capabilityId: 'tool.Shell',
      enforcementKey: 'tool.run',
      rule: { pick: 'deny', allowedSet: null },
      expectedRevision: '1',
      authorization: card,
      answer: source,
    })
  })

  it('writes one target only, and keeps what the session holds beside it', async () => {
    const held = { pick: 'ask', allowedSet: null, targets: [{ target: 'A', pick: 'auto' }] }
    const { denials, wrote } = world(held)
    expect(await denials.deny({ ...denial, target: 'B' })).toBe('written')
    expect(wrote[0]?.[2].rule).toEqual({
      ...held,
      targets: [...held.targets, { target: 'B', pick: 'deny' }],
    })
  })

  it('writes nothing where it stands already, so an answer that comes again writes once', async () => {
    const gateDenied = world({ pick: 'deny', allowedSet: null })
    expect(await gateDenied.denials.deny(denial)).toBe('written')
    const targets = [{ target: 'A', pick: 'deny' }]
    const targetDenied = world({ pick: null, allowedSet: null, targets })
    expect(await targetDenied.denials.deny({ ...denial, target: 'A' })).toBe('written')
    expect([gateDenied.wrote, targetDenied.wrote]).toEqual([[], []])
  })

  it('reads again when the permissions moved under it, by the same operation, and gives up after a few times', async () => {
    const once = world(null, [failed('changed')])
    expect(await once.denials.deny(denial)).toBe('written')
    expect(once.wrote.map(([, , { expectedRevision }]) => expectedRevision)).toEqual(['1', '2'])
    expect(new Set(once.wrote.map(([, operation]) => operation)).size).toBe(1)
    const always = world(
      null,
      Array.from({ length: 9 }, () => failed('changed')),
    )
    expect(await always.denials.deny(denial)).toBe('not-writable')
    expect(always.wrote).toHaveLength(3)
  })

  it.each([
    ['denied', 'not-writable'],
    ['invalid', 'not-writable'],
    ['unavailable', 'unavailable'],
    ['unknown', 'unavailable'],
  ])('answers a write that ended %s as %s', async (kind, answer) => {
    expect(await world(null, [failed(kind)]).denials.deny(denial)).toBe(answer)
  })

  it('writes nowhere when the gate of the card is another by now, or nothing declares it', async () => {
    const { denials, wrote } = world()
    const other = { ...denial, asked: { ...asked, enforcementKey: 'tool.read' } }
    expect(await denials.deny(other)).toBe('another-gate')
    const unknown = { ...gate, capability: { category: 'tool', name: 'Nothing' } }
    expect(denials.writable(unknown)).toBe(false)
    expect(await denials.deny({ ...denial, ...unknown })).toBe('not-writable')
    expect(wrote).toEqual([])
  })

  it('answers unavailable while the session cannot be read or written', async () => {
    const ports = { declarations: () => declarations, change: () => undefined }
    const deny = (more: Partial<SessionDenialPorts>) =>
      createSessionDenials({ ...ports, readWork: () => undefined, ...more }).deny(denial)
    expect(await deny({})).toBe('unavailable')
    expect(await deny({ readWork: () => Promise.reject(new Error('gone')) })).toBe('unavailable')
    const readWork = async () => ({ ok: { permissions: { revision: '0', assignments: [] } } })
    expect(await deny({ readWork: readWork as never })).toBe('unavailable')
  })
})
