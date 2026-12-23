import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  defaultTitle,
  foldTitle,
  isTitle,
  type SessionFailure,
} from '@omne-harness/session-contract'
import { creation, evidence, operationId } from '@omne-harness/session-contract/testing'
import { scene } from './scene.ts'

const invalid = (field: string, reason: string): SessionFailure => ({
  kind: 'invalid',
  field,
  reason,
})
const NOT_A_TITLE = 'not a folded title within the limit'

describe('the rules of a title', () => {
  it('folds whitespace to single spaces and trims the ends; nothing left is no title', () => {
    expect(foldTitle('  发布前\n\n的 \t检查  ')).toBe('发布前 的 检查')
    expect(foldTitle(' \n\t ')).toBeNull()
  })

  it('gives a default of the first 32 characters as a person reads them', () => {
    expect(defaultTitle('字'.repeat(40))).toBe('字'.repeat(32))
    expect(defaultTitle('😀'.repeat(33))).toBe('😀'.repeat(32))
    expect(defaultTitle('  短 的  ')).toBe('短 的')
    expect(defaultTitle('   ')).toBeNull()
  })

  it('gives a default that can stand as a title, wherever the cut falls', () => {
    const words = fc.array(fc.constantFrom('a', '字', '😀', ' ', '\n'), { maxLength: 60 })
    fc.assert(
      fc.property(
        words.map(each => each.join('')),
        text => {
          const title = defaultTitle(text)
          expect(title === null ? foldTitle(text) : isTitle(title)).toBe(
            title === null ? null : true,
          )
        },
      ),
    )
    expect(defaultTitle('You do the work of this session while the person is on a call.')).toBe(
      'You do the work of this session',
    )
  })

  it('takes as a title only a folded, non-empty text of at most 80 characters', () => {
    expect(isTitle('字'.repeat(80))).toBe(true)
    expect(isTitle('😀'.repeat(80))).toBe(true)
    expect(isTitle('字'.repeat(81))).toBe(false)
    expect(isTitle('')).toBe(false)
    expect(isTitle(' 前面有空白')).toBe(false)
    expect(isTitle('中间  两格')).toBe(false)
  })
})

describe('a title in the session log', () => {
  const rename = (s: ReturnType<typeof scene>, name: string, value: string | null) =>
    s.commit({
      kind: 'change',
      input: {
        ...s.base,
        operation: operationId(name),
        declaration: { kind: 'title', value, authorization: evidence('login') },
      },
    })

  it('creates a session with the title its creation carries, and refuses one that is not a title', async () => {
    const carried = scene()
    const made = await carried.create({ ...creation(), title: '查清构建为什么慢' })
    expect(made.state.creation.title).toBe('查清构建为什么慢')
    for (const title of ['', ' 前面有空白', '字'.repeat(81)]) {
      const refused = scene()
      expect(
        await refused.commit({
          kind: 'create',
          input: {
            ...refused.base,
            operation: operationId('create'),
            creation: { ...creation(), title },
          },
        }),
      ).toEqual({ failure: invalid('creation.title', NOT_A_TITLE) })
    }
  })

  it('commits a name and its clearing, and refuses a value that is not a title', async () => {
    const s = scene()
    await s.create()
    expect(await rename(s, 'name', '发布前的检查')).toHaveProperty('ok')
    expect(await rename(s, 'clear', null)).toHaveProperty('ok')
    for (const [index, value] of ['', '两  格', ' 前面有空白', '字'.repeat(81)].entries())
      expect(await rename(s, `bad-${String(index)}`, value)).toEqual({
        failure: invalid('declaration.value', NOT_A_TITLE),
      })
  })
})
