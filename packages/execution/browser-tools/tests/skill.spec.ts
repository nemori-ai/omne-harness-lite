import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { OFFICIAL_SKILLS } from '@omne-harness/browser-tools'

it('brings the browser-use Skill with the bytes it had before the move', () => {
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual(['browser-use'])
  const text = readFileSync(join(OFFICIAL_SKILLS[0]!.directory, 'SKILL.md'))
  expect(createHash('sha256').update(text).digest('hex')).toBe(
    'cb29bc2978ab9ef403f7709c9934086275401adee25ab8302fc9eccdced4565b',
  )
})
