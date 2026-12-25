import { expect, it } from 'vitest'
import { directoryVisitsOf } from '@omne-harness/tool-contract'
import { defaultResultPolicy } from '@omne-harness/tool-contract/provider'

const visit = { workspace: 'wsp_1', instance: 'wsi_1', generation: '2', directories: ['/a/src'] }
const other = { ...visit, instance: 'wsi_2', directories: ['/b'] }
const result = {
  content: [],
  data: { kind: 'none' },
  original: { kind: 'none' },
  attachments: [],
}
const judged = (more: object) => defaultResultPolicy.judgeResult({ ...result, ...more } as never)

it('takes a visit of each workspace a call entered, and refuses one that is no visit', () => {
  const visited = { ...result, directoryVisits: [visit, other] }
  expect(judged({ directoryVisits: [visit, other] })).toEqual({ ok: visited })
  expect(directoryVisitsOf(visited as never)).toEqual([visit, other])
  for (const wrong of [visit, [{ ...visit, generation: 'x' }], [visit, { ...other, more: 1 }]])
    expect(judged({ directoryVisits: wrong })).toHaveProperty('failure')
})

it('still reads the one visit of a result kept before a call could enter several', () => {
  expect(judged({ directoryVisit: visit })).toEqual({ ok: { ...result, directoryVisit: visit } })
  expect(directoryVisitsOf({ directoryVisit: visit })).toEqual([visit])
  expect(directoryVisitsOf({})).toEqual([])
})
