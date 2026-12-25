// @module-tag slow
// Starts the release tree twice over the same storage: a second workspace attached when the server stopped before the session answered.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Consumers, DrbId, DrbServices, Outcome } from '@omne-harness/drb-contract'
import { drbKey, drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import { WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { onReleaseTreeRuns, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { plannedModel } from '../../support/planned-model.ts'

type Body = Record<string, unknown>
async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Body> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return (JSON.parse(ran.stdout) as { body: Body }).body
}

const PERSON = { kind: 'person', principal: 'registrar' } as const
function drbOf(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  const valueOf = <T>(answer: Outcome<T>): T => {
    if (answer.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  return {
    services,
    asker,
    attached: async (session: string) => valueOf(await services.attached.read(asker, session)),
    async state(id: DrbId) {
      const { life } = valueOf(await services.manage.show(asker, id)).drb
      if (life.state !== 'open') return `${life.state} by ${life.by.kind}`
      return life.unused === true ? `${life.sleep}, unused` : life.sleep
    },
  }
}

it(
  'is finished by the next start, sleeps and wakes with its session, and sleeps, listed no more, once the session works elsewhere',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'only-for-')))
    const registered = async (tree: ReleaseTree, name: string) => {
      mkdirSync(join(base, name))
      const { workspace, instance } = await ok(tree, ['workspace', 'register', join(base, name)])
      return { workspace: String(workspace), instance: String(instance) }
    }
    const args = ({ workspace, instance }: { workspace: string; instance: string }) =>
      ['--workspace', workspace, '--instance', instance] as const
    let session = ''
    let blog = { workspace: '', instance: '' }
    const exitCodes = await onReleaseTreeRuns({ script: plannedModel }, [
      async tree => {
        blog = await registered(tree, 'blog')
        const shop = await registered(tree, 'shop')
        const created = await ok(tree, ['create-session', '--definition', 'coding', ...args(blog)])
        session = String(created['session'])
        const drb = drbOf(tree)
        const { seen } = await drb.attached(session)
        const ports = tree.scope.get(drbPortsKey) as DrbPortsService
        const real = ports.current().consumers as Consumers
        ports.attach('consumers', { ...real, select: async () => ({ kind: 'unknown' }) })
        const ref = { kind: WORKSPACE_KIND, identity: shop.workspace }
        const what = { ...ref, scope: { instance: shop.instance } }
        const input = { operation: { kind: 'attach', what }, seen, request: 'attach-shop' } as const
        expect(await drb.services.attached.change(drb.asker, PERSON, session, input)).toEqual({
          kind: 'unknown',
        })
        expect((await drb.attached(session)).places.map(each => each.role.name)).toEqual(['blog'])
      },
      async tree => {
        const drb = drbOf(tree)
        const { seen, places } = await pollUntil(
          'the session selects the DRB of the two',
          () => drb.attached(session),
          now => now.places.length === 2,
        )
        expect(places.map(each => each.role.name)).toEqual(['blog', 'shop'])
        const id = (seen as { drb: DrbId }).drb
        const until = (state: string) =>
          pollUntil(
            `the DRB is ${state}`,
            () => drb.state(id),
            now => now === state,
          )
        await until('awake')
        await ok(tree, ['archive-session', '--session', session])
        await until('sleeping')
        await ok(tree, ['unarchive-session', '--session', session])
        await until('awake')
        expect((await drb.attached(session)).places).toHaveLength(2)
        await ok(tree, ['select-resource', '--session', session, ...args(blog)])
        await until('sleeping, unused')
      },
    ])
    expect(exitCodes).toEqual([0, 0])
  },
)
