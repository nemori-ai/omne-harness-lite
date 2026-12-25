import { describe, expect, it } from 'vitest'
import { placeGroups, placeOptions, writtenDirectory } from '../src/model/place-options.ts'
import { placeKey } from '../src/model/place-memory.ts'
import type { DrbChoice, WorkspaceChoice } from '../src/model/workspace-selection.ts'

const workspace = (label: string, path = `/home/me/work/${label}`): WorkspaceChoice => ({
  workspace: `wsp_${label}`,
  instance: `wsi_${label}`,
  label,
  path,
  selectable: true,
  note: null,
})
const drb = (label: string): DrbChoice => ({
  drb: `drb_${label}`,
  label,
  selectable: true,
  note: null,
})
const keyOf = (label: string) =>
  placeKey({ kind: 'workspace', workspace: `wsp_${label}`, instance: `wsi_${label}` })
const listed = <C>(choices: readonly C[]) => ({ kind: 'listed', choices }) as const

const options = placeOptions(
  listed([
    workspace('coreapi'),
    workspace('docs-site'),
    workspace('returns-admin'),
    workspace('shop', '/srv/retail/shop'),
    {
      workspace: 'wsp_dark',
      instance: null,
      label: '读不出的工作区',
      path: null,
      selectable: false,
      note: '工作区暂时读不到',
    },
    { ...workspace('retired'), selectable: false, note: '用不了：这个目录不存在' },
  ]),
  listed([drb('重写论文')]),
)
const names = (query: string, recent: readonly string[] = []) =>
  placeGroups(options, recent, query).map(group => [
    group.label,
    group.options.map(option => option.name),
  ])

describe('the places a person can let a session work in, as the picker lists them', () => {
  it('without words, those used last come first and are not listed twice; the rest go by kind', () => {
    expect(names('', [keyOf('shop'), 'gone', keyOf('docs-site')])).toEqual([
      ['最近用过', ['shop', 'docs-site']],
      ['工作区', ['coreapi', 'returns-admin', '读不出的工作区', 'retired']],
      ['DRB', ['重写论文']],
    ])
    expect(names('').map(([label]) => label)).toEqual(['工作区', 'DRB'])
  })

  it('two letters find it: the start of the name before the start of a word in it, inside it, then its path; what cannot be used comes last', () => {
    expect(names('re')).toEqual([[null, ['returns-admin', 'coreapi', 'shop', 'retired']]])
    expect(names('AD')).toEqual([[null, ['returns-admin']]])
    expect(names('论文')).toEqual([[null, ['重写论文']]])
    expect(names('nothing')).toEqual([[null, []]])
  })

  it('among equally good answers the one used last comes first', () => {
    const twins = placeOptions(listed([workspace('app-one'), workspace('app-two')]), {
      kind: 'absent',
    })
    const found = placeGroups(twins, [keyOf('app-two')], 'app')
    expect(found[0]?.options.map(option => option.name)).toEqual(['app-two', 'app-one'])
  })

  it('one that cannot be read stays, with why and nothing to pick', () => {
    expect(options.find(option => option.name === '读不出的工作区')).toMatchObject({
      resource: null,
      why: '工作区暂时读不到',
    })
  })

  it.each([
    ['/srv/app', '/srv/app'],
    ['  /srv/my app ', '/srv/my app'],
    ['C:\\work\\app', 'C:\\work\\app'],
    ['C:/work', 'C:/work'],
    ['\\\\nas\\work', '\\\\nas\\work'],
    ['/', null],
    ['//', null],
    ['srv/app', null],
    ['~/app', null],
    ['', null],
  ])('reads %j as the directory %j', (query, directory) => {
    expect(writtenDirectory(query)).toBe(directory)
  })
})
