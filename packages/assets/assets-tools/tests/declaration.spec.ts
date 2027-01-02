import { describe, expect, it } from 'vitest'
import { createExtensionsAuthor } from '@omne-harness/assets-tools'
import {
  commandStandingOf,
  commandMenu,
  decodeCommandCallText,
  describeCommandCallRejection,
} from '@omne-harness/tool-contract'
import {
  commandArguments,
  commandGuide,
  describeCommandArgumentsRejection,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import { author, bound, json, world } from './world.ts'

/** The declaration as the design wrote it, word for word; the return line of each command is mechanical. */
const PURPOSE =
  "Manage what extends this system for the acting tenant, in every category the system has now: publish one from a directory or a body, ask what it would change, see whether it is in effect, enable, disable, remove. Some extensions came with this deployment, ready to install: when a kind of file cannot be drawn here, or something is missing, look there first, with list, available true and the file ending as key. Write the files in a directory first, then publish here; the app's own files are not edited."
const MENU = [
  'Call with {"command": <name>, "params": {…fields}}. In signatures, ? marks an optional field and a|b lists the allowed values.',
  'help {name?=help|categories|list|show|export|impact|publish|install|enable|disable|remove|result|settings|configure|clear-data, category?} - Read command usage. With publish and a category: the layout that category asks for.',
  'categories {} - List supported extension categories and how each one is authored.',
  'list {category?, after?, limit?, available?, key?} - List extensions held by this tenant in one category. With available true: those that came with this deployment and are ready to install; key finds one by what it is for; a kind of file is written with its dot, such as .drawio.',
  'show {category, name} - Inspect one held extension: version, enabled state, origin, placements with in-effect status/reasons, and any stored data.',
  'export {category, name, dir} - Write the files of a held extension into a workspace directory for editing.',
  'impact {category, dir?, name?, change?=publish|enable|disable|remove} - Preview contribution changes before publish, enable, disable, or remove.',
  'publish {id, category, name, dir?, data?, brings?=leave|source|code|data} - Publish and hold a new version from dir or data (new holdings start enabled; existing holdings keep their enabled state).',
  'install {id, name, replace?} - Install one that came with this deployment, found with list and available true. No files are written and nothing is fetched. replace true takes the place of another version held under the name.',
  'enable {id, category, name, brings?=leave|source|code|data} - Enable a held extension immediately.',
  'disable {id, category, name} - Disable a held extension while keeping it.',
  'remove {id, category, name} - Remove a held extension.',
  'result {id} - Recall the outcome of a prior publish, install, enable, disable, or remove by id.',
  'settings {category, name} - List ordinary settings and secret presence of a held extension.',
  'configure {id, category, name, item, value?, clear?} - Write or clear one ordinary setting of a held extension.',
  'clear-data {category, name} - Delete all tenant data stored by one extension in a category whose extensions keep data, even if no longer held (irreversible).',
]
const GUIDE = [
  'Give every publish, install, enable, disable and remove an id of your own. The same id with the same input is one change, however often you send it; result says what became of it.',
  'Categories come and go while the system runs. They are not listed in this text; categories reads what exists now.',
  'Before you write one, or say that there is none, ask list with available true and a key, such as .drawio, for what came with this deployment. install takes one of those by its name.',
  'After an install, publish or enable, ask show before you say it is done: each place in effect, and nothing that went wrong. While a client has not told yet, it is not known; ask again in a moment.',
  'Read impact before you publish: a new holding is enabled when it is made, so publishing takes effect at once.',
  'Give publish and enable brings, what this one brings: source for an outside event or service source, code for code that runs, data for neither. Without brings it counts as source, and the user is asked first, unless the user chose otherwise. A brings below what it brings is refused. Publishing again one on which the user let something through unasked takes leave, and the user is asked every time.',
  'To change an extension that is already held: export it to a directory, edit the files there, ask impact with that directory, then publish from it. The held version is the source; the directory is your working copy.',
  'dir is a path from the working directory of this session, or an absolute path. It reaches as far as the file tools of this call do.',
  'You act for the acting tenant: what you publish is held by this tenant and changes only what this tenant sees.',
  'settings reads the settings of a held extension and configure writes one. Give configure an id of your own. The user is asked before a setting is written, unless the user chose otherwise.',
  'show tells how much an extension keeps as data, and clear-data deletes all of it. The user is asked before it is deleted, unless the user chose otherwise.',
].join('\n\n')
const RETURNS = ''

describe('the OmneExtensions declaration', () => {
  it('is one wrapped declaration whose purpose, menu and rules are the designed text', () => {
    const { definition } = author()
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(definition.name).toBe('OmneExtensions')
    expect(definition.encoding).toBe('wrapped')
    expect(definition.description).toBe(PURPOSE)
    const menu = commandMenu(definition).split('\n')
    expect(menu[0]).toBe(MENU[0])
    expect(menu.slice(1)).toEqual(MENU.slice(1).map(line => `${line}${RETURNS}`))
    expect(definition.guide).toBe(GUIDE)
  })

  it('names no category: what exists is read at each call', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const said = [definition.description, commandMenu(definition), definition.guide].join('\n')
    for (const name of ['plugin', 'skill', 'converter', 'model-provider', 'note', 'bundle', 'kit'])
      expect(said).not.toMatch(new RegExp(`\\b${name}\\b`))
  })

  it('reads with one gate, writes into the workspace with another, changes with a third, all released without asking; writing a setting and deleting the data ask', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const gates = Object.fromEntries(
      definition.commands.map(command => [
        command.name,
        command.release !== undefined && 'gate' in command.release
          ? command.release.gate
          : undefined,
      ]),
    )
    expect(gates).toEqual({
      help: 'read',
      categories: 'read',
      list: 'read',
      show: 'read',
      impact: 'read',
      result: 'read',
      export: 'export',
      publish: undefined,
      install: 'run-code',
      enable: undefined,
      disable: 'change',
      remove: 'change',
      settings: 'read',
      configure: 'configure',
      'clear-data': 'clear-data',
    })
    expect(definition.gates).toEqual([
      { id: 'read', title: '查看', default: 'auto' },
      { id: 'change', title: '改动', default: 'auto' },
      { id: 'run-code', title: '装上会运行的代码', default: 'auto' },
      { id: 'connect-source', title: '接入一个信源', default: 'ask' },
      {
        id: 'change-let-through',
        title: '改一份你放行过的',
        default: 'ask',
        ceiling: 'ask',
      },
      { id: 'export', title: '取到工作区', default: 'auto' },
      { id: 'configure', title: '改设置', default: 'ask' },
      { id: 'clear-data', title: '清数据', default: 'ask' },
    ])
  })

  it('publishing or enabling goes through the gate brings names, whatever the category; without brings, or with another value, through connecting a source; disabling or removing through change (AS-31)', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const gate = (command: string, params: string) => {
      const found = commandStandingOf(
        definition,
        command,
        [],
        `{"command":"${command}","params":${params}}`,
        null,
      )
      if (found === 'nowhere') return found
      return found.gate.kind === 'gate' ? found.gate.gate.id : found.gate.kind
    }
    const named = {
      leave: 'change-let-through',
      source: 'connect-source',
      code: 'run-code',
      data: 'change',
    } as const
    const said = { ...named, none: 'connect-source', other: 'connect-source' } as const
    const table: Record<string, string> = {}
    const expected: Record<string, string> = {}
    for (const command of ['publish', 'enable'])
      for (const category of ['plugin', 'mcp', 'skin'])
        for (const brings of Object.keys(said) as (keyof typeof said)[]) {
          const written = brings === 'none' ? '' : `,"brings":"${brings}"`
          const body = command === 'publish' ? ',"data":{}' : ''
          const at = `${command} ${category} ${brings}`
          table[at] = gate(
            command,
            `{"id":"a","category":"${category}","name":"w"${body}${written}}`,
          )
          expected[at] = said[brings]
        }
    expect(table).toEqual(expected)
    expect(gate('publish', 'not json')).toBe('connect-source')
    expect(gate('disable', '{"id":"a","category":"plugin","name":"w"}')).toBe('change')
    expect(gate('remove', '{"id":"a","category":"plugin","name":"w"}')).toBe('change')
  })

  it('answers help with the menu and the rules, and help of one command with its usage', async () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const s = bound(world())
    expect(await s.text('help')).toBe(
      `done OmneExtensions help\n${commandGuide(definition)}\ntree rev 7c1f.41`,
    )
    expect(await s.text('help', { name: 'show' })).toBe(
      `done OmneExtensions help show\n${commandGuide(definition, 'show')}\ntree rev 7c1f.41`,
    )
  })

  it('help of publish with a category adds how that category is made, as its owner says', async () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const s = bound(world())
    expect(await s.text('help', { name: 'publish', category: 'bundle' })).toBe(
      [
        'done OmneExtensions help publish',
        'Usage: OmneExtensions {"command": "publish", "params": {id, category, name, dir?, data?, brings?=leave|source|code|data}}',
        'category bundle: from a directory. a directory with bundle.json on top',
        'bundle.json, whole:',
        '{"members":[]}',
        'takes:',
        '{',
        '  members: …[]  // what this bundle puts, each on one point',
        '  title?: text',
        '}',
        '  ask for members to see inside',
        'tree rev 7c1f.41',
      ].join('\n'),
    )
    expect(await s.text('help', { name: 'publish', category: 'kit' })).toContain(
      '\ncategory kit: not through here.\n',
    )
    const failure = await s.failure('help', { name: 'publish', category: 'workflow' })
    expect(failure).toContain(
      'category: there is no such category now; it takes one of bundle, kit, note; you gave "workflow".',
    )
  })

  it('takes only resultMaxBytes, at least 64', () => {
    for (const construction of [{}, { resultMaxBytes: 63 }, { resultMaxBytes: 64, more: 1 }, []])
      expect(createExtensionsAuthor(json(construction))).toHaveProperty('failure')
    expect(createExtensionsAuthor(json({ resultMaxBytes: 64 }))).toHaveProperty('ok')
  })
})

