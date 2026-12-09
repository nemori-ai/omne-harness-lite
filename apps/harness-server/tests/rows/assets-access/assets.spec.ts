import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import { tenantAssetsKey } from '../../../src/rows/tenant-assets/service.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { until } from '../../support/listening.ts'
import { tenantOf, type ProtocolClients } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

type Assets = ProtocolClients['assets']

const SKILL = `---
name: review
description: Reviews a change before it is merged.
---

# Review

Read the change, then say what is wrong with it.
`

function foreignTenant(tenant: string): string {
  const parsed = JSON.parse(tenant) as { organization: string; account: string }
  const last = parsed.account.at(-1) === 'a' ? 'b' : 'a'
  return JSON.stringify({ ...parsed, account: `${parsed.account.slice(0, -1)}${last}` })
}

const REVIEW = { category: 'skill', name: 'review', path: 'SKILL.md' } as const

async function upload(
  assets: Assets,
  tenant: TenantId,
  operation: string,
  text: string,
  { category, name, path }: Readonly<{ category: string; name: string; path: string }> = REVIEW,
) {
  const bytes = new TextEncoder().encode(text)
  const begun = await assets['begin-asset-upload']({
    tenant,
    operation,
    category,
    name,
    manifest: [{ path, bytes: bytes.length }],
  })
  if (begun.outcome !== 'succeeded') throw new Error(`begin: ${begun.outcome}`)
  const part = Math.min(begun.body.partBytes, 40)
  let offset = 0
  while (offset < bytes.length) {
    const sent = await assets['append-asset-upload']({
      tenant,
      upload: operation,
      path,
      offset,
      bytes: bytes.subarray(offset, offset + part),
    })
    if (sent.outcome !== 'succeeded') throw new Error(`append: ${sent.outcome}`)
    offset = sent.body.received
  }
  return assets['commit-asset-upload']({ tenant, upload: operation })
}

