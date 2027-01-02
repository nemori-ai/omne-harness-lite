import { describe, expect, it } from 'vitest'
import {
  createCategoryPoint,
  digestBytes,
  type BodyContract,
  type CategoryPoint,
  type JsonValue,
  type PackageReader,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { misfit } from '@omne-harness/shape'
import {
  PLUGIN_CATEGORY,
  memberItemId,
  memberSettingItems,
  placedData,
  pluginBodyContract,
  pluginCategoryDisplay,
  pluginPluginsPoint,
  skinBodyContract,
} from '@omne-harness/plugin-host-local'

const encoder = new TextEncoder()
const LIMITS = { files: 16, fileBytes: 4096, totalBytes: 16_384 }

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  return {
    manifest: async () =>
      succeed({
        entries: Object.entries(files).map(([path, text]) => ({
          path,
          bytes: encoder.encode(text).length,
          digest: digestBytes(encoder.encode(text)),
        })),
      }),
    open: async path =>
      files[path] === undefined ? fail('entry-not-found') : succeed(encoder.encode(files[path])),
  }
}

const field = (body: unknown, key: string): JsonValue | undefined => {
  const tree = body as JsonValue
  return tree.kind === 'object' ? tree.entries.find(entry => entry.key === key)?.value : undefined
}

const base = (category: string): Omit<BodyContract, 'judge'> => ({
  category,
  schema: { kind: 'null' },
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
})

function world(official?: (host: string) => boolean) {
  const seen: string[][] = []
  const judged: unknown[] = []
  const categories = createCategoryPoint()
  const display = { title: 't', summary: 's' }
  categories.contribute({
    point: 'skill.skills',
    display,
    contract: {
      ...base('skill'),
      judge: (_, context) => (judged.push(context), { ok: true }),
      layout: {
        namespace: 'skills',
        limits: LIMITS,
        async inspect(pkg) {
          const listed = await pkg.manifest()
          if (!('ok' in listed)) return fail({ kind: 'source-failed', failure: listed.failure })
          const paths = listed.ok.entries.map(entry => entry.path)
          seen.push(paths)
          return paths.includes('SKILL.md')
            ? succeed({ kind: 'object', entries: [] })
            : fail({ kind: 'invalid-package', reason: 'no-skill-md' })
        },
      },
    },
  })
  categories.contribute({
    point: 'media.converters',
    display,
    contract: {
      ...base('converter'),
      judge: (body, context) => {
        judged.push(context)
        return field(body, 'kind')?.kind === 'string'
          ? { ok: true }
          : { ok: false, rejected: 'no-kind' }
      },
    },
  })
  categories.contribute({
    point: 'tool.tools',
    display,
    generalCreation: 'closed',
    contract: { ...base('tool'), judge: () => ({ ok: true }) },
  })
  const contract = pluginBodyContract(categories, official)
  categories.contribute({
    point: pluginPluginsPoint.name,
    display: pluginCategoryDisplay,
    contract,
  })
  return { categories, contract, seen, judged }
}

type Sides = Readonly<{ client?: readonly unknown[]; server?: readonly unknown[] }>

const manifest = (sides: Sides, name = 'tidy'): string =>
  JSON.stringify({
    schema: 1,
    name,
    summary: 'Keeps things tidy.',
    ...(sides.client !== undefined && { client: { members: sides.client } }),
    ...(sides.server !== undefined && { server: { members: sides.server } }),
  })

const SKILL = { point: 'skill.skills', key: 'tidy-up', directory: 'skills/tidy-up' }
const CONVERTER = { point: 'media.converters', key: 'pdf', data: { kind: 'pdf' } }
const TOKENS = { point: 'shell.tokens', key: 'accent', data: { '--omne-accent': '#0a7a4a' } }

const GOOD = {
  'plugin.json': manifest({ client: [TOKENS], server: [SKILL, CONVERTER] }),
  'skills/tidy-up/SKILL.md': 'tidy',
  'skills/tidy-up/scripts/run.sh': 'run',
}

