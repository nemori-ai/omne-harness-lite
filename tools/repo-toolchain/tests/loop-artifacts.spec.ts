import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { jsonPieces, writeArtifacts } from '../src/loop/artifacts.ts'
import { removeTemporaries, temporaryDirectory } from './fixtures/loop-canary/repository.ts'

afterEach(removeTemporaries)

describe('回路状态的产物', () => {
  it.each([
    [null],
    [[]],
    [{}],
    ['文字'],
    [{ a: undefined, b: [undefined, 1], c: { d: undefined } }],
    [{ rows: [{ id: 'a', sites: [{ at: [1, { deep: { deeper: [2] } }] }] }, 'x'], 'k"ey': '\n' }],
    [{ at: new Date(0), list: [new Date(0)] }],
  ])('分段写出的与整个拼出的是同一个值：%j', value => {
    const text = [...jsonPieces(value)].join('')
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(value)))
  })

  it('没有哪一段随明细的条数变长', () => {
    const rows = (count: number) => ({
      data: {
        rows: Array.from({ length: count }, (_, at) => ({ id: at % 10, text: 'x'.repeat(50) })),
      },
    })
    const longest = (count: number) =>
      Math.max(...[...jsonPieces(rows(count))].map(piece => piece.length))
    expect(longest(5_000)).toBe(longest(10))
  })

  it('比一次写入大得多的一份，写进文件的与原值相同', () => {
    const out = temporaryDirectory('loop-artifacts-')
    const rows = Array.from({ length: 60_000 }, (_, at) => ({ at, text: 'x'.repeat(50) }))
    expect(writeArtifacts(out, [{ name: 'large.json', json: { rows } }])).toEqual([])
    const text = readFileSync(join(out, 'large.json'), 'utf8')
    expect(text.length).toBeGreaterThan(3 * 2 ** 20)
    expect(JSON.parse(text)).toEqual({ rows })
  })

  it('一份写不出时点名它与原因，其余照写，旧的那份与临时名都不留', () => {
    const out = temporaryDirectory('loop-artifacts-')
    writeFileSync(join(out, 'large.json'), '"earlier run"')
    writeFileSync(join(out, 'gone.json'), '"earlier run"')
    const broken = {
      toJSON() {
        throw new RangeError('Invalid string length')
      },
    }
    expect(
      writeArtifacts(out, [
        { name: 'large.json', json: { rows: [broken] } },
        { name: 'gone.json', json: undefined },
        { name: 'status.json', json: { ok: [1] } },
        { name: 'status.md', lines: ['一', '二'] },
      ]),
    ).toEqual(['没写出 large.json：Invalid string length'])
    expect(readdirSync(out).sort()).toEqual(['status.json', 'status.md'])
    expect(JSON.parse(readFileSync(join(out, 'status.json'), 'utf8'))).toEqual({ ok: [1] })
    expect(readFileSync(join(out, 'status.md'), 'utf8')).toBe('一\n二\n')
  })

  it('目录建不出来时每一份都点名', () => {
    const out = temporaryDirectory('loop-artifacts-')
    writeFileSync(join(out, 'file'), '')
    const failed = writeArtifacts(join(out, 'file', 'status'), [
      { name: 'status.json', json: {} },
      { name: 'status.md', lines: [] },
    ])
    expect(failed.map(line => line.split('：')[0])).toEqual([
      '没写出 status.json',
      '没写出 status.md',
    ])
  })
})
