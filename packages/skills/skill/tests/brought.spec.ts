import { expect, it } from 'vitest'
import { capabilityId } from '@omne-harness/assets'
import { BROUGHT_TOLD, broughtSkillsTold } from '@omne-harness/skill'
import type { CatalogEntry } from '@omne-harness/skill-contract'

function entryOf(name: string, description?: string, standIn = false): CatalogEntry {
  const id = capabilityId('skill', name)
  if (!id.ok) throw new Error(name)
  const named = { capability: id.id, name: name as never }
  const told = description === undefined ? {} : { description }
  return standIn
    ? { kind: 'stand-in', ...named, ...told, reason: 'disabled' as never }
    : { kind: 'adopted', ...named, ...told, dependencies: [] }
}
const many = (count: number, words = 'How we do it.') =>
  Array.from({ length: count }, (_, at) => entryOf(`way-${String(at)}`, words))
const bytes = (told: unknown) => new TextEncoder().encode(JSON.stringify(told)).byteLength

it('names each Skill and what it is for, in the order given; one that cannot be used is not named', () => {
  const told = broughtSkillsTold([
    entryOf('weekly', 'How this team writes its weekly.'),
    entryOf('off', 'Was enabled once.', true),
    entryOf('bare'),
  ])
  expect(told?.skills).toEqual([
    { name: 'weekly', for: 'How this team writes its weekly.' },
    { name: 'bare' },
  ])
  expect(told?.says).toContain('read it with Skills')
  expect(told).not.toHaveProperty('more')
})

it('tells nothing when the workspaces bring none that can be used', () => {
  expect(broughtSkillsTold([])).toBeNull()
  expect(broughtSkillsTold([entryOf('off', 'x', true)])).toBeNull()
})

it('weighs no more than its bounds however many there are and however long they are, and counts every one left out', () => {
  const { skills, bytes: most, letters } = BROUGHT_TOLD
  const few = broughtSkillsTold(many(skills), 2_000)
  expect(few?.skills).toHaveLength(skills)
  expect(few?.more).toEqual({ skills: 2_000, find: 'search with Skills' })
  const more = broughtSkillsTold(many(skills + 10))
  expect([more?.skills.length, more?.more?.skills]).toEqual([skills, 10])
  const whole = 'x'.repeat(letters)
  expect(broughtSkillsTold([entryOf('just', whole)])?.skills[0]?.for).toBe(whole)
  const long = broughtSkillsTold(many(50, '做'.repeat(9_000)), 7)
  expect(bytes(long)).toBeLessThanOrEqual(most)
  expect(long?.skills[0]?.for).toHaveLength(letters)
  expect((long?.skills.length ?? 0) + (long?.more?.skills ?? 0)).toBe(57)
})
