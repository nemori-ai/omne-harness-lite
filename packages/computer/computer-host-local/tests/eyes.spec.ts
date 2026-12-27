import type { DesktopEyes } from '@omne-harness/computer'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HELPER_WAITS,
  helperEyes,
  HelperFailed,
  HelperLost,
  StartUnknown,
} from '../src/index.ts'
import { played, type Played } from './support.ts'

/** One question over the line: what went out, and what the port made of the answer. */
async function asked(play: Played, ask: (eyes: DesktopEyes) => Promise<unknown>) {
  const sent: unknown[] = []
  const { helper } = played(ask => {
    sent.push({ ...ask, ask: undefined })
    return play
  })
  const waits = Object.fromEntries(
    Object.keys(DEFAULT_HELPER_WAITS).map(name => [name, 200]),
  ) as unknown as typeof DEFAULT_HELPER_WAITS
  try {
    const answer = await ask(helperEyes(helper, waits)).catch((error: unknown) => error)
    return { sent, answer }
  } finally {
    await helper.close()
  }
}

describe('a question that has no answer in its time', () => {
  it.each([
    ['windows', 'no-answer', (eyes: DesktopEyes) => eyes.windows('r')],
    ['look', { kind: 'no-answer' }, (eyes: DesktopEyes) => eyes.look('w', null)],
    ['picture', 'no-answer', (eyes: DesktopEyes) => eyes.picture('w', null, 100)],
    ['site', null, (eyes: DesktopEyes) => eyes.site('w')],
  ] as const)('says of the application that it does not answer: %s', async (_name, told, ask) => {
    expect((await asked('silent', ask)).answer).toEqual(told)
  })

  it('is no word of the application when the helper itself is gone', async () => {
    const { answer } = await asked('gone', eyes => eyes.windows('r'))
    expect(answer).toBeInstanceOf(HelperLost)
  })
})

describe('each question of the port', () => {
  const list = [{ id: '1' }]
  it.each([
    ['readiness', {}, { kind: 'ready', missing: [] }, (eyes: DesktopEyes) => eyes.readiness()],
    [
      'guide',
      { permissions: ['accessibility'] },
      [],
      (eyes: DesktopEyes) => eyes.guide(['accessibility']),
    ],
    ['apps', {}, list, (eyes: DesktopEyes) => eyes.apps()],
    ['windows', { run: 'r' }, list, (eyes: DesktopEyes) => eyes.windows('r')],
    ['site', { window: 'w' }, 'https://a.example', (eyes: DesktopEyes) => eyes.site('w')],
    [
      'look',
      { window: 'w', under: 'e' },
      { kind: 'seen' },
      (eyes: DesktopEyes) => eyes.look('w', 'e'),
    ],
    [
      'start',
      { app: 'a', batch: 'o1', waitMs: 5 },
      { run: 'r', cameForward: true },
      (eyes: DesktopEyes) => eyes.start('a', 'o1', 5),
    ],
    ['file', { path: '/a/b' }, 'gone', (eyes: DesktopEyes) => eyes.file('/a/b')],
  ] as const)(
    '%s goes out as it is and its answer comes back as it is',
    async (name, input, answer, ask) => {
      expect(await asked({ answer }, ask)).toEqual({ sent: [{ do: name, ...input }], answer })
    },
  )

  it('hands a file over as it was looked at, by the same question that starts an application', async () => {
    const told = await asked({ answer: 'changed' }, eyes =>
      eyes.openFile('a', { path: '/a/b', id: '1' }, 'o1', 5),
    )
    expect(told).toEqual({
      sent: [{ do: 'start', app: 'a', batch: 'o1', file: { path: '/a/b', id: '1' }, waitMs: 5 }],
      answer: 'changed',
    })
  })

  it('look tells a window that went or is kept back by its kind', async () => {
    for (const kind of ['gone', 'withheld']) {
      const { answer } = await asked({ answer: kind }, eyes => eyes.look('w', null))
      expect(answer).toEqual({ kind })
    }
  })

  it('picture joins the bytes to what is told of them, and has none for a window it cannot give', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const part = { x: 0, y: 0, width: 30, height: 10 }
    const picture = (eyes: DesktopEyes) => eyes.picture('w', null, 100)
    expect(
      await asked({ answer: { width: 3, height: 1, part, window: [30, 10] }, bytes }, picture),
    ).toEqual({
      sent: [{ do: 'picture', window: 'w', under: null, longSide: 100 }],
      answer: {
        part,
        window: [30, 10],
        image: { width: 3, height: 1, mediaType: 'image/png', bytes },
      },
    })
    expect((await asked({ answer: 'not-on-screen' }, picture)).answer).toBe('not-on-screen')
    const larger = (eyes: DesktopEyes) => eyes.picture('w', part, 100)
    expect((await asked({ answer: 'gone' }, larger)).sent).toEqual([
      { do: 'picture', window: 'w', under: null, part, longSide: 100 },
    ])
  })

  it('glance is how light it is, and nothing for a window that cannot be seen', async () => {
    const glance = (eyes: DesktopEyes) => eyes.glance('w')
    expect(await asked({ answer: [1, 2] }, glance)).toEqual({
      sent: [{ do: 'glance', window: 'w' }],
      answer: [1, 2],
    })
    expect((await asked({ answer: 'not-on-screen' }, glance)).answer).toEqual([])
  })
})

describe('a helper that could not do it', () => {
  it('is not taken for one that went, whatever was asked', async () => {
    for (const ask of [
      (eyes: DesktopEyes) => eyes.readiness(),
      (eyes: DesktopEyes) => eyes.start('a', 'o1', 5),
      (eyes: DesktopEyes) => eyes.apps(),
    ])
      expect((await asked({ failed: 'failed' }, ask)).answer).toBeInstanceOf(HelperFailed)
  })

  it('that went is away, was maybe starting something, or is lost', async () => {
    const lost = async (ask: (eyes: DesktopEyes) => Promise<unknown>) =>
      (await asked('gone', ask)).answer
    expect(await lost(eyes => eyes.readiness())).toEqual({ kind: 'away', because: 'helper' })
    expect(await lost(eyes => eyes.start('a', 'o1', 5))).toBeInstanceOf(StartUnknown)
    expect(await lost(eyes => eyes.apps())).toBeInstanceOf(HelperLost)
  })
})
