// @module-tag slow
// Starts the release tree; a person and an agent change where one session works, and its history is read as a client reads it.
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  cliOk,
  direct,
  files,
  plannedModel,
  planner,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { historyOf, onReleaseTree } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  outsideFiles,
  registeredProject,
  releaseDrb,
  selectionOf,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { registryAs } from '../dispatch/release-support.ts'
import { drbsAs } from '../drb-resources/person.ts'

const write = (path: string): PlannedCall => files('write', { path, text: 'w', mode: 'create' })
const read = (path: string): PlannedCall => files('read', { path })
const attached = ({ workspace, instance }: RegisteredWorkspace, name: string) => ({
  workspace,
  instance,
  name,
  writable: true,
})
const PERSON = { who: 'person', session: 'this' }
const AGENT = { who: 'agent', session: 'this' }

it(
  'each change of where a session works is one entry of the history a client reads, with the workspaces before and after it, who changed them and whether a Run was going; with all of them taken away files are out of reach until a person says to work without one; an archived session is not changed',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-changes-')))
    const options = {
      script: plannedModel,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['session.workspace-changed'],
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const drb = await drbOfWorkspaces(tree, [shop, docs])
      const created = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
        ...shop.at,
      ])
      const session = String(created.body['session'])
      const step = planner(tree)
      const select = async (...target: readonly string[]) =>
        cliOk(tree, ['select-resource', '--session', session, ...target])
      const changes = async () =>
        (await historyOf(tree, session))
          .filter(entry => entry.kind === 'session.workspace-changed')
          .map(({ payload }) => {
            const { attached, attachedBefore, by, duringRun, emptied } = payload as Record<
              string,
              unknown
            >
            const change = { attached, attachedBefore, by, duringRun }
            return emptied === undefined ? change : { ...change, emptied }
          })
      const [inShop, inDocs] = [attached(shop, 'shop'), attached(docs, 'docs')]

      await select(...docs.at)
      await select(...docs.at)
      const toDocs = { attached: [inDocs], attachedBefore: [inShop], by: PERSON, duringRun: false }
      expect(await changes()).toEqual([toDocs])

      await select('--drb', drb)
      await select('--drb', drb)
      const toBoth = {
        attached: [inShop, inDocs],
        attachedBefore: [inDocs],
        by: PERSON,
        duringRun: false,
      }
      expect(await changes()).toEqual([toDocs, toBoth])
      expect(await selectionOf(tree, session)).toMatchObject({
        state: 'drb',
        attached: [shop, docs].map(each => ({
          instance: each.instance,
          state: 'usable',
          directory: each.directory,
          reason: null,
        })),
      })

      await step(session, [direct('SwitchWorkspace', { workspace: docs.workspace })])
      const back = {
        attached: [inDocs],
        attachedBefore: [inShop, inDocs],
        by: AGENT,
        duringRun: true,
      }
      expect(await changes()).toEqual([toDocs, toBoth, back])

      await select('--drb', drb)
      const left = await drbsAs(tree)('leave', { session, controlId: 'leave-1' })
      expect(left).toEqual({ outcome: 'succeeded', body: { left: drb } })
      const emptied = {
        attached: [],
        attachedBefore: [inShop, inDocs],
        by: PERSON,
        duringRun: false,
        emptied: true,
      }
      expect((await changes()).at(-1)).toEqual(emptied)
      expect(await selectionOf(tree, session)).toMatchObject({ resource: null, emptied: true })
      const readme = join(shop.directory, 'README.md')
      const inBase = join(base, 'loose.txt')
      const refusals = await step(session, [read(readme), write(inBase), write('here.txt')])
      expect(outsideFiles(refusals)).toBe(3)
      expect(refusals).toContain('Attach a workspace first')
      expect(existsSync(inBase)).toBe(false)

      const registry = await registryAs(tree, session)
      const dispatched = await registry.dispatching.dispatch(registry.ctx, {
        mode: 'delegate',
        agent: 'coding',
        instruction: 'Say one word.',
        call: 'call-from-nowhere',
      } as never)
      if (dispatched.kind !== 'done') throw new Error(JSON.stringify(dispatched))
      expect(await selectionOf(tree, dispatched.value.session)).toMatchObject({
        resource: null,
        emptied: true,
      })

      await select('--none')
      const without = { attached: [], attachedBefore: [], by: PERSON, duringRun: false }
      expect((await changes()).at(-1)).toEqual(without)
      expect(await selectionOf(tree, session)).not.toHaveProperty('emptied')
      await step(session, [write(inBase)])
      expect(readFileSync(inBase, 'utf8')).toBe('w')

      await select('--drb', drb)
      await releaseDrb(tree, drb)
      expect(await selectionOf(tree, session)).toMatchObject({
        state: 'unusable',
        attached: [inShop, inDocs].map(each => ({ ...each, state: 'unusable', directory: null })),
      })

      const before = await changes()
      expect(await tree.archive(session)).toHaveProperty('ok')
      const late = await tree.cli(['select-resource', '--session', session, ...shop.at])
      expect([late.status, late.stdout]).toEqual([3, expect.stringContaining('"archived"')])
      expect(await changes()).toEqual(before)
    })
    expect(exitCode).toBe(0)
  },
)
