import {
  FILE_PAGES,
  ROOT_PATH,
  type CopyTold,
  type InstanceId,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { Root } from '../instance-place.ts'
import type { CopyDeps } from './dependencies.ts'
import { workspaceOf, type Places } from './places.ts'
import { settingsIn } from './settings-of-copy.ts'
import { readIn } from './trouble.ts'

const NAMED = 8

export function createTelling(deps: CopyDeps, places: Places) {
  const { store, copies, contents } = deps

  const entriesOf = async (root: Root) => {
    const listed = await contents.list(
      { ...root, path: ROOT_PATH },
      { limit: FILE_PAGES.entries },
    )
    return listed.kind === 'read' ? listed.value.entries : []
  }

  async function notHere(source: Root, copy: Root) {
    const here = new Set((await entriesOf(copy)).map(({ name }) => name))
    const paths = (await entriesOf(source))
      .filter(({ name, ignored }) => ignored && !here.has(name))
      .map(({ name }) => name as RelativePath)
    return { count: paths.length, first: paths.slice(0, NAMED) }
  }

  return async (tenant: string, instance: InstanceId): Promise<CopyTold | null> => {
    const record = readIn(await store.copy(instance))
    if (record === null || record.origin.tenant !== tenant || record.state.kind === 'closed')
      return null
    const { workspace, origin, directory, copy } = record
    const { source } = origin
    const [from, to] = await Promise.all(
      [source, copy].map(each => places.find(tenant, workspace, each)),
    )
    const checkpoints = copies.checkpointsOf(workspace)
    const read = await settingsIn({ ...deps, places }, checkpoints, origin.start, {
      tenant,
      workspace,
      source,
    })
    const { prepare = null, check = null } = read.kind === 'read' ? read.settings : {}
    return {
      copy,
      workspace: workspaceOf(workspace),
      source,
      name: origin.name,
      directory,
      notHere:
        from?.kind === 'place' && to?.kind === 'place'
          ? await notHere(from.place.root, to.place.root)
          : { count: 0, first: [] },
      prepare,
      check,
    }
  }
}
