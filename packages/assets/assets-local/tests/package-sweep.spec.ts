// @module-tag source-text
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const source = readFileSync(fileURLToPath(new URL('../src/packages.ts', import.meta.url)), 'utf8')
const between = (from: string, to: string): string => {
  const start = source.indexOf(from)
  const end = source.indexOf(to, start)
  expect([start > -1, end > start]).toEqual([true, true])
  return source.slice(start, end)
}

it('nothing under the root is removed but a staging and a directory that was set aside (the no-move control of PackageGc)', () => {
  const removed = [...source.matchAll(/\brm\(\s*(.+?),\s*\{ recursive/g)].map(match => match[1])
  expect(new Set(removed)).toEqual(new Set(['join(area, name)', 'entry', 'staging']))
  const renamed = [...source.matchAll(/\brename\(\s*(.+)\)\n/g)].map(match => match[1])
  expect(renamed).toEqual([
    'join(root, origin.place), join(entry, SET_ASIDE)',
    'join(entry, SET_ASIDE), final',
    "join(staging, 'files'), final",
  ])
})

it('a directory is set aside before it is judged, and the pins are read before the record (the record-before-pins control)', () => {
  const orphan = between('async function removeOrphan(', '\n  return async (scope')
  expect(orphan.indexOf('await setAside(')).toBeLessThan(orphan.indexOf('return judge('))
  const judge = between('async function judge(', 'async function removeOrphan(')
  const pins = judge.indexOf('await pinnedPlaces(')
  expect([pins > -1, pins < judge.indexOf('await recorded(origin.')]).toEqual([true, true])
})

it('a publish pins the directory before it looks whether it is there, and lets go of the pin after the record (the look-before-pin and unpin-before-commit controls)', () => {
  const swapIn = between('async function swapIn(', 'async function mend(')
  expect(swapIn.indexOf('await disk.pin(')).toBeLessThan(swapIn.indexOf('await isDirectory(final)'))
  const publish = between('  return async request => {', '\nasync function placeOf(')
  const record = publish.indexOf('await records.publishAndHold(')
  expect([record > -1, record < publish.indexOf('return concluded(')]).toEqual([true, true])
  expect(publish).not.toContain('discard(')
  expect(between('async function concluded(', '  return async request => {')).toContain(
    'await discard(prepared.staging)',
  )
  expect(between('async swap(staging, final, category)', '\n    },\n  }\n}')).not.toContain('rm(')
})
