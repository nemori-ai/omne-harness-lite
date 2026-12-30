import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/plugin-host-local')

it('the root entry exports the two categories, each with its contract and its point, the loading on the server and its two points, the judgment of a category and the reading of the data a member gives, the guest code as the host calls it, the plugins the deployment keeps in stock, and the skills it brings with the release', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EXEMPLARS_POINT',
    'GUEST_FORMS_POINT',
    'OFFICIAL_SKILLS',
    'PLUGIN_CATEGORY',
    'PLUGIN_PACKAGE_LIMITS',
    'PORTS_POINT',
    'SERVER_RUNTIME',
    'SKIN_CATEGORY',
    'STOCK_POINT',
    'createFailureBook',
    'createKeptContents',
    'createServerSide',
    'createStrikes',
    'dataBody',
    'entryName',
    'exemplarsContract',
    'guestEntry',
    'guestFormsContract',
    'heldPlugin',
    'heldPlugins',
    'hosted',
    'installStocked',
    'listedPlugins',
    'memberItemId',
    'memberSettingItems',
    'noMemberOf',
    'oauthClientItems',
    'oauthClientsOf',
    'placedData',
    'placesServerMember',
    'pluginBodyContract',
    'pluginCategoryDisplay',
    'pluginEffect',
    'pluginImpact',
    'pluginManifestOf',
    'pluginPlacement',
    'pluginPluginsPoint',
    'portsContract',
    'readHeldPart',
    'serverAsks',
    'serverInstall',
    'skinBodyContract',
    'skinCategoryDisplay',
    'skinSkinsPoint',
    'stockContract',
    'stockEntry',
    'stockFault',
    'stockOf',
    'stockStanding',
    'stockedAt',
    'targetOf',
  ])
})

it('each skill it brings with the release is a package of its own: a SKILL.md that names it, in a directory the package publishes', async () => {
  const { OFFICIAL_SKILLS } = rootEntry
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual([
    'skin-authoring',
    'extending-the-app',
    'connect-service',
    'widget-authoring',
  ])
  for (const skill of OFFICIAL_SKILLS) {
    const text = await readFile(join(skill.directory, 'SKILL.md'), 'utf8')
    expect(text).toMatch(new RegExp(`^---\\nname: ${skill.name}\\ndescription: .+\\n---\\n`, 'u'))
  }
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { files: string[] }
  expect(manifest.files).toContain('skills')
})

it('the handbook says a page is drawn before its protocol may be there, to ask again on unavailable and then why, and to see it work before saying done', async () => {
  const { OFFICIAL_SKILLS } = rootEntry
  const handbook = OFFICIAL_SKILLS.find(skill => skill.name === 'extending-the-app')
  const text = await readFile(join(handbook?.directory ?? '', 'SKILL.md'), 'utf8')
  expect(text).toContain(
    "Until then a call answers `{ outcome: 'unavailable' }`: ask again after a short wait.",
  )
  expect(text).toContain('ask `shell.standing("<protocol>/v<major>")` why')
  expect(text).toContain('See it work before you say it is done.')
  expect(text).toContain('make that thing happen first')
})