describe('a call the declaration does not allow', () => {
  it('an unknown command is refused with the menu and the rules', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const call = decodeCommandCallText(definition, JSON.stringify({ command: 'fetch' }))
    if (!('failure' in call)) throw new Error('refused')
    const text = describeCommandCallRejection(definition, call.failure)
    expect(text.split('\n').slice(0, 3)).toEqual([
      'OmneExtensions: there is no command "fetch".',
      MENU[0],
      `${MENU[1]}${RETURNS}`,
    ])
    expect(text).toContain('categories reads what exists now')
  })

  it.each([
    ['list', {}, 'category'],
    ['list', { category: 'note', limit: 0 }, 'limit'],
    ['show', { category: 'note' }, 'name'],
    ['impact', { category: 'note', change: 'install' }, 'change'],
    ['publish', { category: 'note', name: 'a' }, 'id'],
    ['publish', { id: 'p', category: 'note', name: 'a', tenant: 'tenant-b' }, 'tenant'],
    ['disable', { id: 'd', category: 'note' }, 'name'],
    ['result', {}, 'id'],
    ['settings', { category: 'note' }, 'name'],
    ['configure', { category: 'note', name: 'a', item: 'x', value: 1 }, 'id'],
    ['configure', { id: 'c', category: 'note', name: 'a', value: 1 }, 'item'],
    ['configure', { id: 'c', category: 'note', name: 'a', item: 'x', clear: 'yes' }, 'clear'],
  ])('%s with %j is invalid and names the field', async (command, params, field) => {
    const failure = await bound(world()).failure(command, params)
    expect(failure).toContain(` to correct. ${field}: `)
  })

  it('the binding refuses a call that names another command, with the usage of the admitted one', () => {
    const { definition } = author()
    const text = JSON.stringify({
      command: 'remove',
      params: { id: 'r', category: 'c', name: 'n' },
    })
    const cut = commandArguments(definition, 'disable', {
      original: text,
      effective: text,
      complete: true,
    })
    if (!('failure' in cut)) throw new Error('refused')
    if (definition.kind !== 'commands') throw new Error('commands')
    const said = describeCommandArgumentsRejection(definition, 'disable', cut.failure.reason)
    expect(said).toMatch(
      /^OmneExtensions disable: the call names "remove" but "disable" was admitted\./,
    )
    expect(said).toContain(
      'Usage: OmneExtensions {"command": "disable", "params": {id, category, name}}',
    )
  })
})

describe('help 带类别时印出这一类正文的形状，第一层', () => {
  it('印出第一层：有哪些栏、哪些可以不写，更深的按路径再问', async () => {
    const s = bound(world())
    const said = await s.text('help', { name: 'publish', category: 'bundle' })
    expect(said).toContain('Usage: OmneExtensions {"command": "publish"')
    expect(said).toContain('takes:')
    expect(said).toContain('members: …[]')
    expect(said).toContain('title?: text')
    expect(said, '更深的一层不在这一答里，按路径再问').toContain('ask for members to see inside')
    const defaultPublish = await s.text('help', { category: 'bundle' })
    expect(defaultPublish).toContain('Usage: OmneExtensions {"command": "publish"')
    const impactHelp = await s.text('help', { name: 'impact', category: 'bundle' })
    expect(impactHelp).toContain('Usage: OmneExtensions {"command": "impact"')
    const deeper = await s.text('help', { name: 'publish', category: 'bundle/members' })
    expect(deeper).toContain('point: text')
  })

  it('没有声明形状的类别不印这一段，也不编一段', async () => {
    const s = bound(world())
    const said = await s.text('help', { name: 'publish', category: 'kit' })
    expect(said).not.toContain('takes:')
  })
})
