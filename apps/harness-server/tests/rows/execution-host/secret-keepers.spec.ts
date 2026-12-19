import { describe, expect, it } from 'vitest'
import { resolverOf, type SecretKeeper } from '../../../src/rows/execution-host/browser.ts'

const SITE = 'https://shop.example.com'

describe('the keeper a secret reference names', () => {
  it('is asked for the value, with the scope, its own body and the destination', async () => {
    const asked: unknown[] = []
    const keeper: SecretKeeper = async input => {
      asked.push(input)
      return { kind: 'secret', text: 'v', remembered: true }
    }
    const resolve = resolverOf(new Map([['browser', keeper]]))
    expect(
      await resolve({
        scope: 'scope-1',
        reference: 'secret-ref:browser:Ym9keQ',
        destination: SITE,
      }),
    ).toEqual({ kind: 'secret', text: 'v', remembered: true })
    expect(asked).toEqual([{ scope: 'scope-1', body: 'Ym9keQ', destination: SITE }])
  })

  it('gives no value for a name no keeper answers to, or text that is no reference', async () => {
    const asked: unknown[] = []
    const resolve = resolverOf(
      new Map<string, SecretKeeper>([
        ['browser', async input => (asked.push(input), { kind: 'refused', reason: 'no-secret' })],
      ]),
    )
    const none = { kind: 'refused', reason: 'no-secret' }
    for (const reference of [
      'secret-ref:other:Ym9keQ',
      'secret-ref:constructor:Ym9keQ',
      'secret-ref:browser:',
      'hunter2',
    ])
      expect(await resolve({ scope: 'scope-1', reference, destination: SITE })).toEqual(none)
    expect(asked).toEqual([])
  })
})
