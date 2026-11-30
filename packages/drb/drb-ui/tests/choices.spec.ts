import { expect, it } from 'vitest'
import { createDrbChoices } from '../src/model/choices.ts'
import { scriptedClient } from './fixtures/fake-client.ts'
import { NAPPING, RELEASED_VIEW, SPRING, TENANT, VIEW, refusal } from './fixtures/samples.ts'

it('lists the DRBs in use by title, a sleeping one as well, and asks only for those in use', async () => {
  const fake = scriptedClient({
    list: () => ({ outcome: 'succeeded', body: { drbs: [SPRING, NAPPING] } }),
  })
  expect(await createDrbChoices(fake.client).list(TENANT)).toEqual({
    kind: 'listed',
    choices: [
      { drb: SPRING.id, label: 'Spring', selectable: true, note: null },
      { drb: NAPPING.id, label: 'Nap', selectable: true, note: null },
    ],
  })
  expect(fake.sent).toEqual([
    { name: 'list', body: { tenant: expect.anything(), state: 'open', text: '', limit: 100 } },
  ])
})

it('a list it cannot read is said with why, never as no DRBs', async () => {
  const refused = scriptedClient({
    list: () => ({ outcome: 'invalid', body: refusal('x', '读不了', '稍后再试') }),
  })
  expect(await createDrbChoices(refused.client).list(TENANT)).toEqual({
    kind: 'unavailable',
    reason: '读不了。下一步：稍后再试',
  })
  const away = scriptedClient({ list: () => ({ outcome: 'unavailable' }) })
  expect(await createDrbChoices(away.client).list(TENANT)).toEqual({
    kind: 'unavailable',
    reason: '连不上服务端。',
  })
  expect(await createDrbChoices(away.client).list('not a tenant')).toEqual({
    kind: 'unavailable',
    reason: '读不懂当前的租户。',
  })
})

it('names one DRB by its title, in use or released; null where it cannot be read', async () => {
  const fake = scriptedClient({
    show: body => ({
      outcome: 'succeeded',
      body: body.drb === SPRING.id ? VIEW : RELEASED_VIEW,
    }),
  })
  const choices = createDrbChoices(fake.client)
  expect(await choices.title(TENANT, SPRING.id)).toBe('Spring')
  expect(await choices.title(TENANT, 'drb_00000003')).toBe('Old')
  const gone = scriptedClient({
    show: () => ({ outcome: 'not-found', body: refusal('gone', '不在', '无') }),
  })
  expect(await createDrbChoices(gone.client).title(TENANT, SPRING.id)).toBeNull()
})

it('tells those listening when the page says the DRBs may have changed, until they stop', () => {
  const choices = createDrbChoices(scriptedClient({}).client)
  let heard = 0
  const stop = choices.changed(() => {
    heard += 1
  })
  choices.touch()
  stop()
  choices.touch()
  expect(heard).toBe(1)
})
