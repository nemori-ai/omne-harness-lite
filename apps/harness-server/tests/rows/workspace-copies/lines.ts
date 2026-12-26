import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DispatchId, DispatchShown } from '@omne-harness/dispatch-contract'
import { agents, cliOk, files, plan, type PlannedCall } from '../../support/planned-model.ts'
import { pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import type { RegisteredWorkspace } from '../../support/workspaces.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

export const put = (root: string, all: Readonly<Record<string, string>>): void => {
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
export const textAt = (root: string, path: string): string | null =>
  existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null

export const newBase = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'copies-release-')))

/** A repository with a commit and changes that are in none. */
export function shopIn(base: string, committed: Readonly<Record<string, string>>): string {
  const root = join(base, 'shop')
  mkdirSync(root)
  put(root, committed)
  const git = (...args: readonly string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', ...args], { cwd: root })
  git('init', '--quiet', '-b', 'main')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'start')
  return root
}

export async function registered(
  tree: Pick<ReleaseTree, 'cli'>,
  directory: string,
): Promise<RegisteredWorkspace> {
  const { body } = await cliOk(tree, ['workspace', 'register', directory])
  const { workspace, instance } = body as { workspace: string; instance: string }
  const at = ['--workspace', workspace, '--instance', instance]
  return { workspace, instance, directory, at }
}

export const write = (path: string, text: string): PlannedCall =>
  files('write', { path, text, mode: 'create' })
export const edit = (path: string, from: string, to: string): PlannedCall =>
  files('edit', { path, old_text: from, new_text: to })
export const read = (path: string): PlannedCall => files('read', { path })
export const report = (text: string): PlannedCall => agents('report', { text })

/** A session that has the workspace selected, and dispatches lines that work in copies of it. */
export async function dispatcherIn(tree: ReleaseTree, shop: RegisteredWorkspace, known?: string) {
  const parent = known ?? (await tree.startSession('Say hello.'))
  if (known === undefined) {
    await settled(tree, parent)
    await cliOk(tree, ['select-resource', '--session', parent, ...shop.at])
  }
  const registry = await registryAs(tree, parent)
  const ask = (name: string, steps: readonly (readonly PlannedCall[])[], call = `call-${name}`) =>
    registry.dispatching.dispatch(registry.ctx, {
      mode: 'delegate',
      agent: 'general-purpose',
      instruction: plan(...steps),
      call,
      name,
      isolated: true,
    } as never)
  return {
    parent,
    registry,
    ask,
    async begun(name: string, steps: readonly (readonly PlannedCall[])[], call?: string) {
      const accepted = await ask(name, steps, call)
      if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
      return accepted.value
    },
    ended: (id: DispatchId): Promise<DispatchShown> =>
      pollUntil(
        `the end of ${id}`,
        () => registry.shown(id),
        shown => shown.state !== 'started' && shown.state !== 'accepted',
      ),
  }
}
