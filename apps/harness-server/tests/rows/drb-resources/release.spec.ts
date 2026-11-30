// @module-tag slow
// Starts the release tree, holds a workspace instance in a DRB, and reads it over drbs/v1.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { runOmne, savedLoginProof, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'

type Reply = { outcome: string; body: Record<string, any> }

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

/** One call of `drbs/v1/<operation>` as the account whose client state is `home`. */
const caller = (tree: ReleaseTree, home: string) => async (operation: string, body: object) => {
  const response = await fetch(`http://127.0.0.1:${String(tree.port)}/api/drbs/v1/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': `m-drb-${operation}`,
    },
    body: JSON.stringify({ tenant: savedTenant(home), ...body }),
  })
  return (await response.json()) as Reply
}

async function stranger(tree: ReleaseTree) {
  const base = dirname(tree.home)
  const home = join(base, 'gina')
  for (const command of ['register', 'login']) {
    const server = `http://127.0.0.1:${String(tree.port)}`
    const args = [command, '--login-identifier', 'gina']
    const done = await runOmne({ args, home, server, cwd: base, credential: 'gina-pw-drb-71c2' })
    expect(done.status, done.stderr).toBe(0)
  }
  return caller(tree, home)
}

function drbOf(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  return async (workspace: string, instance: string, directories: readonly (string | null)[]) => {
    const made = await services.manage.create(
      asker,
      { kind: 'person', principal: 'erin' },
      {
        title: 'the blog',
        purpose: 'a test',
        scope: '',
        members: directories.map((directory, index) => ({
          ref: {
            kind: 'workspace',
            identity: workspace,
            scope: directory === null ? { instance } : { instance, directory },
          },
          role: { name: `part${String(index)}`, purpose: 'where the work is' },
        })),
        request: `blog ${directories.join(',')}`,
      },
    )
    if (made.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(made)}`)
    return made.value.drb.id as string
  }
}

describe('a DRB that holds a workspace instance, on the release tree', () => {
  it(
    'gives a directory and the whole instance as two roots, is read over drbs/v1 by its tenant only, and gives no root through a link out of the instance',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'drb-workspace-')))
      const blog = join(base, 'blog')
      mkdirSync(join(blog, 'docs'), { recursive: true })
      mkdirSync(join(base, 'outside'))
      symlinkSync(join(base, 'outside'), join(blog, 'away'))
      const options = { script: toolCallsThenText(() => []) }
      const exitCode = await onReleaseTree(options, async tree => {
        const registered = (await ok(tree, ['workspace', 'register', blog])).body
        const [workspace, instance] = [
          String(registered['workspace']),
          String(registered['instance']),
        ]
        const create = drbOf(tree)
        const id = await create(workspace, instance, ['docs', null])

        const call = caller(tree, tree.home)
        const shown = await call('show', { drb: id })
        expect(shown.outcome).toBe('succeeded')
        const states = (shown.body['members'] as { availability: { state: string } }[]).map(
          member => member.availability.state,
        )
        expect(states).toEqual(['ready', 'ready'])
        const listed = await call('list', { state: 'open', text: '', limit: 10 })
        expect(listed.outcome).toBe('succeeded')
        expect((listed.body['drbs'] as { id: string }[]).map(drb => drb.id)).toEqual([id])
        const gina = await stranger(tree)
        expect((await gina('list', { state: 'open', text: '', limit: 10 })).body).toEqual({
          drbs: [],
        })
        expect((await gina('show', { drb: id })).outcome).toBe('not-found')

        const created = await ok(tree, ['create-session', '--definition', 'coding'])
        const session = String(created.body['session'])
        await ok(tree, ['select-resource', '--session', session, '--drb', id])
        const read = await ok(tree, ['read-resource-selection', '--session', session])
        expect(read.body['state']).toBe('drb')
        expect(read.body['roots']).toEqual([
          { member: 'm1', directory: join(blog, 'docs') },
          { member: 'm2', directory: blog },
        ])

        const away = await create(workspace, instance, ['away'])
        await ok(tree, ['select-resource', '--session', session, '--drb', away])
        const out = await tree.cli(['read-resource-selection', '--session', session])
        expect(JSON.parse(out.stdout)).toMatchObject({ outcome: 'basis-unavailable' })
      })
      expect(exitCode).toBe(0)
    },
  )
})
