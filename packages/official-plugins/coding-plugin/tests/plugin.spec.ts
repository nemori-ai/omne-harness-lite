import { coding } from '@omne-harness/coding-plugin/cordis'
import { expect, it } from 'vitest'

it('is the Plugin of the agent coding, and brings nothing else', () => {
  const { manifest } = coding
  expect(manifest).toMatchObject({ schema: 1, name: 'coding' })
  expect(manifest.server?.members.map(({ point, key }) => [point, key])).toEqual([
    ['agent.definitions', 'coding'],
  ])
})
