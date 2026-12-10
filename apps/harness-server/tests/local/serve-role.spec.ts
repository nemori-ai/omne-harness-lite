import { describe, expect, test } from 'vitest'
import { UsageError, serveRoleOf } from '../../src/local/serve-command.ts'

function usageError(run: () => unknown): UsageError {
  try {
    run()
  } catch (error) {
    if (error instanceof UsageError) return error
    throw error
  }
  throw new Error('expected UsageError')
}

describe('the role a serve process takes', () => {
  test('no role leaves the profile to decide', () => {
    expect(serveRoleOf(undefined, undefined)).toEqual({})
  })

  test('a worker names its slot, counted from one on the command line', () => {
    expect(serveRoleOf('worker', '1')).toEqual({ role: 'worker', slot: 0 })
    expect(serveRoleOf('worker', '4')).toEqual({ role: 'worker', slot: 3 })
  })

  test('a worker without a slot is refused', () => {
    expect(usageError(() => serveRoleOf('worker', undefined)).message).toBe(
      '--role worker needs --slot',
    )
  })

  test('a slot without a worker is refused', () => {
    expect(usageError(() => serveRoleOf(undefined, '1')).message).toBe('--slot needs --role worker')
  })

  test('daemon and storage take no slot', () => {
    expect(serveRoleOf('daemon', undefined)).toEqual({ role: 'daemon' })
    expect(serveRoleOf('storage', undefined)).toEqual({ role: 'storage' })
    expect(usageError(() => serveRoleOf('daemon', '1')).message).toBe(
      '--role daemon takes no --slot',
    )
  })

  test('a role it does not know is refused', () => {
    expect(usageError(() => serveRoleOf('foreman', undefined)).message).toBe(
      '--role must be one of daemon, storage, worker',
    )
  })

  test('a slot that is not a positive integer is refused', () => {
    expect(() => serveRoleOf('worker', '0')).toThrow(UsageError)
    expect(() => serveRoleOf('worker', 'x')).toThrow(UsageError)
  })
})
