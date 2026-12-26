import { describe, expect, it } from 'vitest'
import { csvRows } from '../src/model/csv.ts'
import { jsonLayout } from '../src/model/json-layout.ts'

describe('CSV 的行', () => {
  it('引号里的逗号、换行与成对的引号都留在一格里；两种换行都认，末尾的换行不多出一行', () => {
    expect(csvRows('a,b\r\n"x, y","他说 ""好"""\n"两\n行",\n')).toEqual([
      ['a', 'b'],
      ['x, y', '他说 "好"'],
      ['两\n行', ''],
    ])
    expect(csvRows('')).toEqual([])
    expect(csvRows('单格')).toEqual([['单格']])
  })
})

describe('CSV 的边角', () => {
  it('空行不算一行；单独的回车也分行；末行只有一对引号也是一行', () => {
    expect(csvRows('a\n\nb\n\n')).toEqual([['a'], ['b']])
    expect(csvRows('\n')).toEqual([])
    expect(csvRows('a\rb')).toEqual([['a'], ['b']])
    expect(csvRows('a\n""')).toEqual([['a'], ['']])
  })
})

describe('JSON 的排版', () => {
  it('只动空白：大整数、数字的写法、重复的键与串里的括号都照原样', () => {
    const text =
      '{"id":12345678901234567890,"price":1.0,"a":1,"a":2,"s":"{[,:]} \\" x","e":[],"o":{ }}'
    expect(jsonLayout(text)).toBe(
      [
        '{',
        '  "id": 12345678901234567890,',
        '  "price": 1.0,',
        '  "a": 1,',
        '  "a": 2,',
        '  "s": "{[,:]} \\" x",',
        '  "e": [],',
        '  "o": {}',
        '}',
      ].join('\n'),
    )
    expect(jsonLayout('{"a":')).toBeNull()
  })
})
