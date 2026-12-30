import { describe, expect, it } from 'vitest'
import type { PermissionRule } from '@omne-harness/permissions'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import { sessionDenialsIn } from '../../../src/rows/session-access/session-denials.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const declarations = release.manifest.entries.map(releasedDeclaration)
const permissions = declarations.flatMap(({ governance }) => governance.declaration.permissions)
const run = permissions.find(
  item => item.enforcementKey === 'tool.run' && item.capabilityId === 'tool.Shell',
)
if (run === undefined) throw new Error('the Shell run gate is not declared')

const source = { owner: 'session', record: 'r', revision: '1', digest: 'd' }
const STALE = { ...run.reference, revision: 'retired' }
const held = (rule: PermissionRule, of: Partial<typeof run> = {}) => ({
  permissions: {
    revision: '6',
    assignments: [
      {
        capabilityId: run.capabilityId,
        enforcementKey: run.enforcementKey,
        ...of,
        definition: STALE,
        rule,
        source,
      },
    ],
  },
})

describe('what a session prohibits, as a person is told of it', () => {
  it('names the gate as the settings do, and is taken back under what it was written, at the revision read', () => {
    const [denial, ...more] = sessionDenialsIn(
      declarations,
      held({ pick: 'deny', allowedSet: null }),
    )
    expect(more).toEqual([])
    expect(denial).toMatchObject({
      title: run.title,
      liftedBy: { rule: null, definition: STALE, expectedRevision: '6' },
    })
  })

  it('takes back one target and leaves the others, under the definition of now', () => {
    const rule = {
      pick: 'ask',
      allowedSet: null,
      targets: [
        { target: 'A', pick: 'deny' },
        { target: 'B', pick: 'auto' },
      ],
    }
    const denials = sessionDenialsIn(declarations, held(rule))
    expect(denials.map(({ target }) => target)).toEqual(['A'])
    expect(denials[0]?.liftedBy).toMatchObject({
      rule: { pick: 'ask', targets: [{ target: 'B', pick: 'auto' }] },
      definition: run.reference,
    })
  })

  it('lists no value that lets the gate through, and lists one nothing declares any more by its key', () => {
    expect(sessionDenialsIn(declarations, held({ pick: 'auto', allowedSet: null }))).toEqual([])
    const gone = held({ pick: 'deny', allowedSet: null }, { capabilityId: 'tool.Gone' })
    expect(sessionDenialsIn(declarations, gone)).toMatchObject([
      { title: 'tool.Gone tool.run', liftedBy: { rule: null } },
    ])
  })
})