describe('assets/v1 asset operations on the release tree', () => {
  it(
    'a login uploads a Skill in parts, sees it, disables, enables and removes it, makes the name again as a new holding; an observer follows; another tenant is denied',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await settledSession(tree, 'hello')
        const assets = tree.clients.assets
        const tenantText = savedTenant(tree.home)
        const tenant = tenantOf(tenantText)

        const categories = await assets['list-categories']({ after: null, limit: 100 })
        if (categories.outcome !== 'succeeded') throw new Error(categories.outcome)
        expect(categories.body.items.map(item => [item.category, item.creation])).toEqual([
          ['AgentDefinition', 'directory'],
          ['LoopDefinition', 'directory'],
          ['WorkflowDefinition', 'directory'],
          ['converter', 'data'],
          ['loop-extension', 'directory'],
          ['mcp', 'data'],
          ['model-provider', 'none'],
          ['plugin', 'directory'],
          ['prompt', 'directory'],
          ['skill', 'directory'],
          ['skin', 'directory'],
          ['tool', 'directory'],
          ['web-search', 'data'],
        ])
        expect(await assets['describe-category']({ category: 'skill' })).toMatchObject({
          outcome: 'succeeded',
          body: { creation: { kind: 'directory' } },
        })
        expect(
          await assets['create-asset']({
            tenant,
            operation: 'make-provider',
            category: 'model-provider',
            name: 'mine',
            body: { kind: 'null' },
          }),
        ).toEqual({ outcome: 'invalid', body: { reason: 'creation-closed' } })
        // A tool is made from a directory: a body alone is refused, and says so.
        expect(
          await assets['create-asset']({
            tenant,
            operation: 'make-tool',
            category: 'tool',
            name: 'shell',
            body: { kind: 'null' },
          }),
        ).toEqual({ outcome: 'invalid', body: { reason: 'a-directory-category' } })

        const controller = new AbortController()
        const frames: unknown[] = []
        const stream = assets.observe['observe-assets']({ tenant }, { signal: controller.signal })
        const pumping = (async () => {
          for (;;) {
            const next = await stream.next()
            if (next.done === true) return next.value
            frames.push(next.value)
          }
        })()
        try {
          await until(() => frames.length >= 1, 'the first frame', 10_000)

          const made = await upload(assets, tenant, 'up-1', SKILL)
          if (made.outcome !== 'succeeded') throw new Error(`commit: ${made.outcome}`)
          expect(made.body.changed).toBe(true)
          await until(() => frames.length >= 2, 'a frame after the commit', 10_000)

          const listed = await assets['list-assets']({
            tenant,
            category: 'skill',
            after: null,
            limit: 10,
          })
          expect(listed).toMatchObject({
            outcome: 'succeeded',
            body: {
              items: [
                {
                  name: 'extending-the-app',
                  holding: 'official/skill/extending-the-app',
                  origin: 'official',
                  enabled: true,
                },
                {
                  name: 'skill-authoring',
                  holding: 'official/skill/skill-authoring',
                  origin: 'official',
                  enabled: true,
                },
                {
                  name: 'skin-authoring',
                  holding: 'official/skill/skin-authoring',
                  origin: 'official',
                  enabled: true,
                },
                {
                  name: 'review',
                  holding: made.body.holding,
                  origin: 'customized',
                  enabled: true,
                  summary: {
                    title: 'review',
                    description: 'Reviews a change before it is merged.',
                  },
                },
              ],
              next: null,
            },
          })
          expect(
            await assets['describe-asset']({ tenant, category: 'skill', name: 'review' }),
          ).toMatchObject({
            outcome: 'succeeded',
            body: {
              content: {
                kind: 'directory',
                entries: [{ path: 'SKILL.md', bytes: new TextEncoder().encode(SKILL).length }],
              },
              standing: { kind: 'selected' },
            },
          })

          const holding = made.body.holding
          const toggle = (operation: string, enabled: boolean) =>
            assets['set-asset-enabled']({ tenant, operation, holding, enabled })
          expect(await toggle('off-1', false)).toEqual({ outcome: 'succeeded', body: {} })
          expect(
            await assets['describe-asset']({ tenant, category: 'skill', name: 'review' }),
          ).toMatchObject({ body: { standing: { kind: 'filtered', reason: 'disabled' } } })
          expect(await toggle('off-2', false)).toEqual({ outcome: 'no-change', body: {} })
          expect(await toggle('on-1', true)).toEqual({ outcome: 'succeeded', body: {} })
          expect(await assets['remove-asset']({ tenant, operation: 'rm-1', holding })).toEqual({
            outcome: 'succeeded',
            body: {},
          })
          expect(
            await assets['list-assets']({ tenant, category: 'skill', after: null, limit: 10 }),
          ).toMatchObject({
            outcome: 'succeeded',
            body: {
              items: [
                {
                  name: 'extending-the-app',
                  holding: 'official/skill/extending-the-app',
                  origin: 'official',
                  enabled: true,
                },
                {
                  name: 'skill-authoring',
                  holding: 'official/skill/skill-authoring',
                  origin: 'official',
                  enabled: true,
                },
                {
                  name: 'skin-authoring',
                  holding: 'official/skill/skin-authoring',
                  origin: 'official',
                  enabled: true,
                },
              ],
            },
          })
          await until(() => frames.length >= 3, 'a frame after the holding changes', 10_000)

          const again = await upload(assets, tenant, 'up-2', SKILL)
          expect(again).toMatchObject({ outcome: 'succeeded' })
          expect(again.outcome === 'succeeded' && again.body.holding).not.toBe(holding)
          expect(
            await assets['query-asset-operation']({
              tenant,
              operation: 'up-1',
              request: { kind: 'commit-asset-upload' },
            }),
          ).toEqual({ outcome: 'succeeded', body: made.body })
          expect(await toggle('off-old', false)).toEqual({
            outcome: 'not-writable',
            body: { reason: 'removed' },
          })
        } finally {
          controller.abort()
          await pumping
        }

        const foreign = tenantOf(foreignTenant(tenantText))
        const denied = [
          assets['list-assets']({ tenant: foreign, category: 'skill', after: null, limit: 10 }),
          assets['describe-asset']({ tenant: foreign, category: 'skill', name: 'review' }),
          assets['create-asset']({
            tenant: foreign,
            operation: 'f-1',
            category: 'skill',
            name: 'x',
            body: { kind: 'null' },
          }),
          assets['begin-asset-upload']({
            tenant: foreign,
            operation: 'f-2',
            category: 'skill',
            name: 'x',
            manifest: [{ path: 'SKILL.md', bytes: 1 }],
          }),
          assets['append-asset-upload']({
            tenant: foreign,
            upload: 'up-2',
            path: 'SKILL.md',
            offset: 0,
            bytes: new Uint8Array([65]),
          }),
          assets['commit-asset-upload']({ tenant: foreign, upload: 'up-2' }),
          assets['set-asset-enabled']({
            tenant: foreign,
            operation: 'f-3',
            holding: 'held-x',
            enabled: false,
          }),
          assets['remove-asset']({ tenant: foreign, operation: 'f-4', holding: 'held-x' }),
          assets['query-asset-operation']({
            tenant: foreign,
            operation: 'up-1',
            request: { kind: 'commit-asset-upload' },
          }),
        ]
        for (const answer of await Promise.all(denied))
          expect(answer).toEqual({ outcome: 'denied' })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'made again after its removal from the content of an earlier version, a Skill holds that version, not the latest (#1872)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await settledSession(tree, 'hello')
        const assets = tree.clients.assets
        const tenant = tenantOf(savedTenant(tree.home))
        const LATER = `${SKILL}\nThen say what is right with it.\n`
        const first = await upload(assets, tenant, 'v1', SKILL)
        if (first.outcome !== 'succeeded') throw new Error(`v1: ${first.outcome}`)
        const second = await upload(assets, tenant, 'v2', LATER)
        if (second.outcome !== 'succeeded') throw new Error(`v2: ${second.outcome}`)
        const removed = await assets['remove-asset']({
          tenant,
          operation: 'rm',
          holding: second.body.holding,
        })
        expect(removed).toEqual({ outcome: 'succeeded', body: {} })

        const again = await upload(assets, tenant, 'v1-again', SKILL)
        if (again.outcome !== 'succeeded') throw new Error(`again: ${again.outcome}`)
        const { holding } = again.body
        expect(holding).not.toBe(second.body.holding)
        expect(again).toEqual({
          outcome: 'succeeded',
          body: { version: first.body.version, holding, changed: true },
        })
        expect(
          await assets['describe-asset']({ tenant, category: 'skill', name: 'review' }),
        ).toEqual({
          outcome: 'succeeded',
          body: {
            item: {
              category: 'skill',
              name: 'review',
              holding,
              version: first.body.version,
              selection: 'pinned',
              enabled: true,
              origin: 'customized',
              publisher: { kind: 'person' },
              summary: {
                title: 'review',
                description: 'Reviews a change before it is merged.',
                facts: [
                  { name: '文件', text: '1 个' },
                  { name: '依赖', text: '无' },
                ],
              },
            },
            revision: 1,
            content: {
              kind: 'directory',
              entries: [{ path: 'SKILL.md', bytes: new TextEncoder().encode(SKILL).length }],
            },
            standing: { kind: 'selected' },
            settings: false,
          },
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'the omne command creates a Skill from a directory, lists, shows, disables and removes it, and makes it again',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await settledSession(tree, 'hello')
        const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'omne-asset-cli-')))
        const dir = join(cwd, 'review')
        mkdirSync(join(dir, 'notes'), { recursive: true })
        writeFileSync(join(dir, 'SKILL.md'), SKILL)
        writeFileSync(join(dir, 'notes', 'checklist.md'), '- read\n- say\n')
        const omne = (...args: string[]) =>
          runOmne({ args, home: tree.home, server: `http://127.0.0.1:${tree.port}`, cwd })

        const created = await omne('asset', 'create', 'skill:review', '--dir', dir)
        expect(created.status).toBe(0)
        expect(created.result).toMatchObject({ outcome: 'succeeded', body: { changed: true } })

        const listed = await omne('asset', 'list', 'skill')
        expect(listed.status).toBe(0)
        expect(listed.stdout).toMatch(
          /^NAME +ENABLED +ORIGIN +VERSION +TITLE\nconnect-service +yes +official +\S+ +connect-service\nconnect-source +yes +official +\S+ +connect-source\ndrb +yes +official +\S+ +drb\nextending-the-app +yes +official +\S+ +extending-the-app\nskill-authoring +yes +official +\S+ +skill-authoring\nskin-authoring +yes +official +\S+ +skin-authoring\nwatch-and-report +yes +official +\S+ +watch-and-report\nwidget-authoring +yes +official +\S+ +widget-authoring\nreview +yes +customized /,
        )

        const shown = await omne('asset', 'show', 'skill:review')
        expect(shown.stdout).toContain('Files:\n  SKILL.md  ')
        expect(shown.stdout).toContain('  notes/checklist.md  13\n')

        expect((await omne('asset', 'disable', 'skill:review')).result).toMatchObject({
          outcome: 'succeeded',
        })
        expect((await omne('asset', 'show', 'skill:review')).stdout).toContain(
          'In use: no (disabled)',
        )
        const refused = await omne('asset', 'remove', 'skill:review')
        expect(refused.status).toBe(2)
        expect((await omne('asset', 'remove', 'skill:review', '--yes')).status).toBe(0)
        expect((await omne('asset', 'list', 'skill', '--json')).result).toMatchObject({
          body: {
            items: [
              {
                name: 'connect-service',
                holding: 'official/skill/connect-service',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'connect-source',
                holding: 'official/skill/connect-source',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'drb',
                holding: 'official/skill/drb',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'extending-the-app',
                holding: 'official/skill/extending-the-app',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'skill-authoring',
                holding: 'official/skill/skill-authoring',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'skin-authoring',
                holding: 'official/skill/skin-authoring',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'watch-and-report',
                holding: 'official/skill/watch-and-report',
                origin: 'official',
                enabled: true,
              },
              {
                name: 'widget-authoring',
                holding: 'official/skill/widget-authoring',
                origin: 'official',
                enabled: true,
              },
            ],
          },
        })
        expect((await omne('asset', 'create', 'skill:review', '--dir', dir)).status).toBe(0)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a tenant whose first request is a write publishes at once; a name the deployment holds irreplaceably is refused on every path and nothing is held; an illegal Skill says what is wrong',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'omne-asset-first-')))
        const dir = (name: string, files: Readonly<Record<string, string>>) => {
          for (const [path, text] of Object.entries(files)) {
            mkdirSync(join(cwd, name, path, '..'), { recursive: true })
            writeFileSync(join(cwd, name, path), text)
          }
          return join(cwd, name)
        }
        const omne = (...args: string[]) =>
          runOmne({ args, home: tree.home, server: `http://127.0.0.1:${tree.port}`, cwd })

        // P10: no session, no setting: the first request of this tenant is a write.
        const assets = tree.scope.get(tenantAssetsKey)
        expect(await assets?.standing(savedTenant(tree.home))).toBe('unregistered')
        const first = await omne(
          'asset',
          'create',
          'skill:review',
          '--dir',
          dir('review', { 'SKILL.md': SKILL }),
        )
        expect(first.result).toMatchObject({ outcome: 'succeeded', body: { changed: true } })
        expect(first.status).toBe(0)

        // P3: the CLI, then an upload in parts, under the name of a definition the deployment holds.
        const coding = `---\nname: coding\nsummary: MARK-FAKE-CODING is not the coding agent.\n---\nNot the coding agent.\n`
        const refused = await omne(
          'asset',
          'create',
          'AgentDefinition:coding',
          '--dir',
          dir('coding', { 'AGENT.md': coding }),
        )
        expect(refused.status).not.toBe(0)
        expect(refused.stdout).toContain(
          'irreplaceable-official: AgentDefinition coding is held on the official layer and cannot be replaced; nothing was published',
        )
        const tenant = tenantOf(savedTenant(tree.home))
        const uploaded = await upload(tree.clients.assets, tenant, 'upload-coding', coding, {
          category: 'AgentDefinition',
          name: 'coding',
          path: 'AGENT.md',
        })
        expect(uploaded).toMatchObject({ outcome: 'invalid' })
        expect(JSON.stringify(uploaded)).toContain('irreplaceable-official')
        const held = await omne('asset', 'list', 'AgentDefinition', '--json')
        expect(JSON.stringify(held.result)).not.toContain('MARK-FAKE-CODING')
        expect(
          (held.result as { body: { items: { name: string; origin: string }[] } }).body.items
            .filter(item => item.name === 'coding')
            .map(item => item.origin),
        ).toEqual(['official'])

        // P3 for a Skill: the meta skill the release brings cannot be replaced.
        const meta = `---\nname: skill-authoring\ndescription: MARK-FAKE-META.\n---\nMine.\n`
        const metaRefused = await omne(
          'asset',
          'create',
          'skill:skill-authoring',
          '--dir',
          dir('skill-authoring', { 'SKILL.md': meta }),
        )
        expect(metaRefused.status).not.toBe(0)
        expect(metaRefused.stdout).toContain(
          'irreplaceable-official: skill skill-authoring is held on the official layer and cannot be replaced; nothing was published',
        )

        // P2: a name the deployment brings and lets be replaced: the tenant's own is held and is the one in use.
        const skin = `---\nname: skin-authoring\ndescription: MARK-OWN-SKIN writes skins my way.\n---\nMine.\n`
        const own = await omne(
          'asset',
          'create',
          'skill:skin-authoring',
          '--dir',
          dir('skin-authoring', { 'SKILL.md': skin }),
        )
        expect(own.status).toBe(0)
        const shownSkin = (await omne('asset', 'show', 'skill:skin-authoring')).stdout
        expect(shownSkin).toContain('In use: yes')
        expect(shownSkin).toContain('About: MARK-OWN-SKIN writes skins my way.')

        // P12: an illegal Skill is refused with its code and what is wrong.
        const illegal = await omne(
          'asset',
          'create',
          'skill:broken',
          '--dir',
          dir('broken', { 'notes.md': 'no SKILL.md here' }),
        )
        expect(illegal.status).not.toBe(0)
        expect(illegal.stdout).toContain('manifest-missing: the package has no SKILL.md')
      })
      expect(exitCode).toBe(0)
    },
  )
})
