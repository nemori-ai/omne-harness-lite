import { describe, expect, it } from 'vitest'
import { batchWaitOf } from '../src/course.ts'
import { courseNote, courseText, settleCourse } from '../src/index.ts'

const chat = { command: 'chat', params: { model: 'openai/gpt-6.2-sol', prompt: 'hi' } } as const

describe('what a call says of the way its question goes out', () => {
  it.each([
    [
      { kind: 'normal', why: 'plain' },
      'Models chat asks openai/gpt-6.2-sol with a normal request.',
    ],
    [
      { kind: 'normal', why: 'model' },
      'Models chat asks openai/gpt-6.2-sol with a normal request: the tenant prefers the batch interface, but this model is not offered through it.',
    ],
    [
      { kind: 'normal', why: 'media' },
      'Models chat asks openai/gpt-6.2-sol with a normal request: the tenant prefers the batch interface, but it does not take the media of this question.',
    ],
    [
      { kind: 'batch', waitMs: 600_000 },
      "Models chat asks openai/gpt-6.2-sol through the provider's batch interface first, as the tenant set for Models: it costs less and often takes several minutes. If the batch fails or gives nothing within 10 minutes, the same question goes out by itself as a normal request.",
    ],
  ] as const)('for %j', (course, note) => {
    expect(courseNote(chat, course)).toBe(note)
  })

  it('names the command, and one minute as one', () => {
    const decide = { command: 'decide', params: { model: 'm', ask: {} } } as never
    expect(courseNote(decide, { kind: 'normal', why: 'plain' })).toBe(
      'Models decide asks m with a normal request.',
    )
    expect(courseNote(chat, { kind: 'batch', waitMs: 60_000 })).toContain('within 1 minute,')
  })
})

describe('how a question is settled to go out', () => {
  const media = [
    { storage: 'media', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'sha256:1' },
  ]
  const pictured = { command: 'chat', params: { ...chat.params, media } } as const
  const opened = { command: 'chat', params: { ...chat.params, opening: { media } } } as const
  const decide = { command: 'decide', params: { model: 'm', ask: {} } } as never
  const on = new Map<string, unknown>([
    ['batchFirst', true],
    ['batchWaitMs', 300_000],
  ])
  const settle = async (
    question: typeof chat,
    settings: typeof on,
    offered: boolean | null = true,
  ) => {
    const asked: string[] = []
    const course = await settleCourse(question, settings, async model => {
      asked.push(model)
      return offered
    })
    return { course, asked }
  }

  it('goes through the batch interface only for a chat of words to a model offered through it, when the tenant wants it', async () => {
    const model = chat.params.model
    expect(await settle(chat, on)).toEqual({
      course: { kind: 'batch', waitMs: 300_000 },
      asked: [model],
    })
    const normal = (why: string) => ({ kind: 'normal', why })
    expect(await settle(chat, on, false)).toEqual({ course: normal('model'), asked: [model] })
    expect(await settle(pictured, on)).toEqual({ course: normal('media'), asked: [model] })
    expect(await settle(opened, on)).toEqual({ course: normal('media'), asked: [model] })
    expect(await settle(pictured, on, false)).toEqual({ course: normal('model'), asked: [model] })
    expect(await settle(chat, on, null)).toEqual({ course: normal('plain'), asked: [model] })
    const off = new Map([...on, ['batchFirst', false]])
    for (const [question, settings] of [
      [chat, off],
      [chat, new Map()],
      [decide, on],
    ] as const)
      expect(await settle(question, settings)).toEqual({ course: normal('plain'), asked: [] })
  })

  it('keeps with the call only what its executor needs, and reads it back', () => {
    expect(courseText({ kind: 'normal', why: 'media' })).toBeUndefined()
    expect(batchWaitOf(undefined)).toBeNull()
    expect(batchWaitOf(courseText({ kind: 'batch', waitMs: 300_000 }))).toBe('300000')
    expect(() => batchWaitOf('{}')).toThrow(TypeError)
  })
})
