// @module-tag slow
// Starts the release tree and takes directories no workspace was made of, as the picker of the interface does.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@omne-harness/sdk/core'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'
import { expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  protocolClients,
  protocolTransport,
  tenantOf,
  type SessionRef,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'

const GIT = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid']

/** A repository, and another working copy of it beside it. */
function repository(base: string): Readonly<{ root: string; copy: string }> {
  const root = join(base, 'shop')
  mkdirSync(root)
  const git = (...args: string[]) => execFileSync('git', [...GIT, ...args], { cwd: root })
  git('init', '-q')
  writeFileSync(join(root, 'README.md'), '# shop\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  const copy = join(base, 'shop-fix')
  git('worktree', 'add', '-q', copy)
  return { root, copy }
}

function clientsOf(tree: ReleaseTree) {
  const origin = `http://127.0.0.1:${String(tree.port)}`
  const text = savedTenant(tree.home)
  const credentials = () => ({ proof: savedLoginProof(tree.home), tenant: text })
  return {
    tenant: tenantOf(text),
    session: protocolClients(origin, credentials).session,
    workspace: createClient(workspaceProtocol, protocolTransport(origin, credentials)),
  }
}

it(
  'a directory is taken and worked in under one request; a session that stands elsewhere than the person saw is left alone',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-claim-')))
    const { root, copy } = repository(base)
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const { tenant, session: sessions, workspace } = clientsOf(tree)
      const claim = async (address: string, operation: string) => {
        const answer = await workspace.claim({ tenant, operation, address })
        if (answer.outcome !== 'succeeded' && answer.outcome !== 'no-change')
          throw new Error(JSON.stringify(answer))
        return answer
      }
      const made = await claim(root, 'claim-1')
      expect([made.outcome, made.body.by]).toEqual(['succeeded', 'registered'])
      const again = await claim(root, 'claim-1')
      expect([again.outcome, again.body]).toEqual(['no-change', { ...made.body, by: 'known' }])
      const second = await claim(copy, 'claim-2')
      expect(second.body).toMatchObject({ workspace: made.body.workspace, by: 'associated' })
      expect(
        await workspace.claim({ tenant, operation: 'c', address: join(base, 'gone') }),
      ).toEqual({ outcome: 'invalid', body: { reason: 'not-found' } })

      const created = await tree.cli(['create-session', '--definition', 'coding'])
      const { body } = JSON.parse(created.stdout) as { body: { session: SessionRef } }
      const { session } = body
      const at = (claimed: typeof made) =>
        ({
          kind: 'workspace',
          workspace: claimed.body.workspace,
          instance: claimed.body.instance,
        }) as const
      const NOTHING = { resource: null, emptied: false }
      const select = (
        controlId: string,
        resource: ReturnType<typeof at> | null,
        seen: Readonly<{ resource: ReturnType<typeof at> | null; emptied: boolean }>,
      ) => sessions['select-resource']({ tenant, session, controlId, resource, seen })
      const stands = async () => {
        const read = await sessions['read-resource-selection']({ tenant, session })
        return read.outcome === 'succeeded' ? read.body.resource : read
      }

      expect((await select('claim-1', at(made), NOTHING)).outcome).toBe('succeeded')
      expect(await select('late', at(second), NOTHING)).toEqual({ outcome: 'conflict', body: {} })
      expect(await stands()).toEqual(at(made))
      expect((await select('claim-1', at(made), NOTHING)).outcome).toBe('succeeded')
      const looked = { resource: at(made), emptied: false }
      expect((await select('looked', at(second), looked)).outcome).toBe('succeeded')
      expect(await stands()).toEqual(at(second))
    })
    expect(exitCode).toBe(0)
  },
)
