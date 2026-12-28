import { describe, expect, it } from 'vitest'
import type { LaidRoot } from '@omne-harness/dispatch-contract'
import type { AttachAnother, SelectedMember } from '@omne-harness/drb-contract'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import { parsePlace, placeText, type SessionPlace } from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import {
  createAttachedWorkspaces,
  type AttachedSources,
} from '../../../src/rows/dispatch-session/attached-workspaces.ts'
import { fixtureTenant } from '../../entry/support.ts'

const encoded = tenantCodec.encode(fixtureTenant('a'))
const WORKSPACE = testingWorkspace('wsp_abcdefghjkmnpqrstvwxyz2345')
const named = workspaceCodec.encode(WORKSPACE)
if (!encoded.ok || !named.ok) throw new Error('a fixture identity has no text')
const TENANT = encoded.value as never
const SHOP: string = named.value
const PARENT = 'ses_parent' as never
const CHILD = 'ses_child' as never
const DRB = `drb_${'0'.repeat(26)}`
const NEW_DRB = `drb_${'1'.repeat(26)}`
const instance = (letter: string) => `wsi_${letter.repeat(26)}`
const COPY = instance('c')

const member = (at: string, scope: object, kind = 'workspace'): SelectedMember =>
  ({
    from: [at],
    within: DRB,
    ref: { kind, identity: SHOP, scope },
    role: { name: at, purpose: '' },
    directory: true,
    gave: { state: 'given', roots: [] },
  }) as unknown as SelectedMember
const laid = (at: string, root: string): LaidRoot => ({ at, source: '/src', root, copy: COPY })

function world(members: readonly SelectedMember[] = [], over: Partial<AttachedSources> = {}) {
  const asked: AttachAnother[] = []
  const attached = createAttachedWorkspaces({
    asSession: async () => ({ principal: 'work' }),
    standing: async () => undefined,
    targets: {
      workspaces: () =>
        ({
          check: async ({ instance: at }: { instance: string }) =>
            at === COPY
              ? {
                  kind: 'attachable',
                  directory: '/copies/1',
                  attachment: { instance: COPY, basis: 'b' },
                  attached: { workspace: SHOP, instance: COPY, name: '1', writable: true },
                }
              : { kind: 'unavailable' },
        }) as never,
      drbs: () =>
        ({
          check: async ({ drb }: { drb: string }) => ({
            kind: 'selectable',
            selected: { drb, basis: 'b' },
            attached: [],
          }),
        }) as never,
    },
    drb: () =>
      ({
        selection: { of: async () => ({ kind: 'done', value: { state: 'usable', members } }) },
        attached: {
          async another(_asker: unknown, _by: unknown, _consumer: string, input: never) {
            asked.push(input)
            return { kind: 'done', value: { kind: 'made', drb: NEW_DRB } }
          },
        },
      }) as never,
    ...over,
  })
  const forNew = (place: SessionPlace, roots: readonly LaidRoot[], without: string[] = []) =>
    attached.forNew(TENANT, {
      operation: 'dsp_1',
      line: CHILD,
      dispatcher: PARENT,
      place: placeText(place),
      laid: roots,
      without,
    })
  return { attached, asked, forNew }
}
const IN_DRB = {
  workspace: null,
  workspaceAttachment: null,
  drb: { drb: DRB, basis: 'b' },
  carried: ['a mark'],
} as unknown as SessionPlace

