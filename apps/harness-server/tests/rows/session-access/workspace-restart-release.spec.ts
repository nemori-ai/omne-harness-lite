// @module-tag slow
// Starts the release tree, changes where three sessions work, starts the process again and lets each take one more step.
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cliOk, files, plannedModel, planner } from '../../support/planned-model.ts'
import { historyOf, onReleaseTreeRuns, type ReleaseTree } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  selectionOf,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { drbsAs } from '../drb-resources/person.ts'

const write = (path: string) => files('write', { path, text: path, mode: 'create' })
const read = (path: string) => files('read', { path })

it(
  'where a session works outlives the process: one that moved, one whose workspaces were all taken away and one at a DRB each stand as before and reach the same files, the second still none',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-restart-')))
    const options = {
      script: plannedModel,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['session.workspace-changed'],
    }
    let [shop, docs]: RegisteredWorkspace[] = []
    let sessions: Readonly<Record<'moved' | 'emptied' | 'atDrb', string>> | undefined
    let before: unknown
    const standing = async (tree: ReleaseTree) => {
      const each = async (session: string) => {
        const changes = (await historyOf(tree, session)).filter(
          entry => entry.kind === 'session.workspace-changed',
        )
        return { selection: await selectionOf(tree, session), changes }
      }
      const { moved, emptied, atDrb } = sessions!
      return {
        moved: await each(moved),
        emptied: await each(emptied),
        atDrb: await each(atDrb),
      }
    }

    await onReleaseTreeRuns(options, [
      async tree => {
        shop = await registeredProject(tree, base, 'shop')
        docs = await registeredProject(tree, base, 'docs')
        const drb = await drbOfWorkspaces(tree, [shop, docs])
        const { at } = shop
        const session = async () => {
          const created = await cliOk(tree, ['create-session', '--definition', 'coding', ...at])
          return String(created.body['session'])
        }
        const select = (id: string, ...target: readonly string[]) =>
          cliOk(tree, ['select-resource', '--session', id, ...target])
        const [moved, emptied, atDrb] = [await session(), await session(), await session()]
        sessions = { moved, emptied, atDrb }
        await select(moved, ...docs.at)
        await select(emptied, '--drb', drb)
        const left = await drbsAs(tree)('leave', { session: emptied, controlId: 'leave-1' })
        expect(left).toEqual({ outcome: 'succeeded', body: { left: drb } })
        await select(atDrb, '--drb', drb)
        const now = await standing(tree)
        expect(now).toMatchObject({
          moved: { selection: { state: 'attached', directory: docs.directory } },
          emptied: { selection: { resource: null, emptied: true, attached: [] } },
          atDrb: { selection: { resource: { kind: 'drb', drb }, state: 'drb' } },
        })
        before = now
      },
      async tree => {
        expect(await standing(tree)).toEqual(before)
        const { moved, emptied, atDrb } = sessions!
        const step = planner(tree)
        const outside = (name: string) => join(base, `${name}.txt`)
        const refusals = (text: string) => text.match(/reason=outsideScope/gu)?.length ?? 0

        const inDocs = await step(moved, [write('moved.txt'), write(outside('moved'))])
        expect([refusals(inDocs), existsSync(outside('moved'))]).toEqual([1, false])
        expect(readFileSync(join(docs!.directory, 'moved.txt'), 'utf8')).toBe('moved.txt')

        const nowhere = await step(emptied, [
          read(join(shop!.directory, 'README.md')),
          write(outside('emptied')),
          write('emptied.txt'),
        ])
        expect([refusals(nowhere), existsSync(outside('emptied'))]).toEqual([3, false])

        const inSecond = join(docs!.directory, 'at-drb.txt')
        const inBoth = await step(atDrb, [write(inSecond), write(outside('at-drb'))])
        expect([refusals(inBoth), existsSync(outside('at-drb'))]).toEqual([1, false])
        expect(existsSync(inSecond)).toBe(true)
      },
    ])
  },
)
