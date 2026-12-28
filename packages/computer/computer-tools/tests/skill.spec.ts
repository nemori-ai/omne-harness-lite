import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { COMPUTER_GATES, computerCommands, OFFICIAL_SKILLS } from '@omne-harness/computer-tools'
import { STEP_SCHEMA } from '../src/steps.ts'

const [skill, ...others] = OFFICIAL_SKILLS
const text = readFileSync(join(skill!.directory, 'SKILL.md'), 'utf8')

it('brings one Skill, which a tenant may replace', () => {
  expect([skill!.name, skill!.irreplaceable, others]).toEqual(['computer-use', false, []])
  expect(text).toMatch(/^---\nname: computer-use\ndescription: .+\n---\n/u)
  expect(Buffer.byteLength(text)).toBeLessThan(8_000)
})

it('names no command, step or application that there is not, and no other tool', () => {
  const commands = computerCommands.map(({ name }) => name)
  const known = new Set([...commands, ...STEP_SCHEMA.properties.do.enum])
  expect(Object.keys(COMPUTER_GATES.of).sort()).toEqual([...commands].sort())
  for (const step of STEP_SCHEMA.properties.do.enum.filter(
    each => !['click', 'window', 'drag'].includes(each),
  ))
    expect(text, step).toContain(`\`${step}\``)
  const quoted = [...text.matchAll(/`([a-z]+)`/gu)].map(([, word]) => word!)
  const words = [
    'file',
    'scope',
    'region',
    'cursor',
    'role',
    'on',
    'via',
    'seconds',
    'show',
    'sent',
    'unknown',
    'refused',
  ]
  for (const word of quoted) expect([...known, ...words], word).toContain(word)
  expect(text).not.toMatch(
    /\b(?:Browser|Screen|Shell|Files|Web|Code|Numbers|Safari|Chrome|Excel|Finder)\b/u,
  )
})