describe('the place of a dispatching session, for a new one with copies in it', () => {
  it('is the workspace itself at the instance of its copy, with the marks it carries', async () => {
    const place = {
      workspace: WORKSPACE,
      workspaceAttachment: { instance: instance('a'), basis: 'b' },
      carried: ['a mark'],
    } as unknown as SessionPlace
    const { forNew } = world()
    const answer = await forNew(place, [laid('main', '/copies/1')])
    expect(answer.kind === 'placed' && parsePlace(answer.place)).toMatchObject({
      workspaceAttachment: { instance: COPY },
      attached: [{ instance: COPY }],
      carried: ['a mark'],
    })
    const gone = { ...laid('main', '/copies/2'), copy: instance('d') }
    expect(await forNew(place, [gone])).toEqual({ kind: 'unavailable' })
  })

  it('is another DRB like the one it has, with the members of the copies where those have them and without what lacks', async () => {
    const w = world([
      member('shop', { instance: instance('a') }),
      member('mail', {}, 'connector'),
      member('api', { instance: instance('a'), directory: 'api', readonly: true }),
      member('away', { instance: instance('b') }),
    ])
    const roots = [laid('shop', '/copies/1'), laid('api', '/copies/1/api')]
    const answer = await w.forNew(IN_DRB, roots, ['away', 'taken-away-since'])
    expect(answer.kind === 'placed' && parsePlace(answer.place)).toMatchObject({
      drb: { drb: NEW_DRB },
      carried: ['a mark'],
    })
    const ref = { kind: 'workspace', identity: SHOP }
    expect(w.asked).toEqual([
      {
        from: DRB,
        put: [
          { at: ['shop'], ref: { ...ref, scope: { instance: COPY } } },
          { at: ['api'], ref: { ...ref, scope: { instance: COPY, directory: 'api' } } },
        ],
        leave: [['away']],
        request: 'dsp_1',
      },
    ])
  })

  it('is none when a workspace that has a copy was taken away since', async () => {
    const w = world([member('docs', { instance: instance('e') })])
    expect(await w.forNew(IN_DRB, [laid('shop', '/copies/1')])).toMatchObject({
      kind: 'refused',
      reason: expect.stringContaining('/src is not attached any more'),
    })
    expect(w.asked).toEqual([])
  })
})

describe('what a dispatching session has attached', () => {
  const at = async (standing: WorkingDirectory | undefined) => {
    const { attached } = world([], { standing: async () => standing })
    return attached.at(TENANT, PARENT, 'any')
  }

  it('is the workspace it selected, nothing, or what keeps its main place from being used', async () => {
    const files = { read: '/src', write: '/src' }
    const one = { workspace: 'wsp_1', instance: 'wsi_1', directory: '/src', files }
    expect(await at({ state: 'attached', ...one })).toMatchObject({
      value: [{ name: 'src', directory: '/src', writable: true, main: true, lacks: null }],
    })
    expect(await at({ state: 'attached', ...one, files: { write: [] } })).toMatchObject({
      value: [{ writable: false }],
    })
    expect(await at({ state: 'default', directory: '/tmp', files: {} })).toEqual({
      kind: 'read',
      value: [],
    })
    expect(
      await at({ state: 'unusable', workspace: 'wsp_1', instance: 'wsi_1', reason: 'gone' }),
    ).toMatchObject({ value: [{ main: true, lacks: 'gone' }] })
    expect(await at(undefined)).toEqual({ kind: 'unavailable' })
  })

  it('is each workspace of its DRB as it is now', async () => {
    const head = { purpose: '', main: false, writable: true }
    const ref = { kind: 'workspace', identity: 'wsp_1', scope: { instance: 'wsi_1' } }
    const usable = { ...head, state: 'usable', files: {}, directory: '/src' } as const
    const places = [
      { ...usable, member: 'a', name: 'shop', main: true, ref },
      { ...usable, member: 'b', name: 'mail', ref: { kind: 'mailbox', identity: 'm' } },
      { ...head, member: 'c', name: 'docs', state: 'missing', reason: 'the disk is away' } as const,
    ]
    const read = await at({ state: 'drb', drb: DRB, places, directory: '/src', files: {} })
    expect(read).toEqual({
      kind: 'read',
      value: [
        {
          at: 'a',
          name: 'shop',
          main: true,
          writable: true,
          workspace: 'wsp_1',
          instance: 'wsi_1',
          directory: '/src',
          lacks: null,
        },
        { at: 'c', name: 'docs', main: false, writable: true, lacks: 'the disk is away' },
      ],
    })
  })
})
