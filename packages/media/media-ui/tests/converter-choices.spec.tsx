// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { CONVERTER_KIND_FACT } from '@omne-harness/media-protocol'
import { choicesOf, namesIn, withName, type ConverterRow } from '../src/model/converter-choices.ts'
import { ConverterChoices } from '../src/view/converter-choices.tsx'

const row = (name: string, kind: string, more: Partial<ConverterRow> = {}): ConverterRow => ({
  name,
  enabled: true,
  origin: 'customized',
  summary: { facts: [{ name: CONVERTER_KIND_FACT, text: kind }] },
  ...more,
})
const ROWS = [
  row('voice', 'voice', { origin: 'official' }),
  row('application-pdf', 'application-pdf', { origin: 'official' }),
  row('my-ears', 'voice'),
  row('old-ears', 'voice', { enabled: false }),
  row('describer', 'image'),
]
const portOf = (assets: unknown) => ({
  open: () => {
    const snapshot = { kind: 'read', assets } as never
    return { subscribe: () => () => undefined, getSnapshot: () => snapshot, close: () => {} }
  },
})
const listed = (rows: readonly ConverterRow[], partial = false) =>
  portOf({ kind: 'read', entries: rows.map(each => ({ row: each })), partial })

beforeAll(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(cleanup)

it('one line for each kind something converts or something is named for, own ones by the kind they convert', () => {
  const choices = choicesOf(ROWS, new Map([['text-csv', 'gone']]), false)
  expect(
    choices.map(({ kind, official, own }) => [kind, official, own.map(each => each.name)]),
  ).toEqual([
    ['application-pdf', true, []],
    ['image', false, ['describer']],
    ['text-csv', false, []],
    ['voice', true, ['my-ears', 'old-ears']],
  ])
})

it('says what is named cannot serve when it is gone, disabled or of another kind, and not of a list that is not whole', () => {
  const broken = (name: string, partial = false) =>
    choicesOf(ROWS, new Map([['voice', name]]), partial).find(each => each.kind === 'voice')?.broken
  expect([broken('my-ears'), broken('voice')]).toEqual([false, false])
  expect([broken('gone'), broken('old-ears'), broken('describer')]).toEqual([true, true, true])
  expect([broken('gone', true), broken('old-ears', true)]).toEqual([false, true])
})

it('names one kind anew and keeps the others; none goes back to the official one', () => {
  const names = namesIn(withName(new Map([['image', 'describer']]), 'voice', 'my-ears'))
  expect([...names]).toEqual([
    ['image', 'describer'],
    ['voice', 'my-ears'],
  ])
  expect([...namesIn(withName(names, 'image', undefined))]).toEqual([['voice', 'my-ears']])
  expect([...namesIn(undefined)]).toEqual([])
})

it('draws what each kind goes through now, and warns of one that cannot serve', () => {
  const value = withName(new Map([['image', 'gone']]), 'voice', 'my-ears')
  render(
    <ConverterChoices
      port={listed(ROWS)}
      tenant="t"
      category="converter"
      subject={{ title: '每种媒体用哪一份', value, disabled: false, change: () => undefined }}
    />,
  )
  const lines = within(screen.getByRole('list', { name: '每种媒体用哪一份' })).getAllByRole(
    'listitem',
  )
  expect(lines.map(line => line.querySelector('.omne-media-converters-kind')?.textContent)).toEqual(
    ['PDF', '图片', '语音'],
  )
  expect(screen.getByRole('combobox', { name: 'PDF用哪一份转换件' }).textContent).toBe('官方的')
  expect(screen.getByRole('combobox', { name: '语音用哪一份转换件' }).textContent).toBe('my-ears')
  expect(lines[1]?.textContent).toContain('「gone」')
  expect(lines[2]?.textContent).not.toContain('现在转不了')
})

it('a list that cannot be read is said so, and nothing is changed', () => {
  render(
    <ConverterChoices
      port={portOf({ kind: 'unreadable' })}
      tenant="t"
      category="converter"
      subject={{ title: 't', value: undefined, disabled: false, change: () => expect.fail() }}
    />,
  )
  expect(screen.getByText('转换件列表暂时读不出，原来点的名还在。')).toBeTruthy()
})
