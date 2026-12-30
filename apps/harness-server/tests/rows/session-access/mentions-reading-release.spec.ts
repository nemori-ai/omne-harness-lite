// @module-tag slow
// Starts the release tree twice on one state: what may be pointed at goes by whether the session may read files, running or not.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, files, plannedModel, planner } from '../../support/planned-model.ts'
import { savedClients, sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTreeRuns, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { setGate } from '../authorization/release-flow-support.ts'

const FILES = { kind: 'asset', category: 'tool', name: 'Files' } as const

async function sessionIn(tree: ReleaseTree, shop: RegisteredWorkspace): Promise<string> {
  const { body } = await cliOk(tree, ['create-session', '--definition', 'coding'])
  const session = String(body['session'])
  const drb = await drbOfWorkspaces(tree, [shop])
  await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
  return session
}

let openings = 0
const search = (tree: ReleaseTree, session: string, words: string) =>
  savedClients(tree.port, tree.home).session['search-mentions']({
    tenant: tenantOf(savedTenant(tree.home)),
    session: sessionRef(session),
    opening: `o-${String(openings++)}`,
    words,
    recent: [],
    used: [],
    from: [{ source: 'workspace', after: null }],
  })

async function found(tree: ReleaseTree, session: string, words: string) {
  const answer = await search(tree, session, words)
  if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
  const given = answer.body.sources.find(({ source }) => source === 'workspace')?.answer
  return given?.kind === 'found' ? given.things.map(({ shown }) => shown) : given
}

const pointing = (tree: ReleaseTree, session: string, path: string) =>
  tree.cli(['send-input', '--session', session, '--text', 'WORDS', '--ref', path])

it(
  'a session new, at rest or come back after a restart finds what it may read; of files it may not read now nothing is told, and nothing of why',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'mentions-reading-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    let shop: RegisteredWorkspace
    let [fresh, used] = ['', '']
    const cart = () => join(shop.directory, 'cart.ts')
    await onReleaseTreeRuns({ script: plannedModel }, [
      async tree => {
        shop = await registeredProject(tree, root, 'shop')
        writeFileSync(cart(), 'x\n')
        fresh = await sessionIn(tree, shop)
        expect(await found(tree, fresh, 'cart')).toEqual(['@cart.ts'])
        used = await sessionIn(tree, shop)
        await planner(tree)(used, [files('read', { path: cart() })])
        expect(await found(tree, used, 'cart')).toEqual(['@cart.ts'])
      },
      async tree => {
        await pollUntil(
          'the server just started to have a basis to answer on',
          () => search(tree, fresh, 'cart'),
          ({ outcome }) => outcome !== 'basis-unavailable',
        )
        for (const session of [fresh, used])
          expect(await found(tree, session, 'cart')).toEqual(['@cart.ts'])

        await setGate(tree, FILES, 'read', 'deny', 'no-reading')
        for (const session of [fresh, used]) {
          expect(await found(tree, session, 'cart')).toEqual([])
          expect(await found(tree, session, 'shop')).toEqual(['@shop'])
          const [there, never] = [
            await pointing(tree, session, cart()),
            await pointing(tree, session, join(shop.directory, 'never.ts')),
          ]
          expect(there.status).toBe(3)
          expect(there.stderr.replaceAll('cart.ts', 'never.ts')).toBe(never.stderr)
        }

        await setGate(tree, FILES, 'read', 'ask', 'reading-asked')
        for (const session of [fresh, used])
          expect(await found(tree, session, 'cart')).toEqual(['@cart.ts'])

        await setGate(tree, FILES, 'read', 'auto', 'reading-again')
        expect(await found(tree, fresh, 'cart')).toEqual(['@cart.ts'])
        const sent = await pointing(tree, fresh, cart())
        expect([sent.status, sent.stderr]).toEqual([0, ''])
      },
    ])
  },
)
