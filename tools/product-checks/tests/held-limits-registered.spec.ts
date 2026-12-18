import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import {
  checkHeldLimits,
  heldLimitsRegistered,
  HELD_LIMITS_REGISTRY,
} from '../src/rules/held-limits-registered.ts'

const OPERATOR = 'apps/harness-server/src/local/operator-defaults.ts'
const ROW = 'apps/harness-server/src/rows/uploads/index.ts'
const DISTRIBUTION = 'apps/harness-server/config/serve.distribution.json'
const HOST = 'packages/drive/drive-local/src/host.ts'
const HOST_TEST = 'packages/drive/drive-local/tests/host.spec.ts'

const operator = [
  'const SHARED_CALLS = 20',
  'const HOST = {',
  '  host: { concurrencyLimit: SHARED_CALLS, scanIntervalMs: 1000, readQueueTimeoutMs: 50 },',
  '  results: { maxConcurrentCalls: 4, maxAttempts: 3 },',
  '}',
  '',
].join('\n')
const row =
  'export const uploadsConfig = z.object({ uploads: z.object({ maxOpen: positive.default(8), partBytes: positive.default(1024) }) })\n'
const distribution = JSON.stringify(
  { rows: [{ id: 'asks', config: { perTenant: 4, dueMs: 30_000 } }, { id: 'plain' }] },
  null,
  2,
)
const code: { path: string; text: string }[] = [
  {
    path: HOST,
    text: 'export function drive() {\n  running.add(id)\n  try { step() } finally { running.delete(id) }\n}\n',
  },
  { path: HOST_TEST, text: "it('takes the slot back after a drive ends', () => {})\n" },
]

type Entry = Record<string, string>
const held = (file: string, field: string, extra: Entry = {}): Entry => ({
  file,
  field,
  holds: '一个在办的驱动占一个位置',
  taken: `开始驱动时 \`${HOST}#running.add(\``,
  returned: `驱动结束的 finally 里 \`${HOST}#running.delete(\`；成功、失败、取消都走这里；进程退出时清空`,
  whenFull: '唤醒留在队列里，有位置空出时出队',
  guard: `\`${HOST_TEST}#takes the slot back after a drive ends\``,
  ...extra,
})
const complete = (): Entry[] => [
  held(OPERATOR, 'HOST.host.concurrencyLimit', {
    derivedFrom: '等于 SHARED_CALLS：一个热会话一个在途调用',
  }),
  held(OPERATOR, 'HOST.results.maxConcurrentCalls'),
  held(ROW, 'uploadsConfig.uploads.maxOpen'),
  held(DISTRIBUTION, 'asks.perTenant'),
]
const run = (
  entries: readonly Entry[],
  options: Readonly<{ operator?: string; files?: readonly { path: string; text: string }[] }> = {},
) =>
  checkHeldLimits(
    [
      { path: OPERATOR, text: options.operator ?? operator },
      { path: ROW, text: row },
      ...(options.files ?? code),
    ],
    JSON.stringify({ limits: entries }, null, 2),
    distribution,
  )
const messages = (entries: readonly Entry[], options?: Parameters<typeof run>[1]) =>
  run(entries, options).map(v => `${v.path}:${v.line} ${v.message}`)

