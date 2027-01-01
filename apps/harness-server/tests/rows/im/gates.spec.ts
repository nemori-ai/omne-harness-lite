import { decideRelease, type ReleaseFacts } from '@omne-harness/authorization'
import { projectSessionPermissionMode } from '@omne-harness/session-adapters'
import { describe, expect, it } from 'vitest'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import { namedUngated } from '../../../src/entry/tool-release-manifest.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error(release.diagnostic)
const entry = release.manifest.entries.find(({ asset }) => asset.name === 'IM')
if (entry === undefined) throw new Error('no IM in this release')
const { gates } = entry

const source = { owner: 'test', record: 'r', revision: '1', digest: `sha256:${'0'.repeat(64)}` }
const modes = ['never', 'auto_permission', 'bypass-permissions'] as const
const attendances = ['attended', 'unattended'] as const
type Given = Pick<ReleaseFacts, 'dispatcherGrant'> & Readonly<{ isGrantedHere?: boolean }>

/** What becomes of a call that comes to this gate, the person having set nothing for it. */
function decided(
  id: string,
  mode: (typeof modes)[number],
  attendance: (typeof attendances)[number],
  { isGrantedHere = false, dispatcherGrant = null }: Given = {},
) {
  const gate = gates.find(each => each.id === id)
  if (gate?.default !== 'ask') throw new Error(`${id} does not ask`)
  const projected = projectSessionPermissionMode({
    adopted: { permission: mode } as never,
    creationSource: source,
    override: { value: mode, source },
    defaultMode: { kind: 'unavailable' },
    attendance,
  })
  if (projected.kind !== 'projected') throw new Error(projected.kind)
  const { kind, ...more } = decideRelease({
    carrier: false,
    verdict: { kind: 'decision-required', revision: 'v1' },
    session: {
      kind: 'read',
      revision: 's1',
      policy: projected.value.policy,
      policySource: source,
      once: null,
      sessionGrant: isGrantedHere ? { basis: 'v1', source } : null,
    },
    holders: { tenant: 't', session: 's' },
    gate: { capabilityId: 'tool.IM', enforcementKey: `tool.${id}` } as never,
    ceiling: gate.ceiling,
    dispatcherGrant,
  })
  return 'reason' in more ? `${kind}: ${more.reason}` : kind
}
const everyMode = (id: string, given?: Given) =>
  modes.flatMap(mode => attendances.map(attendance => decided(id, mode, attendance, given)))

describe('whether a word leaves without the person', () => {
  it('going on and answering with a draft are never let through by a mode, by what was allowed in the session, or by whoever sent the session', () => {
    const each = [
      'refuse: inquiry-policy',
      'refuse: inquiry-policy',
      'ask',
      'refuse: nobody-to-ask',
      'ask',
      'refuse: nobody-to-ask',
    ]
    const grant = { via: 'verdict' } as unknown as NonNullable<Given['dispatcherGrant']>
    for (const id of ['follow', 'draft', 'give']) {
      expect(everyMode(id)).toEqual(each)
      expect(everyMode(id, { isGrantedHere: true })).toEqual(each)
      expect(everyMode(id, { dispatcherGrant: grant })).toEqual(each)
    }
  })

  it('speaking first goes by the mode the person chose: it is refused, reviewed before it asks, or let through', () => {
    expect(everyMode('start')).toEqual([
      'refuse: inquiry-policy',
      'refuse: inquiry-policy',
      'review',
      'review',
      'release',
      'release',
    ])
  })

  it('only asking the person and saying that a talk is over come to no gate, and nothing that speaks does', () => {
    expect(namedUngated('IM')).toEqual(['ask', 'done'])
    const comeTo = Object.fromEntries(gates.map(({ id, commands }) => [id, commands]))
    expect(comeTo).toEqual({
      start: ['send'],
      follow: ['follow'],
      reply: ['reply'],
      draft: ['propose'],
      give: ['give'],
      check: ['look'],
      look: ['help', 'people', 'read'],
    })
  })
})
