import { faultProblem } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { safeWords, withWords, wordsOfBody } from '../src/upstream-words.ts'

const MANY_IMAGES =
  'messages.12.content.3.image.source.base64.data: At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels'

describe('the words of an error body', () => {
  it('are the supplier message a gateway keeps raw, before its own summary', () => {
    const raw = JSON.stringify({
      type: 'error',
      error: { type: 'invalid_request_error', message: MANY_IMAGES },
    })
    const body = JSON.stringify({
      error: {
        code: 400,
        message: 'Provider returned error',
        metadata: { raw, provider_name: 'Anthropic' },
      },
    })
    expect(wordsOfBody(body)).toBe(MANY_IMAGES)
  })

  it.each([
    [
      'the gateway message without a raw payload',
      { error: { code: 400, message: 'bad input' } },
      'bad input',
    ],
    [
      'a raw payload that is an object',
      { error: { message: 'summary', metadata: { raw: { message: 'inner' } } } },
      'inner',
    ],
    [
      'a raw payload that is plain text',
      { error: { message: 'summary', metadata: { raw: 'upstream said no' } } },
      'upstream said no',
    ],
    ['a top-level message', { message: 'top' }, 'top'],
    ['a detail that is a sentence', { detail: 'User is locked.' }, 'User is locked.'],
    [
      'a detail that lists faults, each with its place',
      { detail: [{ loc: ['body', 'image', 0], msg: 'too small' }, { msg: 'bad' }, { type: 'x' }] },
      'body.image.0: too small; bad',
    ],
    ['a detail with no words', { detail: [{ type: 'missing' }] }, null],
    ['an error that is text', { error: 'just text' }, 'just text'],
    ['nothing to say', { error: { code: 400 } }, null],
    ['an empty message', { error: { message: '  ' } }, null],
  ] as const)('read %s', (_name, body, words) => {
    expect(wordsOfBody(JSON.stringify(body))).toBe(words)
  })

  it('take the moderation details of a gateway never: only the message', () => {
    const body = JSON.stringify({
      error: {
        code: 403,
        message: 'Input flagged',
        metadata: { reasons: ['x'], flagged_input: 'the person wrote this', provider_name: 'p' },
      },
    })
    expect(wordsOfBody(body)).toBe('Input flagged')
  })

  it('are a body that is not JSON, unless it is markup', () => {
    expect(wordsOfBody('upstream overloaded')).toBe('upstream overloaded')
    expect(wordsOfBody('  <html><body>502 Bad Gateway</body></html>')).toBeNull()
    expect(wordsOfBody('')).toBeNull()
  })
})

describe('safe words', () => {
  it.each([
    ['an address', 'see https://example.com/a?b=c for more', 'see <url> for more'],
    ['a host by its number', 'no route to 10.0.0.12:8443', 'no route to <host>'],
    ['a bearer token', 'header was Bearer abc.def.ghi', 'header was <secret>'],
    ['a provider key', 'key sk-ant-api03-abcdefgh is invalid', 'key <secret> is invalid'],
    ['a provider key half masked', 'provided: sk-ab-cd*****-xyz.', 'provided: <secret>.'],
    ['a long token', `token ${'a1B2'.repeat(10)} rejected`, 'token <secret> rejected'],
    ['line breaks and tabs', 'first\nsecond\t\tthird\r\n', 'first second third'],
    ['a scheme separator without a scheme', 'odd ://thing', 'odd thing'],
  ])('take out %s', (_name, words, safe) => {
    expect(safeWords(words)).toBe(safe)
  })

  it('keep the words a person needs', () => {
    expect(safeWords(MANY_IMAGES)).toBe(MANY_IMAGES)
  })
})

describe('a diagnostic with words', () => {
  it('is the code alone when the upstream said nothing it can keep', () => {
    expect(withWords('http-400', null)).toBe('http-400')
    expect(withWords('http-400', ' \n ')).toBe('http-400')
  })

  it('is the code, then the words', () => {
    expect(withWords('http-400', 'bad input')).toBe('http-400: bad input')
  })

  const hostile = [
    MANY_IMAGES.repeat(3),
    `${'😀'.repeat(150)} end`,
    `a${'\u0000\u0007\u001f\u007f'.repeat(20)}b`,
    'https://a.example/x '.repeat(30),
    'x://y '.repeat(60),
    `sk-${'k'.repeat(300)}`,
    '\u2028line\u2029separators',
  ]

  it.each(hostile.map((words, index) => [index, words] as const))(
    'always fits the fault shape (input %i)',
    (_index, words) => {
      const diagnostic = withWords('in-band-error', words)
      expect(diagnostic.length).toBeLessThanOrEqual(200)
      expect(
        faultProblem({ cause: 'input-rejected', diagnostic, upstreamStatus: '400' }),
      ).toBeNull()
    },
  )

  it('clips long words with a mark and never splits a character', () => {
    const diagnostic = withWords('http-400', '😀'.repeat(150))
    expect(diagnostic.endsWith('…')).toBe(true)
    expect(diagnostic.length).toBeLessThanOrEqual(200)
    expect(diagnostic).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})
