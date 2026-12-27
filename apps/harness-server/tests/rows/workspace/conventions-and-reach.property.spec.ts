import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { succeed } from '@omne-harness/operation-result'
import type { WorkspaceTargetCheck } from '@omne-harness/session-access'
import { declarationOver, readDeclarations, relativePath } from '@omne-harness/workspace-contract'
import type { OutsideFiles } from '@omne-harness/workspace-local'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { workspaceMemberPorts } from '../../../src/rows/drb-resources/workspace.ts'
import { reachingTargets } from '../../../src/rows/session-ad03/working-directory.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { portOf } from './files-port-world.ts'

const TENANT_TEXT =
  '{"organization":"org_0123456789abcdefghjkmnpqrs","account":"acc_0123456789abcdefghjkmnpqrs"}'
const DIRECTORIES = ['.', 'docs', 'docs/deep', 'src', 'nowhere'] as const
const declarations = fc.dictionary(
  fc.constantFrom(...DIRECTORIES),
  fc.constantFrom('code', 'vault', 'drive', 'nobody-knows-it'),
)

let root = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-reach-')))
  for (const each of ['.omne', '.omne.local', 'docs/deep', 'src'])
    mkdirSync(join(root, each), { recursive: true })
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** What a session may read and write there, as the step works it out and as a DRB does for a member. */
async function reachOf(setting: OutsideFiles) {
  const outsideFiles = () => ({ read: async () => succeed(setting) })
  const { dev, ino } = lstatSync(root, { bigint: true })
  const checked = { kind: 'attachable', directory: root, rootIdentity: `${dev}:${ino}` }
  const check = async () => checked as unknown as WorkspaceTargetCheck
  const members = workspaceMemberPorts({
    now: () => '',
    instances: () => undefined,
    outsideFiles,
    brought: async () => null,
  })
  const asker = { tenant: TENANT_TEXT, principal: 'alice' } as never
  const input = { principal: 'alice', tenant: fixtureTenant('a'), workspace: 'w', instance: 'i' }
  return Promise.all([
    reachingTargets({ check }, outsideFiles)!.check(input as never),
    ...['.', 'docs', 'docs/deep'].map(each => members.place(asker, join(root, each), root)),
  ])
}

it('whatever is declared, a session may read and write exactly what it might without it', async () => {
  const settings = ['none', 'read', 'read-write'] as const
  const before = await Promise.all(settings.map(reachOf))
  expect(before[0]?.[0]).toMatchObject({ files: { read: root, write: root } })
  await fc.assert(
    fc.asyncProperty(declarations, declarations, async (shared, local) => {
      writeFileSync(join(root, '.omne/workspace.json'), JSON.stringify({ conventions: shared }))
      writeFileSync(
        join(root, '.omne.local/workspace.json'),
        JSON.stringify({ conventions: local }),
      )
      expect(await Promise.all(settings.map(reachOf))).toEqual(before)
    }),
    { numRuns: 60 },
  )
})

it('whatever is declared, a plugin reads only below what is declared as the convention it alone interprets', async () => {
  const paths = ['a.md', 'docs/a.md', 'docs/deep/a.md', 'src/a.ts', '.omne/workspace.json']
  await fc.assert(
    fc.asyncProperty(declarations, async shared => {
      const declared = JSON.stringify({ conventions: shared })
      const { ask } = portOf({
        declared,
        interpreters: { vault: 'notes', drive: 'another' },
        texts: Object.fromEntries(paths.map(path => [path, 'text'])),
      })
      const answer = await ask('read', { paths })
      const said = readDeclarations({ shared: declared, local: null })
      if (said.kind !== 'read' || answer.outcome !== 'done') throw new Error('not read')
      const isIts = (path: string) =>
        declarationOver(said.declared, relativePath(path)!)?.convention === 'vault'
      const { files } = answer.value as { files: { path: string; kind: string }[] }
      expect(files.map(({ path, kind }) => [path, kind])).toEqual(
        paths.map(path => [path, isIts(path) ? 'read' : 'refused']),
      )
    }),
    { numRuns: 200 },
  )
})
