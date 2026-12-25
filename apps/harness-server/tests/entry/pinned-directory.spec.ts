import { workspaceCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { pinnedDirectory, unusableDirectory } from '../../src/entry/tool-requests.ts'

describe('the directory a tool call is pinned to, from the working directory of its step', () => {
  const files = { read: ['/srv/notes', '/srv/blog'], write: ['/srv/notes'] }
  const place = (name: string, main: boolean) => ({
    member: `m-${name}`,
    name,
    purpose: '',
    main,
    writable: true,
  })
  const usable = (name: string, main: boolean) => {
    const directory = `/srv/${name}`
    const reach = { read: directory, write: directory }
    const ref = { kind: 'test.directory', identity: directory }
    return { ...place(name, main), state: 'usable', directory, files: reach, ref } as const
  }
  const rootOf = (name: string) => ({
    path: `/srv/${name}`,
    workspace: null,
    files: { read: `/srv/${name}`, write: `/srv/${name}` },
    source: `{"kind":"test.directory","identity":"/srv/${name}"}`,
  })

  it('pins a call of a session that selected a DRB to its main workspace, fenced into what the places reach together', () => {
    const value = {
      state: 'drb',
      drb: 'drb_1',
      places: [usable('notes', true), usable('blog', false)],
      directory: '/srv/notes',
      files,
    } as const
    expect(pinnedDirectory(value)).toEqual({
      ok: {
        kind: 'pinned',
        directory: { path: '/srv/notes', roots: [rootOf('notes'), rootOf('blog')], files },
      },
    })
  })

  it('says of each workspace of the DRB which instance its files are of, and what may be touched because of it, as the step worked it out', () => {
    const [workspace, instance] = [`wsp_${'0'.repeat(26)}`, `wsi_${'0'.repeat(26)}`]
    const ref = {
      kind: 'workspace',
      identity: workspace,
      scope: { instance, directory: 'docs', readonly: true },
    }
    const parsed = workspaceCodec.parse(workspace)
    if (!parsed.ok) throw new Error('fixture workspace')
    const except = { write: [{ root: '/srv/notes/docs', below: 'deepest' as const }] }
    const pinned = pinnedDirectory({
      state: 'drb',
      drb: 'drb_1',
      places: [
        {
          ...place('docs', true),
          state: 'usable',
          directory: '/srv/notes/docs',
          files: { read: '/srv/notes/docs', write: [] },
          ref,
          within: '/srv/notes',
        },
      ],
      directory: '/srv/notes/docs',
      files: { read: ['/srv/notes/docs'], write: [], except },
    })
    expect(pinned).toMatchObject({
      ok: {
        directory: {
          roots: [
            {
              path: '/srv/notes/docs',
              workspace: { id: parsed.value, instance, root: '/srv/notes' },
              files: { read: '/srv/notes/docs', write: [] },
            },
          ],
        },
      },
    })
    expect(pinned).not.toHaveProperty('ok.directory.roots.0.source')
  })

  it('pins the call to no directory while the main workspace cannot be used, says which it is and why, and keeps the files of the others', () => {
    const lost = { ...place('notes', true), state: 'missing', reason: 'not checked out' } as const
    const value = {
      state: 'drb',
      drb: 'drb_1',
      places: [lost, usable('blog', false)],
      files,
    } as const
    const why =
      'the main workspace notes cannot be used now (not checked out), and no other one takes its place'
    expect(pinnedDirectory(value)).toEqual({
      ok: { kind: 'pinned', directory: { path: null, why, roots: [rootOf('blog')], files } },
    })
  })

  it('carries how often the session had selected by that step, whatever it stands at', () => {
    const workspace = `wsp_${'0'.repeat(26)}`
    const at = { directory: '/srv/notes', files, selections: '3' }
    const inDrb = { state: 'drb', drb: 'drb_1', files, selections: '3' } as const
    const lost = { ...place('notes', true), state: 'missing', reason: 'off' } as const
    for (const value of [
      { state: 'attached', workspace, instance: 'wsi_1', ...at } as const,
      { ...inDrb, places: [usable('notes', true)], directory: '/srv/notes' },
      { ...inDrb, places: [lost] },
    ])
      expect(pinnedDirectory(value)).toMatchObject({ ok: { directory: { generation: '3' } } })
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
