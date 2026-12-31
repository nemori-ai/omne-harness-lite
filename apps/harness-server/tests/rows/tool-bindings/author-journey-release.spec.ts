// @module-tag slow
// An author outside, with nothing but the command line, takes an exemplar, breaks it, mends it, publishes it (card 2895: C1, C2, C3).
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CATALOG, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { expect, it } from 'vitest'
import { runOmne } from '../../r9/support.ts'
import { originOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'

const INSIDE_ONLY = /Omne(?:ExtensionPoints|Extensions)|among your tools|category=|with category "/u

it(
  'what the command line says names no tool that only the agents have; the way from an exemplar to a plugin in effect goes through',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const cwd = dirname(tree.home)
      const ext = (...args: readonly string[]) =>
        runOmne({ args: ['ext', ...args], home: tree.home, server: originOf(tree.port), cwd })
      const said = async (...args: readonly string[]) => {
        const done = await ext(...args)
        expect(done.status, `${args.join(' ')}: ${done.stderr}`).toBe(0)
        return done.stdout
      }

      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const catalog = list<Contract>(registry, CATALOG, null, deployment)
      if (catalog.kind !== 'read') throw new Error('the catalog cannot be read')
      const categories = (await said('categories'))
        .split('\n')
        .map(line => /^([\w-]+) {2,}/u.exec(line)?.[1])
        .filter(name => name !== undefined)
      expect(categories.length).toBeGreaterThan(10)
      const asked = [
        ['tree', '--side', 'server'],
        ['find', 'a', 'tool', 'the', 'agent', 'can', 'call'],
        ['find', 'notes'],
        ['list', '--available'],
        ['show', 'plugin.ports'],
        ['show', 'exemplar:notes-board'],
        ['read', 'tool:Files'],
        ['read', 'skill:extending-the-app', 'SKILL.md'],
        ['read', 'skill:skill-authoring', 'references/format.md'],
        ...catalog.items.map(({ entry }) => ['show', entry.key]),
        ...categories.map(category => ['help', category]),
      ]
      const inside: string[] = []
      const queue = [...asked]
      const worker = async () => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const text = await said(...next)
          const found = INSIDE_ONLY.exec(text)
          if (found !== null)
            inside.push(
              `${next.join(' ')}: …${text.slice(Math.max(0, found.index - 40), found.index + 90)}…`,
            )
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
      expect(inside).toEqual([])

      const dir = join(cwd, 'my-notes')
      await said('export', 'plugin:notes-board', '--dir', dir)
      const manifest = join(dir, 'plugin.json')
      const original = readFileSync(manifest, 'utf8')
      const renamed = original.replaceAll('notes-board', 'my-notes')
      writeFileSync(
        manifest,
        renamed.replaceAll('runtime-context.tenant-blocks', 'runtime-context.tenant-block'),
      )
      expect(readFileSync(manifest, 'utf8')).not.toBe(renamed)
      const broken = await ext('impact', 'plugin:my-notes', '--dir', dir)
      expect(broken.status).toBe(3)
      expect(broken.stdout).toContain('runtime-context.tenant-block is not a point now')
      expect(broken.stdout).toContain('Nearest: runtime-context.tenant-blocks')
      writeFileSync(manifest, renamed)
      const mended = await said('impact', 'plugin:my-notes', '--dir', dir)
      expect(mended).not.toMatch(/^\s*! /mu)
      await said('publish', 'plugin:my-notes', '--dir', dir)
      const settled = (until: string) =>
        pollUntil(
          `the plugin to show ${until}`,
          () => said('show', 'plugin:my-notes'),
          text => text.includes(until),
        )
      // The code still gives the protocol its old name. What went wrong says so, and is all the author goes by.
      expect(await settled('[not in effect]')).toContain(
        'the member is at my-notes/v1; the protocol it gives is notes-board/v1',
      )
      for (const file of readdirSync(dir)) {
        const path = join(dir, file)
        writeFileSync(path, readFileSync(path, 'utf8').replaceAll('notes-board', 'my-notes'))
      }
      await said('publish', 'plugin:my-notes', '--dir', dir)
      expect(await settled('[in effect]')).not.toContain('[not in effect]')
      // More questions than there are places for uploads: each gives its place back.
      for (let asked = 0; asked < 9; asked += 1)
        await said('impact', 'plugin:my-notes', '--dir', dir)

      const repository = join(cwd, 'theirs')
      cpSync(dir, join(repository, 'plugin'), { recursive: true })
      const theirs = join(repository, 'plugin/plugin.json')
      const written = JSON.parse(
        readFileSync(theirs, 'utf8').replaceAll('my-notes', 'their-notes'),
      ) as object
      const writtenFor = { 'runtime-context.tenant-blocks': '7.0' }
      writeFileSync(theirs, JSON.stringify({ ...written, writtenFor }))
      for (const file of readdirSync(dirname(theirs)))
        writeFileSync(
          join(dirname(theirs), file),
          readFileSync(join(dirname(theirs), file), 'utf8').replaceAll('my-notes', 'their-notes'),
        )
      const git = (...args: readonly string[]) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
          cwd: repository,
          encoding: 'utf8',
        }).trim()
      git('init', '--quiet')
      git('add', '-A')
      git('commit', '--quiet', '-m', 'one')
      const source = `file://${repository}#${git('rev-parse', 'HEAD')}`
      expect(await said('add', source, '--path', 'plugin')).toContain(
        'It was written for runtime-context.tenant-blocks 7.0, and here it is ',
      )
      expect(await said('show', 'plugin:their-notes')).toContain(
        `published by a person from ${source} plugin`,
      )
      const missing = await ext('show', 'tool.toolz')
      expect(missing.status).toBe(3)
      expect(missing.stderr).toContain('omne ext tree lists every name')
    })
    expect(exitCode).toBe(0)
  },
)
