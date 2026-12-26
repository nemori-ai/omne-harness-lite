// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Pointed } from '../src/cordis.ts'
import { POINTED_DRAG } from '../src/model/pointing-desk.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'
import { field, point, type, written } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(cleanup)

const settle = (ms = 20) =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
const thing = {
  source: 'workspace',
  identity: 'secrets',
  version: 'v2',
  shown: '@secrets.env',
  name: 'secrets.env',
  kind: '文件',
  icon: 'file',
  directory: '',
  workspace: 'shop',
  match: null,
  why: null,
  opens: false,
  ignored: false,
  link: false,
}
const CLAIMED: Pointed = {
  source: 'workspace',
  identity: 'secrets',
  version: null,
  shown: '@readme.md:3',
  lines: { from: 3, to: 3 },
  kind: '文件',
  icon: 'file',
  name: 'readme.md',
  within: null,
}
const chips = () =>
  [...document.querySelectorAll<HTMLElement>('.omne-pointed')].map(face => [
    face.textContent,
    face.dataset['refused'] === undefined ? '' : (face.getAttribute('aria-label') ?? ''),
  ])

async function opened() {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT, { passages: 'passages' })
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([assistantEntry('1', '1', '内容')], '1'),
  })
  await settle()
  return fake
}
const answer = async (fake: Awaited<ReturnType<typeof opened>>, body: unknown) => {
  ;(await fake.next('locate-mention')).answer(body)
  await settle()
}

describe('a thing pointed at that comes in by paste or drop', () => {
  it('shows what its source says it is, whatever it said of itself', async () => {
    const fake = await opened()
    type('看')
    point(CLAIMED)
    await answer(fake, { outcome: 'succeeded', body: { thing } })
    expect([written(), chips()]).toEqual(['看 @secrets.env:3 ', [['@secrets.env:3', '']]])
  })

  it.each([
    ['its source cannot be asked', { outcome: 'unavailable' }, '没核过它是不是写的这一样'],
    [
      'it is not there',
      { outcome: 'succeeded', body: { thing: null } },
      '不在了，或这个会话碰不到',
    ],
  ])('is marked when %s', async (_what, body, why) => {
    const fake = await opened()
    point(CLAIMED)
    await answer(fake, body)
    expect(chips()).toEqual([['@readme.md:3', `点名，readme.md 第 3 行，${why}`]])
  })

  it('is marked while the answer takes long, and no longer once it is there', async () => {
    const fake = await opened()
    const honest = { ...thing, shown: '@readme.md', name: 'readme.md' }
    const drop = JSON.stringify([CLAIMED])
    fireEvent.drop(field().closest('form')!, {
      dataTransfer: { types: [POINTED_DRAG], files: [], getData: () => drop },
    })
    expect(chips()).toEqual([['@readme.md:3', '']])
    await settle(400)
    expect(chips()[0]?.[1]).toContain('没核过')
    await answer(fake, { outcome: 'succeeded', body: { thing: honest } })
    expect(chips()).toEqual([['@readme.md:3', '']])
  })

  it('of the conversation is told by whose words they are, as far as they are read', async () => {
    await opened()
    const said = { ...CLAIMED, source: 'passages', shown: '@我说过的', name: '我说过的' }
    const { lines: _lines, ...whole } = said
    point({ ...whole, identity: '["msg_1","b"]' })
    await settle()
    expect(chips()).toEqual([['@agent 说过的', '']])
    type('')
    point({ ...whole, identity: '["msg_9","b"]' })
    await settle()
    expect(chips()[0]?.[1]).toContain('没核过')
  })
})
