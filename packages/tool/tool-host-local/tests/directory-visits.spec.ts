import { expect, it } from 'vitest'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { ToolCallDirectory } from '@omne-harness/tool-contract'
import { directoryObserver } from '../src/directory-visits.ts'

const idOf = (at: number) => {
  const read = workspaceCodec.parse(`wsp_${String(at).padStart(26, '0')}`)
  if (!read.ok) throw new Error('fixture workspace')
  return read.value
}
const root = (at: number, path: string, top = path) => ({
  path,
  workspace: { id: idOf(at), instance: `wsi_${String(at)}`, root: top },
})
const seenBy = (pinned: ToolCallDirectory | undefined, ...paths: readonly string[]) => {
  const observer = directoryObserver(pinned)
  for (const path of paths) observer.observed(path)
  return {
    enabled: observer.enabled,
    visits: observer
      .receipt()
      ?.map(each => [each.instance, each.generation, each.directories.join(' ')]),
  }
}
const roots = [root(1, '/shop'), root(2, '/docs'), root(3, '/shop/inner')]

it('tells what was entered of each attached workspace apart, by the one that holds it deepest', () => {
  const pinned = { path: '/shop', roots, generation: '4' }
  const paths = ['/docs/b', '/shop/src', '/docs/a', '/shop/inner/x', '/elsewhere', 'src', '/docs/a']
  expect(seenBy(pinned, ...paths)).toEqual({
    enabled: true,
    visits: [
      ['wsi_2', '4', '/docs/a /docs/b'],
      ['wsi_1', '4', '/shop/src'],
      ['wsi_3', '4', '/shop/inner/x'],
    ],
  })
})

it('does so where a call has no directory to work in by default, and tells nothing with no workspace attached', () => {
  const lost = { path: null, why: 'the main one is away', roots, generation: '1', files: {} }
  expect(seenBy(lost, '/docs')).toEqual({ enabled: true, visits: [['wsi_2', '1', '/docs']] })
  const feed = { path: '/feed', roots: [{ path: '/feed', workspace: null }] }
  expect(seenBy(feed, '/feed/a')).toEqual({ enabled: false, visits: undefined })
  expect(seenBy(undefined, '/docs')).toEqual({ enabled: false, visits: undefined })
  expect(seenBy({ path: '/shop', roots })).toEqual({ enabled: true, visits: undefined })
})
