import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packagedExecutable } from '../scripts/packaged-path.ts'
import { emptyEntries, parseBuildArgs } from '../scripts/build-profile.ts'
import { FUSE_NAMES, FUSES, fuseMismatches, packagedProfileOf } from '../scripts/fuses.ts'
import {
  FAKE_AUDIO_VARIABLE,
  credentialStoreSwitches,
  fakeAudioSwitches,
  launchSpec,
  linuxSandboxBlocker,
  processDirOf,
  type SandboxProbe,
  windowStateSwitches,
  freshUserDataDir,
  removeUserDataDir,
} from '../scripts/launch.ts'
import { screenLock } from '../scripts/session-state.ts'
import { remoteDebuggingSwitch, reportedBuildProfile } from '../src/startup-signals.ts'

describe('构建档', () => {
  it('build 只接受 test 与 release，缺省 test；开发宿主只进 dev 档', () => {
    expect(parseBuildArgs([])).toBe('release')
    expect(parseBuildArgs(['test'])).toBe('test')
    for (const bad of [['dev'], ['x'], ['test', 'release']])
      expect(() => parseBuildArgs(bad)).toThrow('usage')
    expect(emptyEntries('dev')).toEqual([])
    expect(emptyEntries('test').map(entry => entry.module)).toEqual(['src/main/dev-host.ts'])
    expect(emptyEntries('release')).toEqual(emptyEntries('test'))
  })

  it('读出启动行报的档：只认主进程的那一行', () => {
    expect(
      reportedBuildProfile('{"process":"main","buildProfile":"test","msg":"build profile"}'),
    ).toBe('test')
    expect(reportedBuildProfile('{"process":"utility","buildProfile":"test"}')).toBeUndefined()
    expect(reportedBuildProfile('buildProfile test')).toBeUndefined()
  })
})

describe('拒绝远程调试', () => {
  const none = () => false
  it('Chromium 认的每种写法都算，Windows 上不分大小写、可用斜杠', () => {
    for (const arg of [
      '--remote-debugging-port=9222',
      '-remote-debugging-port',
      '--remote-debugging-pipe',
    ])
      expect(remoteDebuggingSwitch(none, ['app', arg], 'darwin')).toBeDefined()
    expect(remoteDebuggingSwitch(none, ['/Remote-Debugging-Port=1'], 'win32')).toBe(
      'remote-debugging-port',
    )
    expect(remoteDebuggingSwitch(none, ['/remote-debugging-port=1'], 'darwin')).toBeUndefined()
    expect(remoteDebuggingSwitch(none, ['--remote-debugging-portal'], 'darwin')).toBeUndefined()
    expect(remoteDebuggingSwitch(name => name === 'remote-debugging-pipe', [], 'linux')).toBe(
      'remote-debugging-pipe',
    )
  })
})

describe('fuses', () => {
  it('测试档与发行档只差 Node 调试参数；两档由打包的目录认出', () => {
    const differ = FUSE_NAMES.filter(name => FUSES.test[name] !== FUSES.release[name])
    expect(differ).toEqual(['EnableNodeCliInspectArguments'])
    expect(FUSES.release.EnableCookieEncryption).toBe(true)
    expect(fuseMismatches({ ...FUSES.release }, 'release')).toEqual([])
    expect(fuseMismatches({ ...FUSES.release }, 'test')).toEqual([
      'EnableNodeCliInspectArguments is false, expected true',
    ])
    expect(packagedProfileOf('dist/test')).toBe('test')
    expect(packagedProfileOf('dist/release')).toBe('release')
    expect(() => packagedProfileOf('dist/dev')).toThrow()
  })
})

describe('打包后的可执行文件', () => {
  it.each([
    ['darwin', 'x64', ['mac', 'My App.app', 'Contents', 'MacOS', 'My App']],
    ['darwin', 'arm64', ['mac-arm64', 'My App.app', 'Contents', 'MacOS', 'My App']],
    ['win32', 'x64', ['win-unpacked', 'My App.exe']],
    ['win32', 'arm64', ['win-arm64-unpacked', 'My App.exe']],
    ['linux', 'x64', ['linux-unpacked', 'my-app']],
    ['linux', 'arm64', ['linux-arm64-unpacked', 'my-app']],
  ] as const)('%s %s 照 electron-builder 的缺省名字', (platform, arch, segments) => {
    const names = { name: 'My-App', productName: 'My App' }
    expect(packagedExecutable('out', names, platform, arch)).toBe(join('out', ...segments))
  })

  it.each(['Bad/Name', 'Bad:Name', 'Trailing.', 'Trailing ', 'CON', 'NUL.txt', ''])(
    '会被平台改写的名字拒绝：%j',
    productName => {
      const names = { name: 'omne', productName }
      expect(() => packagedExecutable('out', names, 'darwin', 'arm64')).toThrow('portable')
    },
  )

  it('macOS 上一个应用的进程都在它的 .app 里', () => {
    expect(processDirOf('/o/omne.app/Contents/MacOS/omne', 'darwin')).toBe('/o/omne.app')
    expect(processDirOf('/o/linux-unpacked/omne', 'linux')).toBe('/o/linux-unpacked')
  })
})

