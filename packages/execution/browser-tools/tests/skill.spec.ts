import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { OFFICIAL_SKILLS } from '@omne-harness/browser-tools'

it('brings the browser-use Skill with the bytes it had before the move', () => {
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual(['browser-use'])
  const text = readFileSync(join(OFFICIAL_SKILLS[0]!.directory, 'SKILL.md'))
  expect(createHash('sha256').update(text).digest('hex')).toBe(
    'de29eba04ffe8635f7e62aba02f7d5384872d88e5079b74e8e1457db94450e4e',
  )
})
