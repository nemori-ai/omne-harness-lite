import { expect, it } from 'vitest'
import { campaign, ME, SESSION } from './mail-world.ts'
import { ASKER, follow, valueOf } from './world.ts'

it('shows who follows the DRB and which member of it, each with its level, and no longer one that was ended', async () => {
  const w = await campaign()
  const shown = async () => valueOf(await w.services.manage.show(ASKER, w.id)).follows
  expect(await shown()).toEqual([])
  valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: 'li' }))
  valueOf(
    await w.services.use.subscribe(ASKER, { ...follow('session-1', w.id), level: 'strong' }),
  )
  valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
  expect(await shown()).toEqual([
    { recipient: ME, member: ['m3'], level: 'weak' },
    { recipient: SESSION, member: null, level: 'strong' },
    { recipient: SESSION, member: ['m1'], level: 'weak' },
  ])
  valueOf(await w.services.use.unsubscribe(ASKER, { recipient: ME, drb: w.id, member: 'li' }))
  expect(await shown()).toEqual([
    { recipient: SESSION, member: null, level: 'strong' },
    { recipient: SESSION, member: ['m1'], level: 'weak' },
  ])
})

it('lists only the follows of the DRB shown, not those of another DRB of the tenant', async () => {
  const w = await campaign()
  const other = await w.make('Other', [])
  valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: other, member: null }))
  expect(valueOf(await w.services.manage.show(ASKER, w.id)).follows).toEqual([])
  expect(valueOf(await w.services.manage.show(ASKER, other)).follows).toEqual([
    { recipient: ME, member: null, level: 'weak' },
  ])
})