describe('测试启动的隔离', () => {
  it('macOS 用假钥匙串并跳过窗口恢复的询问，Linux 用基本密码库，Windows 不加', () => {
    expect(credentialStoreSwitches('darwin')).toEqual(['--use-mock-keychain'])
    expect(credentialStoreSwitches('linux')).toEqual(['--password-store=basic'])
    expect(credentialStoreSwitches('win32')).toEqual([])
    expect(windowStateSwitches('darwin')).toEqual(['-ApplePersistenceIgnoreState', 'YES'])
    expect(windowStateSwitches('linux')).toEqual([])
  })

  it('应用自己的源码不加假麦克风的开关：它们只在启动脚本里，正式档的包里没有这段代码', () => {
    const files = readdirSync(join(import.meta.dirname, '..', 'src'), {
      recursive: true,
      encoding: 'utf8',
    })
    const naming = files.filter(file => {
      const path = join(import.meta.dirname, '..', 'src', file)
      return statSync(path).isFile() && readFileSync(path, 'utf8').includes('use-fake-')
    })
    expect(naming).toEqual([])
  })

  it('只有测试档、只在点名了一个 WAV 时加假麦克风的四个开关；开发档从不加', () => {
    expect(fakeAudioSwitches(undefined)).toEqual([])
    expect(fakeAudioSwitches(' ')).toEqual([])
    expect(fakeAudioSwitches('/t/hello.wav')).toEqual([
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=/t/hello.wav',
      '--disable-features=AudioServiceSandbox',
    ])
    const before = process.env[FAKE_AUDIO_VARIABLE]
    process.env[FAKE_AUDIO_VARIABLE] = '/t/hello.wav'
    try {
      const fake = (args: readonly string[]) =>
        args.filter(arg => arg.includes('fake') || arg.includes('AudioService'))
      expect(
        fake(launchSpec('unpackaged', 'test', { userDataDir: '/t/profile' }).args),
      ).toHaveLength(4)
      expect(fake(launchSpec('unpackaged', 'dev').args)).toEqual([])
    } finally {
      if (before === undefined) delete process.env[FAKE_AUDIO_VARIABLE]
      else process.env[FAKE_AUDIO_VARIABLE] = before
    }
  })

  const probe = (over: Partial<SandboxProbe> = {}): SandboxProbe => ({
    euid: () => 1000,
    sysctl: () => undefined,
    stat: () => undefined,
    userNamespace: () => ({ result: 'created' }),
    ...over,
  })

  it('Linux 沙箱：能建用户命名空间就能起；root、建不出又没有 setuid 助手就起不来', () => {
    expect(linuxSandboxBlocker('/a/omne', probe())).toBeUndefined()
    expect(linuxSandboxBlocker('/a/omne', probe({ euid: () => 0 }))).toContain('root')
    const blocked = probe({ userNamespace: () => ({ result: 'failed', reason: 'denied' }) })
    expect(linuxSandboxBlocker('/a/omne', blocked)).toContain('denied')
    const helper = probe({ ...blocked, stat: () => ({ uid: 0, mode: 0o104755 }) })
    expect(linuxSandboxBlocker('/a/omne', helper)).toBeUndefined()
    const apparmor = probe({ sysctl: name => (name.includes('apparmor') ? '1' : undefined) })
    expect(linuxSandboxBlocker('/a/omne', apparmor)).toContain('AppArmor')
    const off = probe({
      userNamespace: () => ({ result: 'unavailable' }),
      sysctl: name => (name === 'user.max_user_namespaces' ? '0' : undefined),
    })
    expect(linuxSandboxBlocker('/a/omne', off)).toContain('max_user_namespaces')
  })

  it('macOS 锁屏只看在前台的那个会话；别的平台总当没锁', () => {
    const fail = (): never => {
      throw new Error('ioreg failed')
    }
    for (const locked of [true, false]) {
      const front = { kCGSSessionOnConsoleKey: true, CGSSessionScreenIsLocked: locked }
      const back = { kCGSSessionOnConsoleKey: false, CGSSessionScreenIsLocked: !locked }
      expect(screenLock('darwin', () => [front, back])).toEqual({ locked })
      expect(screenLock('darwin', () => [back, front])).toEqual({ locked })
    }
    expect(screenLock('darwin', () => [{ kCGSSessionOnConsoleKey: true }])).toEqual({
      locked: false,
    })
    expect(screenLock('darwin', () => [])).toHaveProperty('unknown')
    expect(screenLock('darwin', fail)).toHaveProperty('unknown')
    expect(screenLock('linux', fail)).toEqual({ locked: false })
  })

  it.runIf(process.platform === 'darwin')('读得到这台 Mac 真实的会话清单', () => {
    expect(screenLock()).toHaveProperty('locked')
  })
})

it('一次性的用户数据目录按真实路径给出：辅助进程拿到的是真实路径，要按它认', () => {
  const directory = freshUserDataDir('launch-spec')
  try {
    expect(directory).toBe(realpathSync(directory))
  } finally {
    removeUserDataDir(directory)
  }
})
