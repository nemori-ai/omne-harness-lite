import { generalPurpose } from '@omne-harness/general-purpose-plugin/cordis'
import { expect, it } from 'vitest'

it('is the Plugin of the agent general-purpose, and brings nothing else', () => {
  const { manifest } = generalPurpose
  expect(manifest).toMatchObject({ schema: 1, name: 'general-purpose' })
  expect(manifest.server?.members.map(({ point, key }) => [point, key])).toEqual([
    ['agent.definitions', 'general-purpose'],
  ])
})
