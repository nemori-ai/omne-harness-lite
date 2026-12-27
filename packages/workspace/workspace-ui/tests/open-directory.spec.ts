import { expect, it } from 'vitest'
import { createDirectoryOpener, type ConventionPlace } from '../src/model/open-directory.ts'
import type { ConventionHere } from '../src/model/directory-conventions.ts'
import type { SurfaceSight } from '../src/model/surface-sight.ts'
import type { ShownSurface } from '../src/ports.ts'
import { tenant } from './fixtures/fake-files.ts'

const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const FROM = { scope: 'x', session: 'ses_a' }
const here = (path: string): ConventionHere => ({
  path,
  convention: 'obsidian-vault',
  writtenIn: 'shared',
  standing: { kind: 'in-effect', isThere: true, title: 'Obsidian 库' },
})

function opening(end: 'opened' | 'left' = 'opened') {
  const shown: ShownSurface[] = []
  const drawn: ConventionPlace[] = []
  const sights: SurfaceSight[] = []
  const open = createDirectoryOpener({
    place: () => ({ here: () => surface => (shown.push(surface), end) }),
    draw: (place, sight) => (drawn.push(place), sights.push(sight), null),
  })
  return { shown, drawn, sights, open }
}

it('opens a tab that is of one directory of one instance, and says where that is', () => {
  const { shown, drawn, sights, open } = opening()
  const root = { at: AT, name: 'shop' }
  expect(open(root, here('docs'), false, FROM)).toBe(true)
  open(root, here('docs'), true, FROM)
  open(root, here('.'), true, FROM)
  open({ ...root, at: { ...AT, instance: 'wsi_2' } }, here('docs'), false, FROM)
  expect(shown.map(({ title, origin }) => [title, origin])).toEqual([
    ['Obsidian 库', 'docs'],
    ['Obsidian 库', 'shop · docs'],
    ['Obsidian 库', 'shop'],
    ['Obsidian 库', 'docs'],
  ])
  expect(shown[0]!.identity).toBe(shown[1]!.identity)
  expect(new Set(shown.map(({ identity }) => identity)).size).toBe(3)
  shown[0]!.draw()
  sights[0]!.inSight(true)
  sights[0]!.show({ path: 'a.md', version: 'sha256:1' })
  expect(shown[0]!.seen.read()?.mention).toMatchObject({ shown: 'a.md', within: 'shop' })
  expect(drawn).toEqual([
    {
      at: AT,
      directory: 'docs',
      workspace: 'shop',
      isNamed: false,
      from: FROM,
      first: here('docs'),
    },
  ])
})

it('says that it was not opened where there is no place for it, or the person has left', () => {
  expect(opening('left').open({ at: AT, name: 'shop' }, here('docs'), false, FROM)).toBe(false)
  for (const place of [() => undefined, () => ({ here: () => null })])
    expect(
      createDirectoryOpener({ place, draw: () => null })(
        { at: AT, name: 'shop' },
        here('docs'),
        false,
        FROM,
      ),
    ).toBe(false)
})
