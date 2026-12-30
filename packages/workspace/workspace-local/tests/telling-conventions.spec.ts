import { expect, it } from 'vitest'
import { conventionsAreTold, workspaceTellingConventionsSettings } from '../src/index.ts'

it('is an experiment that is off by default, and tells agents only where a tenant turned it on', () => {
  const [item] = workspaceTellingConventionsSettings.items
  expect(item).toMatchObject({
    valueSchema: { type: 'boolean' },
    default: { value: false },
    presentation: { experiment: { owner: '工作区领域', review: '0.2.0' } },
  })
  expect(conventionsAreTold({ [item!.id]: true })).toBe(true)
  for (const other of [{}, { [item!.id]: false }, { [item!.id]: 'true' }, { [item!.id]: null }])
    expect(conventionsAreTold(other)).toBe(false)
})
