import { expect, it } from 'vitest'
import { mainRootOf, pinnedRoots, type ToolCallRoot } from '@omne-harness/tool-contract'
import { ownerOf } from '@omne-harness/tool-contract/provider'
import { testingWorkspace } from '@omne-harness/tool-contract/testing'

const id = testingWorkspace('wsp_00000000000000000000000001')
const root = (path: string, instance: string, top = path): ToolCallRoot => ({
  path,
  workspace: { id, instance, root: top },
})
const outer = root('/w', 'outer')
const inner = root('/w/pkg', 'inner')
const part = root('/w/sub', 'outer', '/w')
const page: ToolCallRoot = { path: '/w/pkg/page', workspace: null }

it.each([
  ['the only one', [outer], '/w/a', ['outer', 'a']],
  ['the deepest, in either order', [outer, inner], '/w/pkg/b', ['inner', 'b']],
  ['the deepest, in either order', [inner, outer], '/w/pkg/b', ['inner', 'b']],
  ['the outer one beside the inner', [inner, outer], '/w/pkg2/b', ['outer', 'pkg2/b']],
  ['the whole instance, though only a part is attached', [part], '/w/a', ['outer', 'a']],
  ['the same by two roots', [outer, part], '/w/sub/s', ['outer', 'sub/s']],
  ['the root itself', [outer, inner], '/w/pkg', ['inner', '']],
  ['none outside', [outer, inner], '/x/o', null],
  ['none where what is attached is no workspace', [page], '/w/pkg/page/a', null],
  ['none with nothing attached', [], '/w/a', null],
] as const)('a path is owned by %s', (_, roots, path, expected) => {
  const owner = ownerOf(roots, path, 'posix')
  expect(owner && [owner.workspace.instance, owner.below.join('/')]).toEqual(expected)
})

it('the main root is the one the call works in, whichever place it has', () => {
  expect(mainRootOf({ path: '/w/pkg', roots: [outer, inner] })).toBe(inner)
  expect(mainRootOf({ path: '/default', roots: [outer] })).toBeUndefined()
})

it('says once which instances a call was pinned to', () => {
  const read = pinnedRoots({ path: '/w', roots: [outer, part, page, inner] })
  expect(read.kind).toBe('read')
  expect(read.instances.map(({ instance }) => instance)).toEqual(['outer', 'inner'])
  expect(pinnedRoots(undefined)).toEqual({ kind: 'read', roots: [], instances: [] })
})

it('does not read a directory of another form, and still knows the instance it names', () => {
  const earlier = (workspace: unknown) => ({ path: '/w', workspace, files: {} }) as never
  const named = { id, instance: 'outer' }
  expect(pinnedRoots(earlier(named))).toEqual({ kind: 'not-read', instances: [named] })
  expect(pinnedRoots(earlier(null))).toEqual({ kind: 'not-read', instances: [] })
  expect(mainRootOf(earlier(named))).toBeUndefined()
})
