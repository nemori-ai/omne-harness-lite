import { describe, expect, it } from 'vitest'
import {
  HOST_SWITCHES,
  browserUserAgent,
  chromeBrandHeaders,
  handleWindowOpen,
} from '../src/seal.ts'

describe('standard Chrome identity and person-shown OAuth popup rules', () => {
  it('strips Electron and host bundle tokens (with or without spaces) from User-Agent and builds matching Sec-CH-UA headers', () => {
    const electronUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) OmneAgentBrowser/0.0.0 Chrome/156.0.8078.100 Electron/45.3.2 Safari/537.36'
    const clean = browserUserAgent(electronUa)
    expect(clean).not.toContain('Electron')
    expect(clean).not.toContain('Omne')
    expect(clean).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.100 Safari/537.36',
    )
    expect(chromeBrandHeaders(clean)).toEqual({
      secChUa: '"Chromium";v="156", "Google Chrome";v="156", "Not.A/Brand";v="99"',
      secChUaMobile: '?0',
      secChUaPlatform: '"macOS"',
    })
  })

  it('disables AutomationControlled in HOST_SWITCHES', () => {
    expect(HOST_SWITCHES).toContainEqual(['disable-blink-features', 'AutomationControlled'])
  })

  it('denies popups while hidden, allows http(s) OAuth popups only while shown by person, and denies non-http schemes', () => {
    const events: unknown[] = []
    const fakePopup = {
      session: {} as never,
      preload: '/preload.cjs',
      parent: {} as never,
      onPopupCreated: () => {},
    }
    const hiddenCtx = {
      report: (_contents: unknown, happened: unknown) => events.push(happened),
      isShownByPerson: () => false,
    }
    const hiddenReply = handleWindowOpen(
      {} as never,
      { url: 'https://accounts.google.com/o/oauth2/v2/auth' } as never,
      hiddenCtx,
      fakePopup,
    )
    expect(hiddenReply).toEqual({ action: 'deny' })
    expect(events).toHaveLength(1)

    const shownCtx = {
      report: (_contents: unknown, happened: unknown) => events.push(happened),
      isShownByPerson: () => true,
    }
    const oauthReply = handleWindowOpen(
      {} as never,
      { url: 'https://accounts.google.com/o/oauth2/v2/auth' } as never,
      shownCtx,
      fakePopup,
    )
    expect(oauthReply).toMatchObject({
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          session: fakePopup.session,
          sandbox: true,
        },
      },
    })

    const unsafeReply = handleWindowOpen(
      {} as never,
      { url: 'javascript:alert(1)' } as never,
      shownCtx,
      fakePopup,
    )
    expect(unsafeReply).toEqual({ action: 'deny' })
  })
})