describe('held-limits-registered', () => {
  it('passes when every held cap of the release defaults is registered with its five things', () => {
    expect(run(complete())).toEqual([])
  })

  it('reports a held cap that is not registered, wherever the release defaults give it', () => {
    const added = operator.replace('maxAttempts: 3', 'maxAttempts: 3, fooCapacity: 4')
    expect(messages(complete(), { operator: added })).toEqual([
      expect.stringMatching(
        /^apps\/harness-server\/src\/local\/operator-defaults\.ts:4 HOST\.results\.fooCapacity 像一个占用上限，没有登记/u,
      ),
    ])
    expect(
      messages(complete().filter(e => e['field'] !== 'uploadsConfig.uploads.maxOpen')),
    ).toEqual([
      expect.stringMatching(
        /^apps\/harness-server\/src\/rows\/uploads\/index\.ts:1 uploadsConfig\.uploads\.maxOpen 像一个占用上限，没有登记/u,
      ),
    ])
    expect(messages(complete().filter(e => e['field'] !== 'asks.perTenant'))).toEqual([
      expect.stringMatching(
        /^apps\/harness-server\/config\/serve\.distribution\.json:\d+ asks\.perTenant 像一个占用上限，没有登记/u,
      ),
    ])
  })

  it('reports an entry that leaves out one of the five things', () => {
    for (const thing of ['holds', 'taken', 'returned', 'whenFull', 'guard']) {
      const entries = complete()
      delete entries[1]![thing]
      expect(messages(entries)).toEqual([
        expect.stringContaining(`HOST.results.maxConcurrentCalls 的登记缺「${thing}」`),
      ])
    }
    const bare = complete()
    bare[1]!['taken'] = '开始驱动时'
    expect(messages(bare)).toEqual([
      expect.stringContaining('HOST.results.maxConcurrentCalls 的「taken」没有点名代码位置'),
    ])
  })

  it('reports a guard that names a test which does not exist', () => {
    const missingFile = complete()
    missingFile[1]!['guard'] =
      '`packages/drive/drive-local/tests/gone.spec.ts#takes the slot back after a drive ends`'
    expect(messages(missingFile)).toEqual([
      expect.stringContaining('packages/drive/drive-local/tests/gone.spec.ts 不存在'),
    ])
    const missingTitle = complete()
    missingTitle[1]!['guard'] = `\`${HOST_TEST}#refuses one more\``
    expect(messages(missingTitle)).toEqual([
      expect.stringContaining(`${HOST_TEST} 里没有「refuses one more」`),
    ])
    const notATest = complete()
    notATest[1]!['guard'] = `\`${HOST}#running.add(\``
    expect(messages(notATest)).toEqual([expect.stringContaining(`${HOST} 不是用例文件`)])
  })

  it('reports a taken or returned place that is not in the code', () => {
    const entries = complete()
    entries[1]!['returned'] = `\`${HOST}#running.clear(\``
    expect(messages(entries)).toEqual([expect.stringContaining(`${HOST} 里没有「running.clear(」`)])
  })

  it('reports an entry whose field is gone, unless a card is changing that field', () => {
    const entries = [...complete(), held(OPERATOR, 'HOST.host.retainedAttempts')]
    expect(messages(entries)).toEqual([
      expect.stringContaining('HOST.host.retainedAttempts 登记了，发行缺省里已没有这个字段'),
    ])
    entries[4] = { ...entries[4]!, card: '#2402', onClose: '卡删掉这个字段；卡关闭时删掉这条登记' }
    expect(run(entries)).toEqual([])
    entries[4] = { ...entries[4]!, card: '2402' }
    expect(messages(entries)).toEqual([expect.stringContaining('「card」要写成 #<卡号>')])
    entries[4] = { ...entries[4]!, card: '#2402', onClose: '' }
    expect(messages(entries)).toEqual([
      expect.stringContaining('写了卡号，没写卡关闭时这条登记怎样处理'),
    ])
  })

  it('asks a derived cap to say what it is derived from', () => {
    const entries = complete()
    delete entries[0]!['derivedFrom']
    expect(messages(entries)).toEqual([
      expect.stringContaining(
        'HOST.host.concurrencyLimit 由 SHARED_CALLS 算出，登记的「derivedFrom」要写明推出关系',
      ),
    ])
    entries[0]!['derivedFrom'] = '与驱动并发相同'
    expect(messages(entries)).toEqual([
      expect.stringContaining('「derivedFrom」没有提到 SHARED_CALLS'),
    ])
  })

  it('lets a name that looks held be registered as not held, with the reason', () => {
    const entries = complete()
    entries[1] = { file: OPERATOR, field: 'HOST.results.maxConcurrentCalls', notHeld: '' }
    expect(messages(entries)).toEqual([
      expect.stringContaining('「notHeld」要写明为什么它不是占用上限'),
    ])
    entries[1] = {
      file: OPERATOR,
      field: 'HOST.results.maxConcurrentCalls',
      notHeld: '满了淘汰最久没用的，淘汰的能重算',
    }
    expect(run(entries)).toEqual([])
  })

  it('reports a registry or a distribution it cannot read, and an entry registered twice', () => {
    expect(
      checkHeldLimits([{ path: OPERATOR, text: operator }], '{ limits: ', distribution).map(
        v => v.message,
      ),
    ).toEqual([expect.stringContaining('占用上限的登记读不出')])
    const unread = checkHeldLimits(
      [{ path: OPERATOR, text: operator }, { path: ROW, text: row }, ...code],
      JSON.stringify({ limits: complete().slice(0, 3) }),
      '{ rows: ',
    )
    expect(unread.map(v => `${v.path} ${v.message}`)).toEqual([
      expect.stringMatching(
        /^apps\/harness-server\/config\/serve\.distribution\.json 发行配置读不出/u,
      ),
    ])
    expect(messages([...complete(), held(ROW, 'uploadsConfig.uploads.maxOpen')])).toEqual([
      expect.stringContaining('uploadsConfig.uploads.maxOpen 登记了两次'),
    ])
  })

  it('is registered in REPOSITORY_RULES and passes over the release defaults of this checkout', () => {
    expect(REPOSITORY_RULES).toContain(heldLimitsRegistered)
    expect(HELD_LIMITS_REGISTRY).toBe('apps/harness-server/src/local/held-limits.json')
    // The rule reads the release defaults and the files the registry names; reading only those
    // keeps this test off the whole-repository collector.
    const root = fileURLToPath(new URL('../../../', import.meta.url))
    const defaults = execFileSync(
      'git',
      ['ls-files', '-z', '--', 'apps/harness-server/src/rows', 'apps/harness-server/src/local'],
      { cwd: root },
    )
      .toString()
      .split('\0')
      .filter(path => path.endsWith('.ts'))
    const registry = readFileSync(join(root, HELD_LIMITS_REGISTRY), 'utf8')
    const named = [...registry.matchAll(/`([^`#\s]+)#/gu)].map(match => match[1]!)
    const files = [...new Set([...defaults, ...named])]
      .filter(path => existsSync(join(root, path)))
      .map(path => ({ path, text: readFileSync(join(root, path), 'utf8') }))
    expect(heldLimitsRegistered.check(files)).toEqual([])
  })
})
