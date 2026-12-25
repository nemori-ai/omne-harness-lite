// #2688: the operations of the released protocols that are a person's own decision. The code of a plugin is lent a client
// that does not send them, so an operation that decides for a person belongs here.
import { expect, it } from 'vitest'
import { domainProtocols } from '../src/shared/protocols.ts'

it('只有人能亲手做的操作是这几个：答卡、交表单、在面板上直接做成员的操作', () => {
  const decided = domainProtocols.flatMap(({ name, major, operations }) =>
    Object.entries(operations).flatMap(([operation, { byPerson }]) =>
      byPerson === true ? [`${name}/v${String(major)}/${operation}`] : [],
    ),
  )
  expect(decided.sort()).toEqual([
    'drbs/v2/do',
    'human-intervention/v3/submit-form',
    'human-intervention/v3/submit-reply',
  ])
})
