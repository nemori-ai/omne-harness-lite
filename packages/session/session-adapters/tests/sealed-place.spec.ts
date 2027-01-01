import { describe, expect, it } from 'vitest'
import { withinScope } from '@omne-harness/execution-environment-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import {
  directoryInForce,
  type DrbDirectoryTargets,
  type StepDirectoryInput,
  type WorkingDirectoryTargets,
} from '../src/cordis/working-directory-step.ts'
import { workingDirectorySchema, type FilesReach } from '../src/working-directory-schema.ts'
import { memoryAccess } from '@omne-harness/session-contract/testing'

type Snapshot = StepDirectoryInput<string>['snapshot']
type Check = Awaited<ReturnType<WorkingDirectoryTargets<string>['check']>>
type Places = Extract<
  Awaited<ReturnType<DrbDirectoryTargets<string>['places']>>,
  { kind: 'usable' }
>

const DEFAULT = '/srv/default'
const access = memoryAccess('sealed-a')
const parsed = workspaceCodec.parse(`wsp_${'1'.padStart(26, '0')}`)
if (!parsed.ok) throw new Error('invalid workspace')
const workspace = parsed.value

/** What the setting "files outside the workspace" makes of a directory: none, read only, read and write. */
const OUTSIDE = {
  none: (at: string): FilesReach => ({ read: at, write: at }),
  read: (at: string): FilesReach => ({ write: at }),
  write: (): FilesReach => ({}),
} as const
type Outside = keyof typeof OUTSIDE

const place = (member: string, directory: string, files: FilesReach, main = false) =>
  ({
    member,
    name: member,
    purpose: '',
    main,
    writable: true,
    state: 'usable',
    directory,
    files,
  }) as const
const GONE = {
  member: 'gone',
  name: 'gone',
  purpose: '',
  main: false,
  writable: true,
  state: 'missing',
  reason: 'it was deleted',
} as const

const SELECTED = {
  never: { workspace: null, workspaceAttachment: null },
  emptied: { workspace: null, workspaceAttachment: null, emptied: true },
  one: { workspace, workspaceAttachment: { instance: 'wsi_blog', basis: 'b' } },
  several: { workspace: null, workspaceAttachment: null, drb: { drb: 'drb_1', basis: 'b' } },
} as const
type Selected = keyof typeof SELECTED
const ATTACHED: Readonly<Record<Selected, readonly string[]>> = {
  never: [],
  emptied: [],
  one: ['/srv/blog'],
  several: ['/srv/shop', '/srv/docs/part'],
}

async function standing(selected: Selected, outside: Outside, sealed: boolean, over = {}) {
  const reach = OUTSIDE[outside]
  const check: Check = {
    kind: 'attachable',
    directory: '/srv/blog',
    files: {
      ...reach('/srv/blog'),
      except: { read: [{ root: '/srv/blog/.keys', below: 'all' }] },
    },
  }
  const wide = reach('/srv/shop')
  const places: Places = {
    kind: 'usable',
    places: [
      place('shop', '/srv/shop', wide, true),
      place('docs', '/srv/docs/part', reach('/srv/docs')),
      GONE,
    ],
    unanswered: [],
    files: {
      ...(wide.read === undefined ? {} : { read: ['/srv/shop', '/srv/docs'] }),
      ...(wide.write === undefined ? {} : { write: ['/srv/shop', '/srv/docs'] }),
    },
  }
  const snapshot = {
    creation: { ...SELECTED[selected], ...(sealed ? { sealed: true } : {}) },
    changes: [],
    contextRecords: [],
    ...over,
  } as unknown as Snapshot
  return directoryInForce(
    {
      defaultDirectory: DEFAULT,
      targets: () => ({ check: async () => check }),
      drbTargets: () => ({
        places: async () => places,
        withhold: async ({ since, standing: now }) => ({
          kind: 'settled',
          carried: since.carried,
          standing: now,
        }),
      }),
    },
    { ...access, snapshot },
  )
}

const PROBES = ['/', '/etc/passwd', '/srv', DEFAULT, '/srv/docs', '/srv/docs/other', '/srv/blogs']
const SELECTIONS = Object.keys(SELECTED) as readonly Selected[]
const SETTINGS = Object.keys(OUTSIDE) as readonly Outside[]
const GRID = SELECTIONS.flatMap(selected => SETTINGS.map(outside => [selected, outside] as const))

describe('a sealed place', () => {
  it.each(GRID)(
    'with %s attached and %s outside reads what is attached, writes nothing',
    async (selected, outside) => {
      const value = await standing(selected, outside, true)
      if ('unavailable' in value || value.state === 'unusable') throw new Error('no directory')
      expect(workingDirectorySchema.parse(value)).toEqual(value)
      expect(value.sealed).toBe(true)
      const { files } = value
      const may = (side: 'read' | 'write', path: string) => withinScope(files, side, path, 'posix')
      const attached = ATTACHED[selected]
      for (const at of attached) expect([at, may('read', `${at}/a.md`)]).toEqual([at, true])
      for (const at of PROBES) expect([at, may('read', at)]).toEqual([at, false])
      for (const at of [...PROBES, ...attached, '/srv/blog/a.md'])
        expect([at, may('write', at)]).toEqual([at, false])
      if (selected === 'one') expect(may('read', '/srv/blog/.keys/id')).toBe(false)
      if (value.state !== 'drb') return
      expect(value.places.map(each => each.writable)).toEqual([false, false, false])
      expect(value.places.flatMap(each => (each.state === 'usable' ? [each.files] : []))).toEqual(
        attached.map(at => ({ read: at, write: [] })),
      )
    },
  )

  it.each(GRID)(
    'left unsaid, with %s attached and %s outside changes nothing',
    async (selected, outside) => {
      const value = await standing(selected, outside, false)
      expect(value).not.toHaveProperty('sealed')
      expect('files' in value && value.files).toMatchSnapshot()
    },
  )

  it('stays sealed when the person changes what is attached', async () => {
    const changes = [
      { kind: 'workspace', value: workspace, workspaceAttachment: { instance: 'i', basis: 'b' } },
    ]
    const value = await standing('never', 'write', true, { changes })
    expect(value).toMatchObject({
      state: 'attached',
      sealed: true,
      files: { read: '/srv/blog', write: [] },
    })
  })
})
