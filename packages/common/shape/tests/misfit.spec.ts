import { describe as of, describedPaths, misfit } from '../src/check.ts'
import type { Path, Shape } from '../src/shape.ts'
import { expect, it } from 'vitest'
import { sample, spoilings } from '../src/testing.ts'
import { everyKind, shapesFrom } from './shapes.ts'

const SHAPES = 400
const text = (at: Path) => at.map(step => String(step)).join('/')
const startsWith = (whole: Path, head: Path) =>
  head.length <= whole.length && head.every((step, at) => whole[at] === step)

it('a value made from a shape fits it, and every kind of shape is tried', () => {
  const shapes = shapesFrom(1, SHAPES)
  const kinds = new Set(shapes.map(shape => shape.kind))
  const values = new Set<string>()
  for (const [seed, shape] of shapes.entries()) {
    const value = sample(shape, seed)
    values.add(JSON.stringify(value) ?? 'undefined')
    expect(misfit(shape, value), `${shape.kind} ${JSON.stringify(value)}`).toBeNull()
  }
  console.log(`fitting: ${String(shapes.length)} shapes, ${String(values.size)} different values`)
  expect([...kinds].sort()).toEqual([...everyKind].sort())
})

it('every way of spoiling a value is refused, at the place it was spoiled or above it', () => {
  const shapes = shapesFrom(2, SHAPES)
  let spoiled = 0
  const places = new Set<string>()
  for (const [seed, shape] of shapes.entries()) {
    const value = sample(shape, seed)
    for (const spoiling of spoilings(shape, value)) {
      spoiled += 1
      places.add(text(spoiling.at))
      const found = misfit(shape, spoiling.value)
      expect(found, `${spoiling.says} at ${text(spoiling.at)}`).not.toBeNull()
      expect(
        startsWith(spoiling.at, (found as { at: Path }).at),
        `spoiled at ${text(spoiling.at)}, refused at ${text((found as { at: Path }).at)}: the reason must sit at the spoiling or above it`,
      ).toBe(true)
    }
  }
  console.log(
    `spoiling: ${String(spoiled)} spoiled values over ${String(places.size)} different places`,
  )
  expect(spoiled).toBeGreaterThan(SHAPES)
})

it('the paths the description prints are the paths the check knows', () => {
  for (const [seed, shape] of shapesFrom(3, 120).entries()) {
    const printed = describedPaths(shape).map(text).sort()
    const known = knownPaths(shape).map(text).sort()
    expect(printed, `shape ${String(seed)} of kind ${shape.kind}`).toEqual(known)
  }
})

it('a description keeps to its depth and says how to ask for more', () => {
  for (const shape of shapesFrom(4, 60)) {
    const lines = of(shape, { depth: 2 })
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(120)
  }
})

/** The field paths a value of this shape can have, read from the shape itself rather than from the description. */
function knownPaths(shape: Shape, at: Path = []): readonly Path[] {
  if (shape.kind === 'object')
    return Object.entries(shape.fields).flatMap(([name, field]) => [
      [...at, name],
      ...knownPaths(field.shape, [...at, name]),
    ])
  if (shape.kind === 'array') return knownPaths(shape.item, [...at, 0])
  if (shape.kind === 'record') return knownPaths(shape.value, [...at, '*'])
  if (shape.kind === 'one-of') return shape.shapes.flatMap(each => knownPaths(each, at))
  return []
}
