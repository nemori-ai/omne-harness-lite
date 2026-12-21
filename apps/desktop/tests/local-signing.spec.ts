import { describe, expect, it } from 'vitest'
import {
  LOCAL_IDENTITY,
  localIdentity,
  signWithLocalIdentity,
  signsLocally,
} from '../scripts/local-signing.ts'

const LISTED = `Policy: Code Signing
  Matching identities
  1) 0A1B2C "${LOCAL_IDENTITY}" (CSSMERR_TP_NOT_TRUSTED)
     1 identities found
`

describe('the identity a local build of a Mac signs with', () => {
  it('is the one this Mac made, or the one the person names, only when the keychain holds it', () => {
    expect(localIdentity({}, LISTED)).toBe(LOCAL_IDENTITY)
    expect(localIdentity({}, '     0 identities found')).toBeUndefined()
    expect(localIdentity({ OMNE_MAC_LOCAL_IDENTITY: 'Mine' }, LISTED)).toBeUndefined()
    expect(localIdentity({ OMNE_MAC_LOCAL_IDENTITY: 'Mine' }, '1) AA "Mine"')).toBe('Mine')
  })

  it('signs the app itself on a Mac, never a slice of a universal build nor a build that names its own identity', () => {
    const app = { platform: 'darwin', temporarySlice: false, configuredIdentity: null }
    expect(signsLocally(app)).toBe(true)
    expect(signsLocally({ ...app, configuredIdentity: undefined })).toBe(true)
    expect(signsLocally({ ...app, temporarySlice: true })).toBe(false)
    expect(signsLocally({ ...app, configuredIdentity: 'Developer ID Application: X' })).toBe(false)
    expect(signsLocally({ ...app, platform: 'win32' })).toBe(false)
  })

  it('signs with it when there is one, and leaves the ad-hoc signature as it is when not', () => {
    const calls: string[] = []
    const runIt = (command: string, args: readonly string[]) => {
      calls.push([command, ...args].join(' '))
      return { code: 0, out: command === 'security' ? LISTED : '' }
    }
    expect(signWithLocalIdentity('/out/omne.app', {}, runIt)).toBe(LOCAL_IDENTITY)
    expect(calls.at(-1)).toBe(
      `codesign --force --deep --sign ${LOCAL_IDENTITY} --timestamp=none /out/omne.app`,
    )
    const none: string[] = []
    expect(
      signWithLocalIdentity('/out/omne.app', {}, (command, _args) => {
        none.push(command)
        return { code: 0, out: '0 identities found' }
      }),
    ).toBeUndefined()
    expect(none).toEqual(['security'])
  })
})
