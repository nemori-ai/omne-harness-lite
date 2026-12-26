// @module-tag slow
// Starts the release tree: a person and an agent each keep a version of a draft in a member that only keeps.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { onReleaseTree } from '../../support/release-tree.ts'
import { ok, sessionOf } from '../drb-notification/tree.ts'
import { drbsAs } from './person.ts'
import { drbCall, plannedModel } from '../../support/planned-model.ts'

const DRAFT = '# 春季活动海报\n\n活动日期：5 月 12 日。\n'
const AT = '2027-01-02T08:00:00.000Z'
const role = (name: string) => ({ name, purpose: name })

describe('S-DRB22: keeping a version in a member that only keeps', () => {
  it(
    'the person keeps a version, the agent keeps another taken from a file of another member, the same again is recalled, a version of that name and time is never replaced, and nothing there can be changed in place',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'drb-keep-')))
      for (const each of ['草稿箱', '成品库']) mkdirSync(join(root, each))
      writeFileSync(join(root, '草稿箱', '海报.md'), DRAFT)
      const kept = () => readdirSync(join(root, '成品库')).sort()
      const read = (name: string) => readFileSync(join(root, '成品库', name), 'utf8')
      const options = {
        permission: 'bypass-permissions',
        collaboration: 'auto-drive' as const,
        script: plannedModel,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const registered = (await ok(tree, ['workspace', 'register', root])).body
        const member = (directory: string, keeps: boolean) => ({
          ref: {
            kind: 'workspace',
            identity: String(registered['workspace']),
            scope: {
              instance: String(registered['instance']),
              directory,
              ...(keeps ? { keeps: true } : {}),
            },
          },
          role: role(directory),
        })
        const person = drbsAs(tree, tree.home, 3)
        const made = await person('create', {
          title: '春季活动',
          purpose: '海报',
          scope: '',
          request: 'keep-release',
          members: [member('草稿箱', false), member('成品库', true)],
        })
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const drb = String(made.body['drb'].id)
        const shown = await person('show', { drb })
        const offered = (shown.body['members'] as { operations: any }[]).map(each =>
          (each.operations.list as { name: string }[]).map(operation => operation.name),
        )
        expect(offered).toEqual([
          ['find', 'list', 'read', 'create', 'replace', 'keep', 'versions'],
          ['find', 'list', 'read', 'keep', 'versions'],
        ])

        const fromDraft = { name: '海报.md', from: { member: '草稿箱', path: '海报.md' }, at: AT }
        const keep = (input: object) =>
          person('do', { drb, request: null, operation: '成品库.keep', input })
        // A person's own call gets what is shown and no value to pass on: the person gives the content itself.
        const unvalued = await keep(fromDraft)
        expect([unvalued.outcome, unvalued.body['code'], kept()], JSON.stringify(unvalued)).toEqual(
          ['invalid', 'source-gave-no-value', []],
        )
        const byPerson = { name: '海报.md', text: DRAFT, at: AT }
        const first = await keep(byPerson)
        expect([first.outcome, kept()], JSON.stringify(first)).toEqual([
          'succeeded',
          ['海报-20270102T080000Z.md'],
        ])
        expect(read('海报-20270102T080000Z.md')).toBe(DRAFT)
        const again = await keep(byPerson)
        expect([again.outcome, again.body['call'], kept().length]).toEqual([
          'no-change',
          first.body['call'],
          1,
        ])
        const other = await keep({ name: '海报.md', text: '别的内容\n', at: AT })
        expect([other, kept().length]).toEqual([
          {
            outcome: 'succeeded',
            body: expect.objectContaining({
              result: {
                failed: expect.stringContaining('海报-20270102T080000Z.md" already exists'),
              },
            }),
          },
          1,
        ])
        expect(read('海报-20270102T080000Z.md')).toBe(DRAFT)
        const changed = await person('do', {
          drb,
          request: null,
          operation: '成品库.replace',
          input: { path: '海报-20270102T080000Z.md', text: 'x', expected_version: 'v' },
        })
        expect([changed.outcome, changed.body['code']]).toEqual(['invalid', 'unknown-operation'])

        const agent = await sessionOf(tree)
        expect(await agent.step(drbCall('use', { drb }))).toContain('done DRB use')
        const later = '2027-01-03T08:00:00.000Z'
        const byAgent = await agent.step(
          drbCall('do', {
            operation: '成品库.keep',
            input: { name: '海报.md', from: { member: '草稿箱', path: '海报.md' }, at: later },
          }),
        )
        expect(byAgent, byAgent).toContain('done DRB do')
        expect([kept(), read('海报-20270103T080000Z.md')]).toEqual([
          ['海报-20270102T080000Z.md', '海报-20270103T080000Z.md'],
          DRAFT,
        ])
        const listed = await person('do', {
          drb,
          request: null,
          operation: '成品库.versions',
          input: { name: '海报.md' },
        })
        const text = JSON.stringify(listed.body)
        expect(
          [
            listed.outcome,
            text.indexOf('20270102T080000Z') >= 0,
            text.indexOf('20270102T080000Z') < text.indexOf('20270103T080000Z'),
          ],
          text,
        ).toEqual(['succeeded', true, true])
        const record = await person('history', { drb, after: 0, limit: 100, kinds: ['operation'] })
        expect(
          (record.body['entries'] as { what: { operation: string }; by: { kind: string } }[]).map(
            each => [each.by.kind, each.what.operation],
          ),
        ).toEqual([
          ['person', 'read'],
          ['person', 'keep'],
          ['person', 'keep'],
          ['agent', 'read'],
          ['agent', 'keep'],
          ['person', 'versions'],
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
