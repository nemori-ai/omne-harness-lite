import { describe, expect, it } from 'vitest'
import { chooseServer, type ServerInput } from '../src/main/local-server.ts'

const files = (map: Readonly<Record<string, string>>) => (path: string) => {
  const text = map[path]
  if (text === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  return text
}
const choose = (input: Partial<ServerInput>) =>
  chooseServer({ platform: 'darwin', env: {}, home: '/Users/me', readFile: files({}), ...input })

describe('the server the desktop opens', () => {
  it('is the one the environment names, before the local settings', () => {
    expect(
      choose({
        env: { OMNE_SERVER: 'http://127.0.0.1:9999' },
        readFile: files({ '/Users/me/.config/omne/server.json': '{"port":18787}' }),
      }),
    ).toEqual({ origin: 'http://127.0.0.1:9999', from: 'environment' })
  })

  it('is on the port this machine’s server settings give', () => {
    expect(
      choose({ readFile: files({ '/Users/me/.config/omne/server.json': '{"port":18787}' }) }),
    ).toEqual({ origin: 'http://127.0.0.1:18787', from: 'local-settings' })
    expect(
      choose({
        env: { OMNE_SERVER_HOME: '/srv/omne' },
        readFile: files({ '/srv/omne/config/server.json': '{"port":18788}' }),
      }),
    ).toEqual({ origin: 'http://127.0.0.1:18788', from: 'local-settings' })
  })

  it('is the default with no settings, and says why when the settings give no port', () => {
    expect(choose({})).toEqual({ origin: 'http://127.0.0.1:8787', from: 'default' })
    expect(
      choose({ readFile: files({ '/Users/me/.config/omne/server.json': '{"port":"x"}' }) }),
    ).toEqual({
      origin: 'http://127.0.0.1:8787',
      from: 'default',
      problem: '/Users/me/.config/omne/server.json gives no port',
    })
  })
})
