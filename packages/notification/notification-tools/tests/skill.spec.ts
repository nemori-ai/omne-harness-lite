import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { OFFICIAL_SKILLS } from '@omne-harness/notification-tools'

it('brings two official Skills, connect-source and watch-and-report, each SKILL.md naming itself', () => {
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual(['connect-source', 'watch-and-report'])
  for (const skill of OFFICIAL_SKILLS) {
    const text = readFileSync(join(skill.directory, 'SKILL.md'), 'utf8')
    expect(text.split('\n').slice(0, 2)).toEqual(['---', `name: ${skill.name}`])
  }
})
