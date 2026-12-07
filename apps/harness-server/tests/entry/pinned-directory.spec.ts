import { describe, expect, it } from 'vitest'
import { pinnedDirectory, unusableDirectory } from '../../src/entry/tool-requests.ts'

describe('the directory a tool call is pinned to, from the working directory of its step', () => {
  it('pins a call of a session that selected a DRB to the first root, fenced into what the roots reach together', () => {
    const files = { read: ['/srv/notes', '/srv/blog'], write: ['/srv/notes'] }
    const root = (member: string, directory: string) => ({
      member,
      directory,
      files: { read: directory, write: directory },
    })
    const value = {
      state: 'drb',
      drb: 'drb_1',
      roots: [root('m1', '/srv/notes'), root('m2', '/srv/blog')],
      directory: '/srv/notes',
      files,
    } as const
    expect(pinnedDirectory(value)).toEqual({
      ok: { kind: 'pinned', directory: { path: '/srv/notes', workspace: null, files } },
    })
  })

  it('answers the call, and runs nothing, when the selected DRB cannot be used: it names the DRB and the reason', () => {
    const answered = pinnedDirectory({ state: 'unusable', drb: 'drb_1', reason: 'released' })
    expect(answered).toEqual({
      ok: { kind: 'answered', text: unusableDirectory('released', 'DRB') },
    })
    expect(unusableDirectory('released', 'DRB')).toContain('the DRB selected for this session')
    expect(unusableDirectory('not-permitted')).toContain('the workspace selected for this session')
  })
})
