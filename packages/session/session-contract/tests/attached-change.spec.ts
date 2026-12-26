import { expect, it } from 'vitest'
import { attachedChangeOperation } from '../src/attached-change.ts'
import { creation, evidence, sessionId } from '../src/testing.ts'
import type { AttachedWorkspace, DeclarationChange, WorkSnapshot } from '../src/index.ts'

type Change = Extract<DeclarationChange, { kind: 'workspace' }>
const at = { tenant: 't1', session: sessionId('ses_1') }
const place = (name: string): AttachedWorkspace => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  name,
  writable: true,
})
const inDrb = (...names: readonly string[]): Change => ({
  kind: 'workspace',
  value: null,
  workspaceAttachment: null,
  drb: { drb: 'drb_1', basis: 'in-use@2' },
  attached: names.map(place),
  by: { who: 'agent', session: 'this' },
  basis: evidence('basis'),
})
const snapshot = (
  changes: readonly Change[],
  lifecycle: WorkSnapshot['lifecycle'] = 'dormant',
) => ({
  creation: creation(),
  changes,
  lifecycle,
  revisions: { workspace: String(changes.length), declarations: '0' },
})

it('names one operation until what is attached changes again, whoever made the change', () => {
  const standing = snapshot([inDrb('a', 'b')])
  const operation = attachedChangeOperation(at, standing, inDrb('b', 'a'))
  expect(operation).not.toBeNull()
  const byPerson = { ...inDrb('b', 'a'), by: { who: 'person', session: 'another' } } as const
  expect(attachedChangeOperation(at, standing, byPerson)).toBe(operation)
  const later = snapshot([inDrb('a', 'b'), inDrb('b', 'a')])
  const back = attachedChangeOperation(at, later, inDrb('a', 'b'))
  expect(back).not.toBeNull()
  expect(back).not.toBe(operation)
  expect(attachedChangeOperation({ ...at, tenant: 't2' }, standing, inDrb('b', 'a'))).not.toBe(
    operation,
  )
})

it('is none when the session said so last, or is archived', () => {
  expect(attachedChangeOperation(at, snapshot([inDrb('a')]), inDrb('a'))).toBeNull()
  expect(attachedChangeOperation(at, snapshot([inDrb('a')], 'archived'), inDrb('b'))).toBeNull()
})
