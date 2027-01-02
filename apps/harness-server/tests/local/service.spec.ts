import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  plistPath,
  serviceCommand,
  serviceStanding,
  SERVICE_LABEL,
  type ServiceDeps,
} from '../../src/local/service-command.ts'
import { superviseStopLimitOf } from '../../src/stop-limits.ts'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'service-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** launchd as far as the command sees it: a job is loaded or not; a bootstrap may be refused a few times. */
function fakeLaunchd(refuseBootstraps = 0) {
  let loaded = false
  let refusals = refuseBootstraps
  const calls: string[] = []
  const launchctl: ServiceDeps['launchctl'] = args => {
    calls.push(args[0] ?? '')
    if (args[0] === 'print')
      return loaded ? { code: 0, stdout: '\n\tpid = 4242\n' } : { code: 113, stdout: 'not found' }
    if (args[0] === 'bootout') {
      loaded = false
      return { code: 0, stdout: '' }
    }
    if (args[0] === 'bootstrap') {
      if (refusals > 0) {
        refusals -= 1
        return { code: 5, stdout: 'Bootstrap failed: 5: Input/output error' }
      }
      loaded = true
      return { code: 0, stdout: '' }
    }
    return { code: 1, stdout: '' }
  }
  return { launchctl, calls, loaded: () => loaded }
}

function machine(refuseBootstraps = 0) {
  const home = mkdtempSync(join(scratch, 'home-'))
  const serverHome = join(home, 'omne')
  mkdirSync(join(serverHome, 'config'), { recursive: true })
  const launchd = fakeLaunchd(refuseBootstraps)
  let clock = 0
  const deps: ServiceDeps = {
    platform: 'darwin',
    env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin', OMNE_SERVER_HOME: serverHome },
    home,
    uid: 501,
    launchctl: launchd.launchctl,
    node: '/opt/homebrew/bin/node',
    bin: '/opt/omne/server/dist/bin.js',
    sleep: async ms => void (clock += ms),
    now: () => new Date(Date.UTC(2026, 11, 21) + clock),
  }
  const setUp = () =>
    writeFileSync(
      join(serverHome, 'config', 'server.json'),
      JSON.stringify({
        version: 1,
        port: 18787,
        workspace: home,
        shell: '/bin/zsh',
        shellEnvironment: {},
      }),
    )
  const said: string[] = []
  const run = (argv: string[]) =>
    serviceCommand(
      argv,
      line => said.push(line),
      line => said.push(line),
      deps,
    )
  return { home, serverHome, deps, launchd, setUp, said, run }
}

describe('the one service job of this machine’s server', () => {
  it('is installed only on a machine that is set up, and runs the supervisor, restarted by launchd only when it crashed', async () => {
    const m = machine()
    expect(await m.run(['install'])).toBe(1)
    expect(existsSync(plistPath(m.home))).toBe(false)
    m.setUp()
    const distribution = join(m.home, 'serve.json')
    writeFileSync(distribution, '{}')
    expect(await m.run(['install', '--distribution', distribution])).toBe(0)
    expect(JSON.parse(m.said.at(-1) ?? '')).toMatchObject({ kind: 'service', outcome: 'installed' })
    const text = readFileSync(plistPath(m.home), 'utf8')
    expect(text).toContain(`<string>${SERVICE_LABEL}</string>`)
    expect(text).toMatch(
      /<key>KeepAlive<\/key>\s*<dict>\s*<key>Crashed<\/key>\s*<true\/>\s*<\/dict>/,
    )
    expect(text).not.toContain('SuccessfulExit')
    expect(text).toMatch(/<key>ProcessType<\/key>\s*<string>Interactive<\/string>/)
    // launchd gives a stop 20 s of its own, less than the server may take.
    const exitTimeOut = Number(
      /<key>ExitTimeOut<\/key>\s*<integer>(\d+)<\/integer>/.exec(text)?.[1],
    )
    expect(exitTimeOut * 1000).toBeGreaterThan(superviseStopLimitOf({}))
    const lint = spawnSync('plutil', ['-lint', plistPath(m.home)], { encoding: 'utf8' })
    if (lint.error === undefined) expect(lint.status, lint.stdout).toBe(0)
    expect(serviceStanding({ ...m.deps })).toMatchObject({
      installed: true,
      supervises: true,
      loaded: true,
      pid: 4242,
      program: [
        '/opt/homebrew/bin/node',
        '/opt/omne/server/dist/bin.js',
        'supervise',
        '--log-file',
        join(m.serverHome, 'logs', 'server.log'),
        '--distribution',
        distribution,
      ],
    })
  })

  it('installing the same again changes nothing; another one replaces the old job, keeps a copy, and waits for launchd to let go', async () => {
    const m = machine(2)
    m.setUp()
    const old =
      '<?xml version="1.0"?><plist version="1.0"><dict><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict></dict></plist>\n'
    mkdirSync(join(m.home, 'Library', 'LaunchAgents'), { recursive: true })
    writeFileSync(plistPath(m.home), old)
    expect(await m.run(['install'])).toBe(0)
    expect(JSON.parse(m.said.at(-1) ?? '')).toMatchObject({ outcome: 'replaced' })
    expect(m.launchd.calls.filter(call => call === 'bootstrap')).toHaveLength(3)
    const kept = readdirSync(join(m.serverHome, 'config', 'service-backup'))
    expect(kept).toHaveLength(1)
    expect(
      readFileSync(join(m.serverHome, 'config', 'service-backup', kept[0] ?? ''), 'utf8'),
    ).toBe(old)

    const before = m.launchd.calls.length
    expect(await m.run(['install'])).toBe(0)
    expect(JSON.parse(m.said.at(-1) ?? '')).toMatchObject({ outcome: 'unchanged' })
    expect(m.launchd.calls.slice(before)).toEqual(['print'])

    expect(await m.run(['uninstall'])).toBe(0)
    expect(existsSync(plistPath(m.home))).toBe(false)
    expect(m.launchd.loaded()).toBe(false)
  })

  it('says so on a platform it does not cover', async () => {
    const m = machine()
    m.setUp()
    const said: string[] = []
    const code = await serviceCommand(
      ['install'],
      line => said.push(line),
      line => said.push(line),
      {
        ...m.deps,
        platform: 'linux',
      },
    )
    expect(code).toBe(2)
    expect(said.join('\n')).toContain('supervise')
  })
})
