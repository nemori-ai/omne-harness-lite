import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DrbId, DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../src/rows/drb-session/targets.ts'
import { savedTenant } from '../r9/support.ts'
import { cliOk, type Acting } from './planned-model.ts'
import type { ReleaseTree } from './release-tree.ts'

export type RegisteredWorkspace = Readonly<{
  workspace: string
  instance: string
  directory: string
  at: readonly string[]
}>

/** A project directory of this name under `base`, registered as a workspace of the tenant that acts. */
export async function registeredProject(
  tree: Pick<Acting, 'cli'>,
  base: string,
  name: string,
): Promise<RegisteredWorkspace> {
  const directory = join(base, name)
  mkdirSync(directory)
  writeFileSync(join(directory, 'README.md'), `# ${name}\n`)
  const { body } = await cliOk(tree, ['workspace', 'register', directory])
  const { workspace, instance } = body as { workspace: string; instance: string }
  return {
    workspace,
    instance,
    directory,
    at: ['--workspace', workspace, '--instance', instance],
  }
}

const person = { kind: 'person', principal: 'registrar' } as const

function drbAsRegistrar(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  return { services, asker: { tenant: drbTenantOf(tenant)!, principal } }
}

/** The DRB is released by the registrar of the tree: no session can select it from then on. */
export async function releaseDrb(tree: ReleaseTree, drb: string): Promise<void> {
  const { services, asker } = drbAsRegistrar(tree)
  const impact = await services.close.impact(asker, drb as DrbId, 'release')
  if (impact.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(impact)}`)
  const done = await services.close.release(asker, person, drb as DrbId, impact.value.basis)
  if (done.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(done)}`)
}

/** A workspace as a member of a DRB: the whole of it, or a directory under it; to read only when it says so. */
export type WorkspaceMember = RegisteredWorkspace &
  Readonly<{ subdirectory?: string; readonly?: true }>

/** A DRB of these workspaces in this order, made by the registrar of the tree; its identity. */
export async function drbOfWorkspaces(
  tree: ReleaseTree,
  members: readonly WorkspaceMember[],
): Promise<string> {
  const { services, asker } = drbAsRegistrar(tree)
  const made = await services.manage.create(asker, person, {
    title: 'workspaces together',
    purpose: 'a test',
    scope: '',
    members: members.map(({ workspace, instance, subdirectory, readonly }, index) => ({
      ref: {
        kind: 'workspace',
        identity: workspace,
        scope: {
          instance,
          ...(subdirectory === undefined ? {} : { directory: subdirectory }),
          ...(readonly === undefined ? {} : { readonly }),
        },
      },
      role: { name: `workspace${String(index)}`, purpose: 'a directory to work in' },
    })),
    request: `drb-of-${members.map(({ instance, readonly }) => `${instance}${readonly ? 'r' : ''}`).join('-')}`,
  })
  if (made.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(made)}`)
  return made.value.drb.id
}

/** The resource a session stands at, as a client reads it. */
export const selectionOf = async (tree: ReleaseTree, session: string) =>
  (
    await cliOk(tree, [
      'read-resource-selection',
      '--session',
      session,
      '--tenant',
      savedTenant(tree.home),
    ])
  ).body

/** How many calls in these results were kept out of a file by the scope of the session. */
export const outsideFiles = (results: string): number =>
  results.match(
    / is outside the files of this session|: no workspace is attached that this session may /gu,
  )?.length ?? 0
