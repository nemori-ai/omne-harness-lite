import { expect, it } from 'vitest'
import { envOfChild } from '../src/child-env.ts'

const GIVEN = { NODE_COMPILE_CACHE: '/y' }

it('has the storage process of macOS give freed blocks back, and nobody else', () => {
  expect(envOfChild('storage', GIVEN, 'darwin')).toEqual({ ...GIVEN, MallocLargeCache: '0' })
  expect(envOfChild('worker', GIVEN, 'darwin')).toEqual(GIVEN)
  expect(envOfChild('storage', GIVEN, 'linux')).toEqual(GIVEN)
})

it('leaves the allocator as it was told, and still names the compile cache', () => {
  const told = { ...GIVEN, MallocLargeCache: '1' }
  expect(envOfChild('storage', told, 'darwin')).toEqual(told)
  expect(envOfChild('storage', { OMNE_COMPILE_CACHE_DIR: '/x' }, 'darwin')).toMatchObject({
    NODE_COMPILE_CACHE: '/x',
  })
})
