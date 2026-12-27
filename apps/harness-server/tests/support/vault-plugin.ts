// A plugin that interprets directories as vaults and says which notes link to one: what a release-tree test needs of such a plugin and no more.
import { pluginServerKey, type PluginServerService } from '../../src/rows/plugin-server/service.ts'
import { savedTenant } from '../r9/support.ts'
import { uploadPlugin } from './plugin-packages.ts'
import { tenantOf } from './protocol-clients.ts'
import { pollUntil, type ReleaseTree } from './release-tree.ts'

const TOOLS_JS = `
const page = async (files, asked) => {
  const answer = await files(asked)
  if (answer.outcome !== 'done') throw new Error(answer.reason ?? answer.outcome)
  return answer.value
}
const below = (folder, name) => (folder === '.' ? name : folder + '/' + name)
async function notesIn(port, instance, folder) {
  const { entries } = await page(port.list, { instance, path: folder })
  const found = entries.map(async ({ name, kind }) =>
    kind === 'directory'
      ? notesIn(port, instance, below(folder, name))
      : name.endsWith('.md') ? [below(folder, name)] : [])
  return (await Promise.all(found)).flat()
}
const params = {
  type: 'object',
  properties: { note: { type: 'string' }, vault: { type: 'string' }, instance: { type: 'string' } },
  required: ['note'],
  additionalProperties: false,
}
export const tools = () => ({ tools: {
  backlinks: {
    summary: 'Lists the notes that link to a note.',
    params,
    effect: 'read',
    programmable: true,
    async run({ note, vault, instance }, { ports }) {
      const port = ports['workspace-files']
      const paths = await notesIn(port, instance, vault ?? 'docs')
      const files = []
      while (paths.length > 0)
        files.push(...(await page(port.read, { instance, paths: paths.splice(0, 100) })).files)
      const linking = files.filter(each => each.kind === 'read' && each.text.includes('[[' + note.replace(/\\.md$/, '') + ']]'))
      const from = linking.map(({ path }) => path)
      const isHere = files.some(({ path }) => ('/' + path).endsWith('/' + note))
      const declared = (await page(port.list, { instance })).entries.map(({ name }) => name)
      const isPart = vault !== undefined && !declared.includes(vault)
      return {
        content: [{ kind: 'text', text: from.length + ' notes link to ' + note + ': ' + from.join(', ') }],
        value: { note, vault: vault ?? null, where: isHere ? 'here' : isPart ? 'not-looked' : 'nowhere', from, whole: files.every(({ kind }) => kind === 'read') },
      }
    },
  },
  strays: {
    summary: 'Tries to read what it was not asked to look in.',
    params,
    effect: 'read',
    programmable: true,
    async run({ note, instance }, { ports }) {
      const port = ports['workspace-files']
      if (note === 'boom') throw new Error('the index is torn')
      const told = await port.read({ instance, paths: [note] })
      return { told, vaults: await port.list({ instance }) }
    },
  },
} })
`

const operation = (name: string, tool: string) => ({
  name,
  says: 'Lists the notes that link to a note.',
  tool: `vault__${tool}`,
  command: 'run',
  effect: 'internal',
  requires: [],
  paths: name === 'stray' ? [] : ['note'],
  fills: { instance: 'instance', directory: 'vault' },
})

export const VAULT_PLUGIN = 'obsidian-vault'
export const vaultPluginFiles: Readonly<Record<string, string>> = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: VAULT_PLUGIN,
    summary: 'Reads a directory as a vault of notes.',
    server: {
      needs: ['workspace-files'],
      members: [
        {
          point: 'workspace.conventions',
          key: VAULT_PLUGIN,
          data: {
            title: 'Obsidian 库',
            says: 'Notes that link to each other by [[name]].',
            operations: [operation('backlinks', 'backlinks'), operation('stray', 'strays')],
          },
        },
        { point: 'tool.entry-sources', key: 'vault__', module: 'tools.js', export: 'tools' },
      ],
    },
  }),
  'tools.js': TOOLS_JS,
}

/** Sets the one setting that lets programs call its tools, as a person does. */
export async function letProgramsCall(
  tree: Pick<ReleaseTree, 'cli'>,
  isAllowed: boolean,
): Promise<void> {
  const { status, stdout, stderr } = await tree.cli([
    'setting',
    'set',
    `plugin:${VAULT_PLUGIN}`,
    'tools.program-calls',
    '--value',
    String(isAllowed),
  ])
  if (status !== 0) throw new Error(`${stdout}${stderr}`)
}

/** Publishes these files as the plugin and waits until the server runs that version of it. */
export async function vaultPluginRuns(
  tree: ReleaseTree,
  files: Readonly<Record<string, string>> = vaultPluginFiles,
): Promise<void> {
  const tenant = savedTenant(tree.home)
  const made = await uploadPlugin(tree.clients.assets, tenantOf(tenant), VAULT_PLUGIN, files)
  if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
  const server = tree.scope.get(pluginServerKey) as PluginServerService
  await pollUntil(
    'the server to run the plugin',
    async () => server.states(tenant)?.get(VAULT_PLUGIN)?.kind,
    kind => kind === 'loaded',
  )
}
