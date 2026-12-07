import { expect, it } from 'vitest'
import { ASKER, INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

const PIECES = ['a', 'b', 'c.md', '..', '.', '', '/', '\\', '~', 'C:', ' ']

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0
    return state / 2 ** 32
  }
}

/** Whether a path, read the way a person reads it, ends strictly below the member without leaving it on the way. */
function staysInside(path: string): boolean {
  let depth = 0
  for (const part of path.split(/[\\/]+/u)) {
    if (part === '..') depth -= 1
    else if (part !== '' && part !== '.') depth += 1
    if (depth < 0) return false
  }
  return depth > 0
}

it('binds a path only when it stays strictly inside the member, never to a path outside the root', async () => {
  const answer = await workspaceWorld().kind.operations(
    member({ instance: INSTANCE, directory: 'site' }),
    ROLE,
    ASKER,
  )
  if (answer.state !== 'supported') throw new Error(answer.reason)
  const read = answer.value.find(spec => spec.name === 'read')!
  const next = random(1816)
  const seen = new Set<string>()
  for (let round = 0; round < 4000; round += 1) {
    const length = 1 + Math.floor(next() * 6)
    const path = Array.from({ length }, () => PIECES[Math.floor(next() * PIECES.length)]).join(
      next() < 0.5 ? '/' : '',
    )
    seen.add(path)
    const bound = read.bind({ path }, undefined)
    const absolute = /^([/\\~]|[A-Za-z]:)/u.test(path)
    expect([path, bound.ok]).toEqual([path, !absolute && path !== '' && staysInside(path)])
    if (bound.ok) {
      const placed = (bound.arguments as { path: string }).path
      expect(placed.startsWith(`${ROOT}/site/`)).toBe(true)
      expect(placed.split('/').filter(part => part === '..' || part === '.')).toEqual([])
    }
  }
  console.info(`bind property: ${String(seen.size)} different paths`)
  expect(seen.size).toBeGreaterThan(1000)
})