async function inspect(
  files: Readonly<Record<string, string>>,
  over: (categories: CategoryPoint) => void = () => undefined,
) {
  const made = world()
  over(made.categories)
  return { ...made, answer: await made.contract.layout!.inspect(packageOf(files)) }
}

const settingItem = (id: string, more: object) => ({
  id,
  groupId: 'own',
  category: 'placement-identity',
  presentation: { title: id, description: 'd', impact: 'i', clear: 'c', adoption: 'next-read' },
  valueSchema: { type: 'string' },
  default: { kind: 'absent' },
  merge: 'override',
  sensitivity: 'ordinary',
  ...more,
})

const rejected = (reason: string) => fail({ kind: 'invalid-package', reason })

describe('the category', () => {
  it('is a directory category named plugin, with its own point', () => {
    const { categories } = world()
    expect(PLUGIN_CATEGORY).toBe('plugin')
    expect(categories.describe('plugin', null)).toMatchObject({
      creation: 'directory',
      point: 'plugin.plugins',
    })
  })
})

describe('inspecting a package', () => {
  it('accepts a package whose members each fit their category, and gives the manifest as its body', async () => {
    const { answer } = await inspect(GOOD)
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    expect(field(answer.ok, 'name')).toEqual({ kind: 'string', value: 'tidy' })
    expect(field(answer.ok, 'server')?.kind).toBe('object')
  })

  it('shows the category of a directory member that directory and no other file', async () => {
    const { seen } = await inspect(GOOD)
    expect(seen).toEqual([['SKILL.md', 'scripts/run.sh']])
  })

  it('tells each category the key of the member as the name of what it judges', async () => {
    const { judged } = await inspect(GOOD)
    expect(judged).toEqual([
      expect.objectContaining({ capabilityName: 'tidy-up' }),
      { capabilityName: 'pdf' },
    ])
  })

  it('accepts an image that begins as its name says, and rejects one that only bears the name, naming the file', async () => {
    const drawn = { ...GOOD, 'art/mark.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }
    expect('ok' in (await inspect(drawn)).answer).toBe(true)
    const { answer } = await inspect({ ...GOOD, 'art/sea.png': '<html><script>1</script></html>' })
    expect(answer).toEqual(rejected('the file art/sea.png is not the image its name says'))
  })

  it('accepts a module that begins with the mark, and rejects one that only bears the name, naming the file', async () => {
    // The mark every WebAssembly module begins with, as text: a NUL and "asm".
    const marked = { ...GOOD, 'kernel.wasm': '\u0000asm\u0001\u0000\u0000\u0000' }
    expect('ok' in (await inspect(marked)).answer).toBe(true)
    const { answer } = await inspect({ ...GOOD, 'kernel.wasm': '(module (func))' })
    expect(answer).toEqual(rejected('the file kernel.wasm is not the module its name says'))
  })

  it('a module that cannot be read now is the source failing, not a package refused', async () => {
    const made = world()
    const pkg = packageOf({ ...GOOD, 'kernel.wasm': '\u0000asm\u0001\u0000\u0000\u0000' })
    const answer = await made.contract.layout!.inspect({
      manifest: pkg.manifest,
      open: async (path, digest) =>
        path === 'kernel.wasm' ? fail('unavailable') : pkg.open(path, digest),
    })
    expect(answer).toEqual(fail({ kind: 'source-failed', failure: 'unavailable' }))
  })

  it('an image that cannot be read now is the source failing, not a package refused', async () => {
    const made = world()
    const pkg = packageOf({ ...GOOD, 'art/mark.svg': '<svg/>' })
    const answer = await made.contract.layout!.inspect({
      manifest: pkg.manifest,
      open: async (path, digest) =>
        path === 'art/mark.svg' ? fail('unavailable') : pkg.open(path, digest),
    })
    expect(answer).toEqual(fail({ kind: 'source-failed', failure: 'unavailable' }))
  })

  it('opens only the files named as images: a file of another kind that cannot be read now does not stop it', async () => {
    const made = world()
    const pkg = packageOf({ ...GOOD, 'art/mark.svg': '<svg/>', 'notes.json': '{}' })
    const answer = await made.contract.layout!.inspect({
      manifest: pkg.manifest,
      open: async (path, digest) =>
        path === 'notes.json' ? fail('unavailable') : pkg.open(path, digest),
    })
    expect('ok' in answer).toBe(true)
  })

  it('rejects a package without a manifest', async () => {
    const { answer } = await inspect({ 'main.js': '' })
    expect(answer).toEqual(rejected('manifest-missing: the package has no plugin.json'))
  })

  it('rejects a manifest that is not JSON with a code, naming the file and the line it broke on', async () => {
    const broken = '{\n  "schema": 1,\n  "name": "tidy"\n  "summary": "x"\n}\n'
    expect((await inspect({ 'plugin.json': broken })).answer).toEqual(
      rejected('not-json: plugin.json line 4'),
    )
  })

  it('rejects a manifest that cannot be read, with what is wrong with it', async () => {
    const { answer } = await inspect({ 'plugin.json': '{"schema":1,"name":"Tidy"}' })
    expect(answer).toEqual(
      rejected('the name "Tidy" is not lower-case letters, digits and hyphens'),
    )
  })

  it('rejects a member whose file is not in the package, naming the member', async () => {
    const member = { point: 'notes.card', key: 'todo', module: 'card.js', export: 'card' }
    const { answer } = await inspect({ 'plugin.json': manifest({ client: [member] }) })
    expect(answer).toEqual(rejected('client.members[0]: the file card.js is not in the package'))
  })

  it('rejects a directory member its category rejects, with the member and what the category said', async () => {
    const { answer } = await inspect({
      'plugin.json': manifest({ server: [CONVERTER, SKILL] }),
      'skills/tidy-up/notes.md': 'no entry file',
    })
    expect(answer).toEqual(
      rejected('server.members[1] (skill.skills, tidy-up): the category skill says no-skill-md'),
    )
  })

  it('rejects a data member its category rejects, with the member and what the category said', async () => {
    const unfit = { ...CONVERTER, data: { sort: 'pdf' } }
    const { answer } = await inspect({ 'plugin.json': manifest({ server: [unfit] }) })
    expect(answer).toEqual(
      rejected('server.members[0] (media.converters, pdf): the category converter says no-kind'),
    )
  })

  it('rejects a member of a category the general entry does not create', async () => {
    const tool = { point: 'tool.tools', key: 'Web', data: {} }
    const { answer } = await inspect({ 'plugin.json': manifest({ server: [tool] }) })
    expect(answer).toEqual(
      rejected(
        'server.members[0] (tool.tools, Web): the category tool is not created through the general entry',
      ),
    )
  })

  it('rejects a data member of a category that takes a directory', async () => {
    const member = { point: 'skill.skills', key: 'tidy-up', data: {} }
    const { answer } = await inspect({ 'plugin.json': manifest({ server: [member] }) })
    expect(answer).toEqual(
      rejected('server.members[0] (skill.skills, tidy-up): the category skill takes a directory'),
    )
  })

  it('rejects a directory member of a category that takes data', async () => {
    const member = { point: 'media.converters', key: 'pdf', directory: 'skills/tidy-up' }
    const { answer } = await inspect({ ...GOOD, 'plugin.json': manifest({ server: [member] }) })
    expect(answer).toEqual(
      rejected('server.members[0] (media.converters, pdf): the category converter takes data'),
    )
  })

  it('rejects a member of a category written on the client side: the points of categories are on the server', async () => {
    const { answer } = await inspect({ ...GOOD, 'plugin.json': manifest({ client: [SKILL] }) })
    expect(answer).toEqual(
      rejected(
        'client.members[0] (skill.skills, tidy-up): the point of the category skill is on the server; write the member on the server side',
      ),
    )
  })

  it('rejects a plugin inside a plugin', async () => {
    const inner = { point: 'plugin.plugins', key: 'inner', directory: 'skills/tidy-up' }
    const { answer } = await inspect({ ...GOOD, 'plugin.json': manifest({ server: [inner] }) })
    expect(answer).toEqual(
      rejected('server.members[0] (plugin.plugins, inner): a plugin does not hold a plugin'),
    )
  })

  it('does not judge a member of a point that is the point of no category', async () => {
    const odd = { point: 'notes.card', key: 'todo', data: { anything: [1, null] } }
    const { answer, judged } = await inspect({ 'plugin.json': manifest({ client: [odd] }) })
    expect('ok' in answer).toBe(true)
    expect(judged).toEqual([])
  })

  it('says the basis is not available when the category of a member is in conflict', async () => {
    const { answer } = await inspect(GOOD, categories =>
      categories.contribute({
        point: 'skill.skills',
        display: { title: 't', summary: 's' },
        contract: { ...base('other'), judge: () => ({ ok: true }) },
      }),
    )
    expect(answer).toEqual(fail({ kind: 'source-failed', failure: 'unavailable' }))
  })

  it('says the source failed when the package cannot be listed', async () => {
    const { contract } = world()
    const answer = await contract.layout!.inspect({
      manifest: async () => fail('unavailable'),
      open: async () => fail('unavailable'),
    })
    expect(answer).toEqual(fail({ kind: 'source-failed', failure: 'unavailable' }))
  })
})

describe('what a body puts at a point as data', () => {
  it('reads the data members of the server side at one point, as the manifest wrote them, with the name', async () => {
    const { answer } = await inspect({
      'plugin.json': manifest({
        server: [
          { point: 'media.converters', key: 'pdf', data: { kind: 'pdf' } },
          { point: 'mcp.endpoints', key: 'docs', data: { name: 'docs' } },
          { point: 'notes.makers', key: 'zip', module: 'zip.js', export: 'make' },
        ],
      }),
      'zip.js': 'export const make = () => ({})',
    })
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    expect(placedData(answer.ok, 'media.converters')).toEqual({
      name: 'tidy',
      items: [{ key: 'pdf', data: { kind: 'pdf' } }],
    })
    expect(placedData(answer.ok, 'nowhere')).toEqual({ name: 'tidy', items: [] })
    const client = await inspect({ 'plugin.json': manifest({ client: [TOKENS] }) })
    if (!('ok' in client.answer)) throw new Error(JSON.stringify(client.answer))
    expect(placedData(client.answer.ok, 'media.converters')).toEqual({ name: 'tidy', items: [] })
    expect(placedData({ kind: 'string', value: 'x' }, 'media.converters')).toBeUndefined()
  })
})

describe('judging a body', () => {
  async function bodyOf(name = 'tidy'): Promise<JsonValue> {
    const { answer } = await inspect({ 'plugin.json': manifest({ client: [TOKENS] }, name) })
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    return answer.ok
  }

  it('accepts the body its layout gave, under the name the manifest writes', async () => {
    const { contract } = world()
    expect(contract.judge(await bodyOf(), { capabilityName: 'tidy' })).toEqual({ ok: true })
    expect(contract.judge(await bodyOf())).toEqual({ ok: true })
  })

  it('rejects a body published under another name than its manifest writes', async () => {
    const { contract } = world()
    expect(contract.judge(await bodyOf(), { capabilityName: 'other' })).toEqual({
      ok: false,
      rejected: 'name-mismatch: the manifest names tidy; it is published as other',
    })
  })

  it.each([[null], ['text'], [{ kind: 'object', entries: [] }]])(
    'rejects %j: it is not a manifest',
    body => {
      const { contract } = world()
      expect(contract.judge(body)).toMatchObject({ ok: false })
    },
  )

  it('sums a body up with the name and summary its manifest writes (UR-0598)', async () => {
    const { contract } = world()
    expect(await contract.summarize?.(await bodyOf())).toEqual({
      title: 'tidy',
      description: 'Keeps things tidy.',
      facts: [],
    })
  })

  it('declares nothing and refers to nothing', async () => {
    const { contract } = world()
    const body = await bodyOf()
    expect(contract.deriveDeclarations(body)).toEqual({ entries: [] })
    expect(contract.references(body)).toEqual([])
  })
})

describe('an optional member', () => {
  const PIECE = { point: 'drawing.pieces', key: 'weather', data: {}, optional: true }
  const ON_APP = {
    point: 'skill.skills',
    key: 'tidy-up',
    directory: 'skills/tidy-up',
    optional: true,
  }
  const official = (host: string) => host === 'skill' || host === 'dynamis'

  it('fits the shape of the body a manifest is published as', () => {
    const { contract } = world()
    const body = JSON.parse(manifest({ server: [PIECE] })) as unknown
    expect(misfit(contract.shape!, body)).toBeNull()
    expect(
      misfit(contract.shape!, JSON.parse(manifest({ server: [{ ...PIECE, optional: false }] }))),
    ).not.toBeNull()
  })

  it('is refused on a point of the application when the host says which hosts are; without that it is judged when loaded', async () => {
    const files = { ...GOOD, 'plugin.json': manifest({ server: [ON_APP, PIECE] }) }
    const made = world(official)
    expect(await made.contract.layout!.inspect(packageOf(files))).toEqual(
      rejected(
        'server.members[0] (skill.skills, tidy-up): optional is for a point another plugin declares; skill.skills is a point of the application',
      ),
    )
    const body = await world().contract.layout!.inspect(packageOf(files))
    if (!('ok' in body)) throw new Error(JSON.stringify(body))
    expect(made.contract.judge(body.ok)).toMatchObject({ ok: false })
    expect(world().contract.judge(body.ok)).toEqual({ ok: true })
  })

  it('on a point of another plugin is published', async () => {
    const { contract } = world(official)
    const answer = await contract.layout!.inspect(
      packageOf({ 'plugin.json': manifest({ server: [PIECE] }) }),
    )
    expect('ok' in answer).toBe(true)
  })
})

describe('the settings of a plugin', () => {
  const TOKEN = { name: 'token', title: 'API token', header: 'authorization', format: 'Bearer {}' }
  const KEY = { name: 'key', title: 'Key of the feed', query: 'key', format: '{}' }
  async function settingsOf(outbound: unknown) {
    const { contract } = world()
    const text = JSON.stringify({
      schema: 1,
      name: 'feeds',
      summary: 'Reads feeds.',
      server: { members: [], ...(outbound !== undefined && { outbound }) },
    })
    const answer = await contract.layout!.inspect(packageOf({ 'plugin.json': text }))
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    return contract.settings?.(answer.ok)
  }
  const item = (id: string, title: string, place: string) => ({
    id,
    groupId: 'credentials',
    category: 'placement-identity',
    presentation: {
      title,
      description: `这份 plugin 向外发请求时带的凭据，放进${place}。`,
      impact: '下一次请求带上新值；没有设时带这份凭据的请求被拒。',
      clear: '这一层不再提供这份凭据。',
      adoption: 'next-read',
    },
    valueSchema: { type: 'string', minLength: 1 },
    default: { kind: 'absent' },
    merge: 'override',
    sensitivity: 'secret',
  })

  it('are one secret item for each credential the manifest declares to reach out with', async () => {
    const content = {
      providerId: 'plugin.outbound',
      definitionId: 'feeds',
      groups: [
        {
          id: 'credentials',
          parentId: null,
          title: '凭据',
          description: 'plugin feeds 向外发请求时由宿主放进请求的凭据。',
          order: 0,
        },
      ],
      items: [
        item('token', 'API token', '请求头 authorization'),
        item('key', 'Key of the feed', '网址参数 key'),
      ],
    }
    const version = digestBytes(encoder.encode(JSON.stringify(content)))
    expect(await settingsOf({ hosts: ['x.io'], credentials: [TOKEN, KEY] })).toEqual({
      ...content,
      version,
    })
  })

  it('take in what the category of a data member keeps secret for it, under the member, and hand out every item of the member for whoever governs it', async () => {
    const { categories, contract } = world()
    const asked: unknown[] = []
    categories.contribute({
      point: 'x.endpoints',
      display: { title: 't', summary: 's' },
      contract: {
        ...base('endpoint'),
        judge: () => ({ ok: true }),
        settings: (body, context) => {
          asked.push(context)
          const keyed = field(body, 'auth')?.kind === 'string'
          return {
            providerId: 'x',
            definitionId: 'y',
            version: 'v',
            groups: [],
            items: [
              settingItem('target', {}),
              ...(keyed ? [settingItem('credential', { sensitivity: 'secret' })] : []),
              settingItem('invoke', { category: 'governance' }),
            ],
          } as never
        },
      },
    })
    const member = (key: string, data: object) => ({ point: 'x.endpoints', key, data })
    const text = JSON.stringify({
      schema: 1,
      name: 'platform',
      summary: 'A platform.',
      server: {
        members: [
          member('mail', { auth: 'static' }),
          member('docs', {}),
          { point: 'media.converters', key: 'plain', data: { kind: 'text' } },
        ],
        outbound: { hosts: ['x.io'], credentials: [TOKEN] },
      },
    })
    const answer = await contract.layout!.inspect(packageOf({ 'plugin.json': text }))
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    const all = await memberSettingItems(categories, answer.ok)
    expect(all.map(each => [each.category, each.key, each.item.id])).toEqual([
      ['endpoint', 'mail', 'target'],
      ['endpoint', 'mail', 'credential'],
      ['endpoint', 'mail', 'invoke'],
      ['endpoint', 'docs', 'target'],
      ['endpoint', 'docs', 'invoke'],
    ])
    expect(asked).toEqual([{ capabilityName: 'mail' }, { capabilityName: 'docs' }])
    const settings = await contract.settings?.(answer.ok)
    expect(settings?.groups.map(group => [group.id, group.title, group.order])).toEqual([
      ['credentials', '凭据', 0],
      ['endpoint:mail', 'mail', 1],
    ])
    expect(
      settings?.items.map(each => [
        each.id,
        each.groupId,
        each.presentation.title,
        each.sensitivity,
      ]),
    ).toEqual([
      ['token', 'credentials', 'API token', 'secret'],
      ['endpoint-mail-credential', 'endpoint:mail', 'mail：credential', 'secret'],
    ])
    expect(memberItemId('endpoint', 'mail', 'credential')).toBe('endpoint-mail-credential')
    // A key a gate id cannot hold is stood for by a digest of it: the same each time, the category and the item still readable.
    const odd = memberItemId('endpoint', 'Team_Mail', 'invoke')
    expect(odd).toMatch(/^endpoint-x[0-9a-f]{32}-invoke$/u)
    expect(memberItemId('endpoint', 'Team_Mail', 'invoke')).toBe(odd)
    expect(memberItemId('endpoint', 'Team_Mail', 'credential')).toBe(
      odd.replace(/invoke$/u, 'credential'),
    )
    expect(memberItemId('endpoint', 'team_mail', 'invoke')).not.toBe(odd)
    expect(memberItemId('mcp', 'x'.repeat(40), 'invoke')).toMatch(/^mcp-x[0-9a-f]{32}-invoke$/u)
    // Two pairs that read alike with hyphens between them are two items.
    expect(memberItemId('mcp', 'a', 'b-invoke')).toMatch(/^mcp-x[0-9a-f]{32}-b-invoke$/u)
    expect(memberItemId('mcp', 'a-b', 'invoke')).toBe('mcp-a-b-invoke')
    expect(memberItemId('mcp', '-mail', 'invoke')).toMatch(/^mcp-x[0-9a-f]{32}-invoke$/u)
  })

  it('a member read from a directory has what it asks a person kept beside the manifest, closed, under a name of its own', async () => {
    const { categories, contract } = world()
    const asks = (body: unknown) => field(body, 'asks')?.kind === 'boolean'
    categories.contribute({
      point: 'x.agents',
      display: { title: 't', summary: 's' },
      contract: {
        ...base('agent'),
        judge: () => ({ ok: true }),
        layout: {
          namespace: 'agents',
          limits: LIMITS,
          async inspect(pkg) {
            const listed = await pkg.manifest()
            const asking =
              'ok' in listed && listed.ok.entries.some(({ path }) => path === 'asks.txt')
            const entries = asking
              ? [{ key: 'asks', value: { kind: 'boolean', value: true } as const }]
              : []
            return succeed({ kind: 'object', entries })
          },
        },
        settings: body =>
          ({
            providerId: 'x',
            definitionId: 'y',
            version: 'v',
            groups: [],
            items: [
              settingItem('plain', {}),
              ...(asks(body)
                ? [
                    {
                      ...settingItem('let.one', {}),
                      presentation: { title: 'one', byPerson: true },
                    },
                  ]
                : []),
            ],
          }) as never,
      },
    })
    const member = (key: string) => ({ point: 'x.agents', key, directory: key })
    const files = (keys: readonly string[]) => ({
      'plugin.json': manifest({ server: keys.map(member) }, 'platform'),
      ...Object.fromEntries(keys.map(key => [`${key}/AGENT.md`, 'works'])),
    })
    const quiet = await contract.layout!.inspect(packageOf(files(['quiet'])))
    if (!('ok' in quiet)) throw new Error(JSON.stringify(quiet))
    expect(await contract.settings?.(quiet.ok)).toBe(null)
    const answer = await contract.layout!.inspect(
      packageOf({ ...files(['quiet', 'packer']), 'packer/asks.txt': '' }),
    )
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    expect(contract.judge(answer.ok, { capabilityName: 'platform' })).toEqual({ ok: true })
    expect(misfit(contract.shape!, JSON.parse(writeJsonText(answer.ok)))).toBe(null)
    const settings = await contract.settings?.(answer.ok)
    expect(settings?.items.map(({ id, groupId }) => [id, groupId])).toEqual([
      [memberItemId('agent', 'packer', 'let.one'), 'agent:packer:asks'],
    ])
    expect(settings?.groups.map(({ id, title }) => [id, title])).toEqual([
      ['agent:packer:asks', 'packer'],
    ])
  })

  it('an author cannot write into the manifest what the host keeps beside it', async () => {
    const { contract } = world()
    const forged = { ...JSON.parse(manifest({}, 'platform')), memberAsks: [] }
    const answer = await contract.layout!.inspect(
      packageOf({ 'plugin.json': JSON.stringify(forged) }),
    )
    expect(JSON.stringify(answer)).toContain('memberAsks')
    expect('ok' in answer).toBe(false)
  })

  it('ask a category only for a data member on the server, and take nothing where no category stands at the point, it is unusable, it declares no settings, or it declares none for this member', async () => {
    const { contract } = world()
    const text = manifest({ server: [CONVERTER, SKILL], client: [TOKENS] }, 'platform')
    const files = { 'plugin.json': text, 'skills/tidy-up/SKILL.md': '# tidy' }
    const answer = await contract.layout!.inspect(packageOf(files))
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    const declared = { items: [{ id: 'a' }] }
    const asked: string[] = []
    type Over = Readonly<{ standing?: unknown; found?: unknown }>
    const view = (over: Over) =>
      ({
        atPoint: (point: string) => (asked.push(`at ${point}`), over.standing),
        lookup: (category: string) => (asked.push(`lookup ${category}`), over.found),
      }) as never
    const standing = { category: 'fake' }
    const settings = (given: unknown) => ({ settings: () => given })
    const of = async (over: Over) =>
      (await memberSettingItems(view(over), answer.ok)).map(each => [
        each.category,
        each.key,
        each.item.id,
      ])
    expect(await of({ standing, found: settings(declared) })).toEqual([['fake', 'pdf', 'a']])
    expect(asked).toEqual(['at media.converters', 'lookup fake'])
    asked.length = 0
    expect(await of({ found: settings(declared) })).toEqual([])
    const unusable = { category: '', unusable: 'conflict', detail: 'two say it' }
    expect(await of({ standing: unusable, found: settings(declared) })).toEqual([])
    expect(asked).toEqual(['at media.converters', 'at media.converters'])
    expect(await of({ standing })).toEqual([])
    expect(await of({ standing, found: {} })).toEqual([])
    expect(await of({ standing, found: settings(null) })).toEqual([])
    await expect(
      memberSettingItems(view({ standing }), { kind: 'object', entries: [] }),
    ).rejects.toThrow()
  })

  it('are the secrets of the members alone when the plugin reaches out with no credential: one group for each member, said to be what that member needs', async () => {
    const { categories, contract } = world()
    categories.contribute({
      point: 'x.endpoints',
      display: { title: 't', summary: 's' },
      contract: {
        ...base('endpoint'),
        judge: () => ({ ok: true }),
        settings: () =>
          ({
            providerId: 'x',
            definitionId: 'y',
            version: 'v',
            groups: [],
            items: [
              {
                id: 'credential',
                groupId: 'own',
                presentation: { title: '凭据' },
                sensitivity: 'secret',
              },
            ],
          }) as never,
      },
    })
    const member = (key: string) => ({ point: 'x.endpoints', key, data: {} })
    const text = manifest({ server: [member('mail'), member('docs')] }, 'platform')
    const answer = await contract.layout!.inspect(packageOf({ 'plugin.json': text }))
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    const settings = await contract.settings?.(answer.ok)
    expect(settings?.groups).toEqual([
      {
        id: 'endpoint:mail',
        parentId: null,
        title: 'mail',
        description: '这份 plugin 带来的 mail（endpoint）要的秘密。',
        order: 1,
      },
      {
        id: 'endpoint:docs',
        parentId: null,
        title: 'docs',
        description: '这份 plugin 带来的 docs（endpoint）要的秘密。',
        order: 2,
      },
    ])
    expect(settings?.items.map(each => [each.id, each.groupId, each.presentation.title])).toEqual([
      ['endpoint-mail-credential', 'endpoint:mail', 'mail：凭据'],
      ['endpoint-docs-credential', 'endpoint:docs', 'docs：凭据'],
    ])
  })

  it('are none without a credential, and a skin declares none', async () => {
    expect(await settingsOf(undefined)).toBeNull()
    expect(await settingsOf({ hosts: ['x.io'] })).toBeNull()
    expect(await settingsOf({ hosts: ['x.io'], credentials: [] })).toBeNull()
    expect(skinBodyContract(createCategoryPoint()).settings).toBeUndefined()
  })
})

describe('I-8：预检只读，不运行包里的任何代码', () => {
  it('a package whose code would throw the moment it ran is still inspected', async () => {
    const throwing = {
      ...GOOD,
      'boom.js': 'throw new Error("this module must never be imported by a preflight")\n',
    }
    const { answer } = await inspect(throwing)
    expect('ok' in answer, JSON.stringify(answer)).toBe(true)
  })

  it('a member whose module is not in the package is refused by name, without loading anything', async () => {
    const missing = {
      'plugin.json': manifest({
        client: [TOKENS],
        server: [{ point: 'notes.board', key: 'pins', module: 'nowhere.js', export: 'pins' }],
      }),
      'skills/tidy-up/SKILL.md': 'tidy',
    }
    const { answer } = await inspect(missing)
    expect('ok' in answer).toBe(false)
    expect(JSON.stringify(answer)).toContain('nowhere.js')
  })
})
