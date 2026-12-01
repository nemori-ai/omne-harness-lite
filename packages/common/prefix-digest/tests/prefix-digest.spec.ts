import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

const WORDS = ['a', 'é', '😀', '"q"', '', '\n', 'long '.repeat(40)]

type Counted = DigestPiece & { reads: number }

function piece(text: string): Counted {
  const made: Counted = {
    key: {},
    reads: 0,
    text: () => {
      made.reads += 1
      return text
    },
  }
  return made
}

const whole = (
  head: string,
  pieces: readonly DigestPiece[],
  tail: string,
  encoding: 'hex' | 'base64url' = 'hex',
) =>
  createHash('sha256')
    .update(head + pieces.map(each => each.text()).join('') + tail)
    .digest(encoding)

describe('the digest of a text', () => {
  it('is the digest of the whole text, from whatever earlier state it is given', () => {
    const next = random(5)
    const heads = ['{"a":[', 'other head', '']
    const logs = heads.map(() => [] as Counted[])
    let earlier: DigestState | null = null
    for (let round = 0; round < 400; round += 1) {
      const which = Math.floor(next() * heads.length)
      const log = logs[which] ?? []
      const roll = next()
      if (roll < 0.6) log.push(piece(WORDS[Math.floor(next() * WORDS.length)] ?? ''))
      else if (roll < 0.7 && log.length > 0) log.splice(Math.floor(next() * log.length), 1)
      else if (roll < 0.8 && log.length > 0) log[Math.floor(next() * log.length)] = piece('changed')
      const head = heads[which] ?? ''
      const tail = `],"n":${round}}`
      const done = digestText({ head, pieces: log, tail }, 'hex', earlier)
      expect(done.digest).toBe(whole(head, log, tail))
      earlier = done.state
    }
  })

  it('reads only the pieces a longer text adds to the one the state is of', () => {
    const log = Array.from({ length: 50 }, (_, at) => piece(`m${at},`))
    const shorter = digestText({ head: '[', pieces: log.slice(0, 40), tail: ']' }, 'base64url')
    expect(shorter.digest).toBe(whole('[', log.slice(0, 40), ']', 'base64url'))
    for (const each of log) each.reads = 0
    const longer = digestText(
      { head: '[', pieces: log, tail: '], tail' },
      'base64url',
      shorter.state,
    )
    expect(longer.digest).toBe(whole('[', log, '], tail', 'base64url'))
    expect(log.slice(0, 40).every(each => each.reads === 1)).toBe(true)
    for (const each of log) each.reads = 0
    digestText({ head: '[', pieces: log, tail: ']' }, 'base64url', longer.state)
    expect(log.every(each => each.reads === 0)).toBe(true)
  })

  it('reads the whole text when the state is of another head or another piece at its place', () => {
    const log = [piece('one'), piece('two'), piece('three')]
    const { state } = digestText({ head: 'h', pieces: log, tail: '' }, 'hex')
    const changed = [log[0], piece('TWO'), log[2]] as Counted[]
    expect(digestText({ head: 'h', pieces: changed, tail: '' }, 'hex', state).digest).toBe(
      whole('h', changed, ''),
    )
    expect(digestText({ head: 'H', pieces: log, tail: '' }, 'hex', state).digest).toBe(
      whole('H', log, ''),
    )
    const fewer = log.slice(0, 2)
    expect(digestText({ head: 'h', pieces: fewer, tail: '!' }, 'hex', state).digest).toBe(
      whole('h', fewer, '!'),
    )
  })

  it('leaves the state it is given as it was, so it can be taken up again', () => {
    const log = [piece('a'), piece('b')]
    const { state } = digestText({ head: '', pieces: log.slice(0, 1), tail: '' }, 'hex')
    const first = digestText({ head: '', pieces: log, tail: 'x' }, 'hex', state).digest
    const second = digestText({ head: '', pieces: log, tail: 'x' }, 'hex', state).digest
    expect(second).toBe(first)
  })
})
