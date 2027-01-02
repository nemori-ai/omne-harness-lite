import { writeJsonText } from '@omne-harness/json-text'
import {
  DEFAULT_RELEASE_DETAIL_POLICY,
  judgeReleaseDescription,
  judgeReleaseTarget,
} from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'
import { messageWords } from '../src/release.ts'
import { author, exchangeOf, PREVIEW, SESSION, world } from './world.ts'

const LI = { to: { person: 'U1' }, text: '数什么时候能给？' }
const detail = author().definition.commands.find(({ name }) => name === 'send')?.release?.detail

it('the card says to whom, what it answers and every word that will go, those the program adds too', async () => {
  const { card, script, asked } = world()
  const preview = { ...PREVIEW, to: '#华东', outside: true, answers: '明天行吗' }
  script['preview'] = { kind: 'done', value: preview }
  const { described } = await card('follow', { exchange: 'e', text: '行' })
  expect(described).toMatchObject({
    rows: [
      { label: '发给', value: '#华东（里面有公司外的人）' },
      { label: '在回', value: '明天行吗' },
      { label: '要说的', value: PREVIEW.text },
      { label: '发出去之后', value: '收不回来' },
    ],
  })
  expect(asked).toEqual([['preview', 't', { text: '行', exchange: 'e' }]])
})

it('the card of an answer is of the exchange this conversation answers; where that cannot be told there is none', async () => {
  const { card, asked, caller } = world()
  const { described, target } = await card('propose', { text: '录了 46 份' })
  expect(described).toMatchObject({ title: '替你回同事一句', rows: [{ value: '小李' }, {}, {}] })
  expect(target).toBeUndefined()
  expect(asked).toEqual([['preview', 't', { text: '录了 46 份', answers: SESSION }]])
  caller.isUp = false
  expect((await card('propose', { text: 'x' })).described).toBeInstanceOf(Error)
})

it('the longest message is on the card whole, though a row shows its beginning', async () => {
  const { card, script } = world()
  const text = '长'.repeat(4_000)
  script['preview'] = { kind: 'done', value: { ...PREVIEW, text, answers: '问'.repeat(900) } }
  const { described } = await card('send', LI)
  const judged = judgeReleaseDescription(described, detail, DEFAULT_RELEASE_DETAIL_POLICY)
  if ('failure' in judged) throw new Error(judged.failure)
  expect(judged.ok.typed?.value).toContain(text)
  expect(judged.ok.rows.find(({ label }) => label === '要说的')?.value).toContain('共 4000 字')
})

it('always allowing is said of the id of one person or one group', async () => {
  const { card } = world()
  const { target } = await card('send', LI)
  expect(target).toEqual({
    kind: 'target',
    key: 'slack/person/U1',
    rows: [{ label: '发给', value: '小李' }],
  })
  expect(judgeReleaseTarget(target, DEFAULT_RELEASE_DETAIL_POLICY)).toHaveProperty('ok')
  const group = await card('send', { ...LI, to: { group: 'C1' } })
  expect(group.target).toMatchObject({ key: 'slack/group/C1' })
})

it('always letting it answer by itself is said of the same person or group, not of one thread in it', async () => {
  const { card, script } = world()
  const place = { id: 'C1', name: 'huadong', kind: 'group' } as const
  const exchange = exchangeOf({ place, with: null, topic: '17.1' })
  script['preview'] = { kind: 'done', value: { ...PREVIEW, exchange } }
  expect((await card('reply', { text: '行' })).target).toMatchObject({ key: 'slack/group/C1' })
  script['preview'] = { kind: 'done', value: { ...PREVIEW, exchange: exchangeOf() } }
  expect((await card('reply', { text: '行' })).target).toMatchObject({ key: 'slack/person/U1' })
  script['preview'] = { kind: 'done', value: PREVIEW }
  expect((await card('reply', { text: '行' })).target).toMatchObject({ kind: 'unavailable' })
})

it('there is no card, and no target, where it cannot be told what would go to whom', async () => {
  const { card, script } = world()
  script['preview'] = { kind: 'unavailable' }
  const away = await card('send', LI)
  expect(away.described).toBeInstanceOf(Error)
  expect(away.target).toMatchObject({ kind: 'unavailable' })
  expect((await card('send', LI, false)).described).toBeInstanceOf(Error)
})

it('the card of what was made says for whom, what was wanted, every word, and what the person hands over themselves', async () => {
  const { card, script, asked, caller } = world()
  script['previewGive'] = {
    kind: 'done',
    value: { to: '#华东', outside: true, wanted: '退货表', lands: false },
  }
  const text = '长'.repeat(900)
  const { described, target } = await card('give', { text, files: ['退货.xlsx'] })
  expect(target).toBeUndefined()
  const judged = judgeReleaseDescription(described, detail, DEFAULT_RELEASE_DETAIL_POLICY)
  if ('failure' in judged) throw new Error(judged.failure)
  expect(judged.ok.rows.map(({ label }) => label)).toEqual([
    '交给',
    '他要的',
    '交出去的',
    '附件，要你自己给他',
    '放行之后',
  ])
  expect(JSON.stringify(judged.ok.rows)).toContain('#华东（里面有公司外的人）')
  expect(judged.ok.typed?.value).toContain(text)
  expect(asked).toEqual([['previewGive', 't', SESSION]])

  // Where nothing can be opened, one with something beside it cannot be read whole.
  expect(messageWords(judged.ok.typed?.value)).toBeNull()
  const bare = await card('give', { text: '苏州 1320 件' })
  const typed = (bare.described as { typed: Parameters<typeof writeJsonText>[0] }).typed
  expect(messageWords(writeJsonText(typed))).toContain('交出去的：苏州 1320 件')

  const apart = { to: '#华东', outside: false, wanted: '退货表', lands: true }
  script['previewGive'] = { kind: 'done', value: apart }
  const landing = await card('give', { text: '苏州 1320 件' })
  const lands = (landing.described as { typed: Parameters<typeof writeJsonText>[0] }).typed
  expect(messageWords(writeJsonText(lands))).toContain('它改的文件：跟着合进给他们看的工作区')

  script['previewGive'] = { kind: 'unavailable' }
  expect((await card('give', { text })).described).toBeInstanceOf(Error)
  caller.isUp = false
  expect((await card('give', { text })).described).toBeInstanceOf(Error)
})
