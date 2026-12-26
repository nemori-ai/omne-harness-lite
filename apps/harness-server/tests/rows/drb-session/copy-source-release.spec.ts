// @module-tag slow
// A session at a copy, on the release tree: what the copy comes from is not written, whichever way the session has the copy.
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  cliOk,
  command,
  drbCall as drb,
  files,
  plannedModel,
  planner,
} from '../../support/planned-model.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { drbOfWorkspaces, laidCopy, registeredProject } from '../../support/workspaces.ts'

const write = (path: string) => files('write', { path, text: 'w', mode: 'create' })
const shell = (script: string) => command('Shell', 'execute', { script }, 'a step of the test')

async function letWriteOutside(tree: ReleaseTree) {
  const face = faceOf(tree)
  const owner = { kind: 'independent', providerId: 'workspace', definitionId: 'outside-files' }
  const item = { ...(await loginAccess(tree)), owner, item: 'access' } as const
  const before = await face.describe(item as never)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const value = { kind: 'ordinary', value: 'read-write' }
  const change = { operation: 'let-write', expectedRevision: before.item.revision, value }
  expect(await face.set({ ...item, ...change } as never)).toMatchObject({ kind: 'written' })
}

it(
  'a session at a copy writes the copy and none of what it comes from: a file tool and a command are refused with the same place in the copy, also where a directory of the source is attached or files outside may be written',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const options = {
      script: plannedModel,
      permission: 'bypass-permissions',
    } as const
    const exitCode = await onReleaseTree(options, async tree => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'copy-source-')))
      const shop = await registeredProject(tree, base, 'shop')
      mkdirSync(join(shop.directory, 'docs'))
      const first = laidCopy(tree, base, 'first', shop)
      const second = laidCopy(tree, base, 'second', first)
      const step = planner(tree)
      const make = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
        ...second.at,
      ])
      const session = String(make.body['session'])
      const both = await drbOfWorkspaces(tree, [second, { ...shop, subdirectory: 'docs' }])

      const tried = async (name: string) => {
        const answers = await step(
          session,
          [write(join(shop.directory, `${name}.md`))],
          [write(join(shop.directory, 'docs', `${name}.md`))],
          [write(join(first.directory, `${name}.md`))],
          [shell(`echo x > ${join(shop.directory, 'docs', `${name}.sh`)}`)],
          [write(join(second.directory, `${name}.md`))],
          [files('read', { path: join(second.directory, 'README.md') })],
        )
        const results = answers.replaceAll('\\', '')
        const places = [`${name}.md`, `docs/${name}.md`, `docs/${name}.sh`]
        return {
          sources: [shop.directory, join(shop.directory, 'docs'), first.directory]
            .flatMap(at => [join(at, `${name}.md`), join(at, `${name}.sh`)])
            .filter(path => existsSync(path)),
          copy: existsSync(join(second.directory, `${name}.md`)),
          told: places.map(place =>
            results.includes(`In your copy it is "${join(second.directory, place)}"`),
          ),
          refused: results.split('this is the source your copy was made from').length - 1,
        }
      }
      const kept = { sources: [], copy: true, told: [true, true, true], refused: 4 }

      expect(await tried('straight')).toEqual(kept)
      await letWriteOutside(tree)
      expect(await tried('outside')).toEqual(kept)
      await cliOk(tree, ['select-resource', '--session', session, '--drb', both])
      expect(await tried('through-a-drb')).toEqual(kept)
      await step(session, [drb('leave', {})])
    })
    expect(exitCode).toBe(0)
  },
)
