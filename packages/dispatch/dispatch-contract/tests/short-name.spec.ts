import { expect, it } from 'vitest'
import { shortNameSchema } from '../src/values.ts'

const isName = (name: string) => shortNameSchema.safeParse(name).success

it('a short name is as wide as twelve Chinese characters, and a letter is half as wide', () => {
  for (const name of [
    '运费',
    '十二个字正好写得下来的名',
    'shipping-track',
    'twenty-four letters wide',
  ])
    expect([name, isName(name)]).toEqual([name, true])
  for (const name of [
    '十三个字就写不下去了的名字',
    'twenty-five letters wide.',
    '十个字再加一串字母的名字 abcde',
  ])
    expect([name, isName(name)]).toEqual([name, false])
})

it('a short name is one line, with no space around it', () => {
  for (const name of ['', ' 运费', '运费 ', '运\n费']) expect(isName(name)).toBe(false)
})
