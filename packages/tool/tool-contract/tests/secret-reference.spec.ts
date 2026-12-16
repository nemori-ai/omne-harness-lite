import { describe, expect, it } from 'vitest'
import { readSecretReference, secretReference, startsAsSecretReference } from '../src/index.ts'

describe('secret reference', () => {
  it('names the keeper that resolves it and carries the body of that keeper back', () => {
    const token = secretReference({ keeper: 'form', body: 'eyJhIjoxfQ' })
    expect(token).toBe('secret-ref:form:eyJhIjoxfQ')
    expect(readSecretReference(token)).toEqual({ keeper: 'form', body: 'eyJhIjoxfQ' })
  })
  it.each([
    ['plain text', 'correct-horse-form-secret'],
    ['another prefix', 'content-ref:form:eyJhIjoxfQ'],
    ['no body', 'secret-ref:form:'],
    ['no keeper', 'secret-ref::eyJhIjoxfQ'],
    ['a keeper that is not a lower-case name', 'secret-ref:Form:eyJhIjoxfQ'],
    ['a body outside the base64url alphabet', 'secret-ref:form:a b'],
    ['a fourth part', 'secret-ref:form:abc:def'],
    ['a body past the bound', `secret-ref:form:${'a'.repeat(16385)}`],
  ])('does not read %s as a secret reference', (_name, text) => {
    expect(readSecretReference(text)).toBeUndefined()
  })
  it('tells text begun as a token from text that is not one, whether or not the rest reads', () => {
    expect(startsAsSecretReference(secretReference({ keeper: 'form', body: 'abc' }))).toBe(true)
    expect(startsAsSecretReference('secret-ref:form:')).toBe(true)
    expect(startsAsSecretReference('secret-ref')).toBe(false)
    expect(startsAsSecretReference('my secret-ref:form:abc')).toBe(false)
  })
  it.each([
    ['an empty body', { keeper: 'form', body: '' }],
    ['a keeper with a colon', { keeper: 'a:b', body: 'abc' }],
    ['a body with padding', { keeper: 'form', body: 'abc=' }],
  ])('does not build a token from %s', (_name, parts) => {
    expect(() => secretReference(parts)).toThrow(TypeError)
  })
})
