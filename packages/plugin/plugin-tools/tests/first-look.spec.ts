import { expect, it } from 'vitest'
import { firstLook } from '../src/commands.ts'

const EXAMPLE = [
  'a member, to copy:',
  '  {"point":"x"}',
  '  x.js:',
  '  export function x() {',
  '  }',
]
const EXEMPLARS = 'exemplars using this point:'
const PORTS = 'ports lent now, a line for each method:'
const exemplarsOf = (count: number, says = 180) =>
  Array.from({ length: count }, (_, n) => `  exemplar-${n} — ${'s'.repeat(says)}`)
const portsOf = (count: number) =>
  Array.from({ length: count }, (_, n) => [
    `  port-${n}.read({ ${'t'.repeat(80)} })`,
    `  port-${n}.write({ ${'t'.repeat(80)} })`,
  ]).flat()
const MORE = /\d+ more lines\. Ask for one place on its own/u

it('a member to copy is whole however many exemplars use the point: they are left out first', () => {
  const page = (count: number) => ['x', 'server', EXEMPLARS, ...exemplarsOf(count), ...EXAMPLE]
  expect(firstLook(page(3))).toEqual(page(3))
  const shown = firstLook(page(40))
  expect(shown.slice(-EXAMPLE.length)).toEqual(EXAMPLE)
  expect(shown.slice(2, 5)).toEqual([EXEMPLARS, ...exemplarsOf(2)])
  expect(shown.join('\n')).toContain(
    `… ${page(40).length - shown.length + 1} more lines. Ask for one place on its own`,
  )
  expect(new TextEncoder().encode(shown.join('\n')).length).toBeLessThanOrEqual(4096)
})

it('with no member to copy, what the first ports are is what the page is for, and stays', () => {
  const shown = firstLook(['x', 'server', PORTS, ...portsOf(40), EXEMPLARS, ...exemplarsOf(3)])
  expect(shown.slice(3, 5)).toEqual(portsOf(1))
  expect(shown.join('\n')).toMatch(MORE)
})

it('what is placed now gives way to the ports: every method has its line while the page has room for them', () => {
  const placed = Array.from({ length: 13 }, (_, n) => `  port ${n}   ${'p'.repeat(60)}`)
  const page = ['x', 'server', PORTS, ...portsOf(15), 'now:', ...placed]
  const shown = firstLook(page)
  expect(shown).toEqual(expect.arrayContaining([PORTS, ...portsOf(15), 'now:']))
  expect(shown.at(-1)).toMatch(/^… \d+ more placed now/u)
  expect(new TextEncoder().encode(shown.join('\n')).length).toBeLessThanOrEqual(4096)
})

it('the lines after the exemplars are no exemplars: they stay where those give way', () => {
  const page = ['x', 'server', EXEMPLARS, ...exemplarsOf(40), PORTS, ...portsOf(2), ...EXAMPLE]
  expect(firstLook(page).slice(-10)).toEqual([PORTS, ...portsOf(2), ...EXAMPLE])
})

it('where no exemplar has room, their names are still told, and their heading is not left behind on its own', () => {
  const page = ['x', 'server', PORTS, ...portsOf(18), EXEMPLARS, ...exemplarsOf(3, 400)]
  const shown = firstLook(page)
  expect(shown).toEqual(expect.arrayContaining(portsOf(18)))
  expect(shown).not.toContain(EXEMPLARS)
  expect(shown).toContain(
    'exemplars using this point, show one by its name: exemplar-0, exemplar-1, exemplar-2',
  )
  expect(new TextEncoder().encode(shown.join('\n')).length).toBeLessThanOrEqual(4096)
})

it('where not even the names have room, nothing else is cut for them', () => {
  const page = ['x', 'server', PORTS, ...portsOf(19), EXEMPLARS, ...exemplarsOf(3)]
  const shown = firstLook(page)
  expect(shown).toEqual(expect.arrayContaining(portsOf(19)))
  expect(shown.some(line => line.startsWith('exemplars using'))).toBe(false)
})

it('exemplars do not stay without their heading, short as they are: they would read as ports', () => {
  const short = ['  notes — Stores.', '  card — Draws.']
  for (let filler = 0; filler < 400; filler += 1) {
    const page = ['x', 'server', PORTS, `  port-0.read({ ${'t'.repeat(3500 + filler)} })`]
    const shown = firstLook([...page, `${EXEMPLARS} ${'h'.repeat(90)}`, ...short])
    const headed = shown.some(line => line.startsWith(EXEMPLARS))
    expect(shown.some(line => short.includes(line))).toBe(headed)
  }
})

it('a line too long is passed over for the shorter ones after it, and the fields stop at the first with no room', () => {
  const fields = 'what a member is, to every field:'
  const [short, late] = ['  first: text', '  third: text']
  const page = ['x', 'server', 'l'.repeat(4200), 'may change: never', fields, short]
  const shown = firstLook([...page, `  second: ${'l'.repeat(4000)}`, late])
  expect(shown.filter(line => !MORE.test(line))).toEqual([
    'x',
    'server',
    'may change: never',
    fields,
    short,
  ])
  expect(shown[2]).toMatch(/^… 3 more lines/u)
})
