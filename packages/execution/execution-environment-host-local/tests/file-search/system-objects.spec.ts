import { beforeEach, expect, it } from 'vitest'
import type { FilesScope, ObjectToken } from '@omne-harness/execution-environment-contract'
import { withoutExcludedRoots } from '../../src/excluded-paths.ts'
import type { NativeTree } from '../../src/file-search/paged-tree.ts'
import { createHostFilesEngine } from '../../src/host-files.ts'
import {
  directory,
  done,
  join,
  mkdir,
  pagedTree,
  put,
  request,
  standIn,
  symlink,
  tokenAt,
} from './trees.ts'

beforeEach(context => context.skip(process.platform === 'win32'))

// The Windows helper names an object otherwise than Node does.
const named = ({ token }: ObjectToken): ObjectToken => ({ token: `volume/${token}` })
const plain = ({ token }: ObjectToken): ObjectToken => ({ token: token.slice('volume/'.length) })

const inside = standIn(false)
const native: NativeTree = {
  ...inside,
  async page(asked, window) {
    const page = await inside.page({ ...asked, named: asked.named && plain(asked.named) }, window)
    if (page.kind !== 'page') return page
    const own = <T extends ObjectToken>(entry: T): T => ({ ...entry, ...named(entry) })
    return { ...page, info: own(page.info), entries: page.entries.map(own) }
  },
}

it('a root left out by a path through a link is neither listed nor searched, whatever way the system names an object', async () => {
  const base = await directory()
  await mkdir(join(base, 'real', 'secret'), { recursive: true })
  await put(join(base, 'real', 'secret'), { 'inside.txt': 'needle' })
  await put(join(base, 'real'), { 'beside.txt': 'needle' })
  await symlink(join(base, 'real'), join(base, 'door'))
  const scope: FilesScope = {
    except: { read: [{ root: join(base, 'door', 'secret'), below: 'deepest' }] },
  }
  const objectOf = async (path: string) => named(await tokenAt(path))
  const files = withoutExcludedRoots(
    { ...createHostFilesEngine().facilityFor('others'), ...pagedTree({ scope, native, objectOf }) },
    { scope, pathStyle: 'posix', objectOf },
  )
  const at = async (path: string) => {
    const asked = await request(path)
    return { ...asked, named: asked.named && named(asked.named) }
  }
  const listed = done(await files.list(await at(join(base, 'real'))))
  expect(listed.entries.map(entry => entry.name)).toEqual(['beside.txt'])
  expect(listed.skipped).toMatchObject([{ why: 'outsideScope', count: 1 }])
  const pattern = { by: 'text', text: 'needle' } as const
  const found = done(await files.search({ ...(await at(base)), pattern, recursive: true }))
  expect(found.hits.map(hit => hit.path)).toEqual([join(base, 'real', 'beside.txt')])
  expect(found.skipped).toContainEqual(expect.objectContaining({ why: 'outsideScope' }))
})
