import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { OFFICIAL_SKILLS } from '@omne-harness/browser-tools'

it('brings the browser-use Skill with the bytes it had before the move', () => {
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual(['browser-use'])
  const text = readFileSync(join(OFFICIAL_SKILLS[0]!.directory, 'SKILL.md'))
  expect(createHash('sha256').update(text).digest('hex')).toBe(
    '4ad712d06ac2d585eb45dff1f68dbb932565ba2630e65f76e3747d76b7eec1b9',
  )
})
