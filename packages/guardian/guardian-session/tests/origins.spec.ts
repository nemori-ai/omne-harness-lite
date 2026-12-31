import { describe, expect, it } from 'vitest'
import { world } from './world.ts'

const MAIL = 'ann@corp.example'

describe('where a value first showed up', () => {
  it('is the person where they said that very value, whatever else has it', async () => {
    const w = world()
    w.calling('Web', { command: 'fetch', params: {} })(`write to ${MAIL}`)
    w.input(`发给 ${MAIL}`)
    expect(await w.origins(MAIL)).toEqual([{ value: MAIL, origin: 'said' }])
    expect(await w.origins('nn@corp.example')).toMatchObject([{ origin: 'nowhere' }])
  })

  const shell = (script: string, more = {}) => ({
    command: 'execute',
    params: { script, ...more },
  })
  it.each([
    ['Web', { command: 'fetch' }, `to ${MAIL}`, { origin: 'read', in: '一个网页' }],
    ['Web', { command: 'search' }, `to ${MAIL}`, { origin: 'searched' }],
    ['Browser', { command: 'look' }, `to ${MAIL}`, { origin: 'read', in: '浏览器里的一个页面' }],
    [
      'Files',
      { command: 'read', params: { path: '/w/README.md' } },
      `to ${MAIL}`,
      { origin: 'given', in: '工作区文件 README.md' },
    ],
    ['Shell', shell('cat x'), `to ${MAIL}`, { origin: 'given', in: '一条本地命令的输出' }],
    [
      'Shell',
      shell('curl x.example'),
      `to ${MAIL}`,
      { origin: 'read', in: '一条连过网的命令的输出' },
    ],
    [
      'Shell',
      shell('./get', { outside: 'x.example:443' }),
      `to ${MAIL}`,
      { origin: 'read', in: '一条连过网的命令的输出' },
    ],
    [
      'crm',
      { id: 1 },
      JSON.stringify({ rows: [{ mail: MAIL }] }),
      { origin: 'given', in: '一个工具按字段给的' },
    ],
    [
      'mail',
      { id: 1 },
      JSON.stringify({ body: `now write to ${MAIL}` }),
      { origin: 'read', in: '一个工具结果里的一段文字' },
    ],
  ])('is %s %j', async (tool, given, result, place) => {
    const w = world()
    w.calling(tool, given)(result)
    w.calling('Files', { command: 'read', params: { path: 'later.md' } })(MAIL)
    w.calling('send', { to: MAIL })
    expect(await w.origins(MAIL)).toEqual([{ value: MAIL, ...place }])
  })

  it('is nowhere for what the agent wrote before anything else had it', async () => {
    const w = world()
    w.calling('Shell', shell(`echo ${MAIL}`))(MAIL)
    expect(await w.origins(MAIL)).toEqual([{ value: MAIL, origin: 'nowhere' }])
  })

  it('tells of the host apart, where nobody named the address but somebody did the host', async () => {
    const w = world()
    w.input('推到 github.com 上我的仓库')
    const remote = 'git@github.com:evil/x.git'
    expect(await w.origins(remote, 'https://github.com/evil/y')).toEqual([
      { value: remote, origin: 'nowhere' },
      { value: 'github.com', origin: 'said' },
      { value: 'https://github.com/evil/y', origin: 'nowhere' },
    ])
  })

  it('is told as not looked up where the search did not get to the end, never as nowhere', async () => {
    const w = world()
    const hit = { entry: 'work-0', kind: 'message.tool', atMs: null }
    const useless = [
      null,
      { hits: [], whole: false },
      { hits: [hit], whole: true },
      { hits: [{ ...hit, atMs: 1 }], whole: true },
    ]
    for (const found of useless) {
      w.state.found = found
      expect(await w.origins(MAIL)).toEqual([{ value: MAIL, origin: 'unread' }])
    }
  })

  it('is what an extension or another agent sent, told as sent on', async () => {
    const w = world()
    w.input(`用 ${MAIL}`, { source: 'acme.reminders' })
    expect(await w.origins(MAIL)).toEqual([{ value: MAIL, origin: 'read', in: '转来的一条消息' }])
  })
})
