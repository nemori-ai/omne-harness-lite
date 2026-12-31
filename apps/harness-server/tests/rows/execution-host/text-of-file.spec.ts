import type { InPlace, InPlaceAnswer } from '@omne-harness/media-contract'
import { expect, it } from 'vitest'
import { textOfFile } from '../../../src/rows/execution-host/text-of-file.ts'

const access = { tenant: 'tenant' as never, principal: 'someone' }
const signal = new AbortController().signal
const bytes = new Uint8Array([1])

function port(answer: InPlaceAnswer) {
  const asked: Parameters<InPlace['textOf']>[0][] = []
  const inPlace: InPlace = {
    async textOf(input) {
      asked.push(input)
      return answer
    },
  }
  return { asked, port: textOfFile({ inPlace }) }
}

it('takes Word, Excel and PowerPoint files by their names, with macros or without, and nothing else', () => {
  const { takes } = port({ kind: 'unknown-type' }).port
  for (const name of ['合同.docx', 'A.XLSX', 'a.b.pptx', 'a.docm', 'a.xlsm', 'a.pptm'])
    expect(takes(name), name).toBeGreaterThan(0)
  for (const name of ['a.pdf', 'a.png', 'a.txt', 'a.xls', 'docx', '.docx'])
    expect(takes(name), name).toBeUndefined()
})

it.each<[InPlaceAnswer, object]>([
  [
    { kind: 'text', text: '违约金' },
    { kind: 'text', text: '违约金' },
  ],
  [{ kind: 'inconvertible', reason: 'encrypted' }, { kind: 'unreadable' }],
  [{ kind: 'unknown-type' }, { kind: 'unknown' }],
  [{ kind: 'failed', reason: 'engine-unavailable' }, { kind: 'notNow' }],
])('says %j as %j', async (answer, said) => {
  const { asked, port: reading } = port(answer)
  expect(await reading.read({ access, name: '预算.xlsm', bytes, signal })).toEqual(said)
  const mediaType = 'application/vnd.ms-excel.sheet.macroenabled.12'
  expect(asked).toEqual([{ access, mediaType, bytes, signal }])
})

it('asks nobody about a name it does not take', async () => {
  const { asked, port: reading } = port({ kind: 'text', text: 'x' })
  expect(await reading.read({ access, name: 'a.pdf', bytes, signal })).toEqual({ kind: 'unknown' })
  expect(asked).toEqual([])
})
