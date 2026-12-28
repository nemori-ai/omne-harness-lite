import { expect, it } from 'vitest'
import { liveSources } from '../src/index.ts'

const rootEntry = await import('@omne-harness/live-adapters')

it('the root entry exports the handshake, the front of a call, what the two sides say to each other and the sources of it', () => {
  expect(Object.keys(rootEntry as Record<string, unknown>).sort()).toEqual([
    'CALL_NOTE',
    'CALL_PURPOSE',
    'FRONT_OVER_TEXT',
    'LEG_INPUT_TEXT',
    'LINE_AGAIN_MS',
    'LINE_KINDS',
    'LINE_START',
    'LIVE_CALL_BLOCK',
    'LIVE_ERRAND',
    'LIVE_HEARD',
    'LIVE_INTAKE',
    'LIVE_LEG',
    'LIVE_LINE',
    'LIVE_LOOP',
    'LIVE_NOTE',
    'LineFollower',
    'NO_LIVE_MODEL',
    'callOf',
    'createFrontOver',
    'createFrontPort',
    'createIntakeSessionPort',
    'createLegHandshake',
    'createLiveLine',
    'errandText',
    'frontOf',
    'legHandshake',
    'legOfHandshake',
    'lineAfter',
    'liveCallBlock',
    'liveSources',
    'stoppedText',
  ])
})

it('every source of Live is sent by its component alone; what is said rides unless it is to wake, and only what may name originals is screened', () => {
  const sources = liveSources('live')
  expect(sources.map(({ name, wake, rides }) => [name, wake, rides ?? false])).toEqual([
    ['live.leg', 'always', false],
    ['live.heard', 'as-requested', true],
    ['live.errand', 'always', false],
    ['live.line', 'always', false],
    ['live.intake', 'always', false],
    ['live.note', 'never', false],
  ])
  expect(sources.map(({ name, accepts }) => [name, accepts])).toEqual(
    sources.map(({ name }) => [
      name,
      {
        subject: 'system',
        component: 'live',
        screened: ['live.errand', 'live.intake'].includes(name),
      },
    ]),
  )
})
