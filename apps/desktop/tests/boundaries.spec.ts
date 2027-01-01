import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { firstRoute } from '../src/main/app-protocol.ts'
import { deviceFigure } from '../src/main/device-figure.ts'
import { deviceViewRoute } from '../src/main/device-view.ts'
import { deviceScreenRoute } from '../src/main/device-screen.ts'

const SRC = join(import.meta.dirname, '..', 'src')

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? files(join(directory, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(directory, entry.name)]
        : [],
  )
}

function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)(?:[^'"]*?from)?\s*'([^']+)'/g)].map(
    match => match[1]!,
  )
}

const NODE = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))

const PACKAGES = join(import.meta.dirname, '..', '..', '..', 'packages')

function membersOutside(groups: readonly string[]): ReadonlySet<string> {
  return new Set(
    readdirSync(PACKAGES, { withFileTypes: true })
      .filter(group => group.isDirectory() && !groups.includes(group.name))
      .flatMap(group =>
        readdirSync(join(PACKAGES, group.name), { withFileTypes: true })
          .map(member => join(PACKAGES, group.name, member.name, 'package.json'))
          .filter(manifest => existsSync(manifest))
          .map(manifest => JSON.parse(readFileSync(manifest, 'utf8')).name as string),
      ),
  )
}

const OUTSIDE_SHELL = membersOutside(['frontend', 'access', 'dynamis'])
const DOMAIN_MEMBERS = membersOutside(['frontend', 'access', 'common', 'util', 'dynamis'])

const memberOf = (specifier: string): string =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

function offending(directory: string, bad: (specifier: string) => boolean): string[] {
  return files(join(SRC, directory)).flatMap(file =>
    imports(file)
      .filter(bad)
      .map(specifier => `${relative(SRC, file)} -> ${specifier}`),
  )
}

/** Every file the page of an HTML entry imports, and every bare specifier among those imports. */
function entryTree(html: string): { files: string[]; bare: string[] } {
  const page = join(SRC, 'page')
  const text = readFileSync(join(page, html), 'utf8')
  const pending = [...text.matchAll(/<script type="module" src="\.\/([^"]+)"/g)].map(match =>
    join(page, match[1]!),
  )
  const seen = new Set<string>()
  const bare = new Set<string>()
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.tsx?$/.test(file)) continue
    for (const specifier of imports(file))
      if (specifier.startsWith('.')) pending.push(resolve(dirname(file), specifier))
      else bare.add(specifier)
  }
  return { files: [...seen].map(file => relative(page, file)).sort(), bare: [...bare].sort() }
}

const OUTSIDE_PAGE = ['forwarding', 'standalone', 'main', 'utility']
const TRANSPORT = '@electron-webhost/port-fetch'

describe('边界', () => {
  it('页面与共享类型不导入页面之外的那一半，也不导入 Node 内置与 electron', () => {
    const bad = (specifier: string) =>
      NODE.has(specifier) ||
      specifier === 'electron' ||
      specifier === TRANSPORT ||
      new RegExp(`(^|/)(${OUTSIDE_PAGE.join('|')})(/|$)`).test(specifier)
    expect([...offending('page', bad), ...offending('shared', bad)]).toEqual([])
  })

  it('页面之外的那一半不导入页面', () => {
    const bad = (specifier: string) => /(^|\/)page(\/|$)/.test(specifier)
    expect(OUTSIDE_PAGE.flatMap(directory => offending(directory, bad))).toEqual([])
  })

  it('转发层不导入 electron、Node 的 HTTP 模块与任何一种承载', () => {
    const bad = (specifier: string) =>
      specifier === 'electron' ||
      /^(node:)?https?$/.test(specifier) ||
      specifier === TRANSPORT ||
      /(^|\/)(standalone|main|utility)(\/|$)/.test(specifier)
    expect(offending('forwarding', bad)).toEqual([])
  })

  it('主进程不做业务：不导入协议契约、转发层与 SDK', () => {
    const bad = (specifier: string) =>
      /(^|\/)forwarding(\/|$)/.test(specifier) ||
      /^@omne-harness\/(.*-protocol|public-contract|sdk)(\/|$)/.test(specifier) ||
      specifier.endsWith('shared/protocols.ts')
    expect(offending('main', bad)).toEqual([])
  })

  it('主进程里只有入口、拒绝远程调试、窗口、截图的遮罩窗口、桌面层的窗口、试起页面包的窗口、看界面的窗口、小组件宿主页与小组件的窗口、utility 进程、视觉镜像与预览的浏览器、打印、策略及窄桥导入 electron，其余换成替身就能测', () => {
    const using = files(join(SRC, 'main'))
      .filter(file => imports(file).includes('electron'))
      .map(file => relative(join(SRC, 'main'), file))
      .toSorted()
    expect(using).toEqual([
      'desk-window.ts',
      'look-window.ts',
      'main.ts',
      'observe-host.ts',
      'page-candidate.ts',
      'place-host.ts',
      'preview-browser.ts',
      'preview-host.ts',
      'preview-policy.ts',
      'preview-print.ts',
      'remote-debugging.ts',
      'save-host.ts',
      'screen-overlay.ts',
      'utility-process.ts',
      'visual-ipc.ts',
      'visual-look.ts',
      'widget-window.ts',
      'window.ts',
    ])
  })

  it('只有视觉镜像、网页预览、打印、取回写盘、找目录与连接是否已不再重试的窄桥经预加载脚本通信，不承载领域请求；桌面应用不启动独立转发进程', () => {
    for (const file of files(join(SRC, 'main'))) {
      const text = readFileSync(file, 'utf8')
      const name = relative(join(SRC, 'main'), file)
      const bridged = ['main.ts', 'visual-ipc.ts', 'preview-host.ts', 'save-host.ts']
      if (![...bridged, 'place-host.ts'].includes(name))
        expect(text, name).not.toMatch(/ipcMain|ipcRenderer|contextBridge/)
      expect(text, name).not.toMatch(/createServer|\.listen\(/)
    }
    const ipc = readFileSync(join(SRC, 'main', 'visual-ipc.ts'), 'utf8')
    const channels = [...ipc.matchAll(/ipc\.(?:on|handle)\(([^,]+),/g)].map(match => match[1])
    expect(channels).toEqual(['VISUAL_IPC.read', 'VISUAL_IPC.push'])
    const preview = readFileSync(join(SRC, 'main', 'preview-host.ts'), 'utf8')
    expect([...preview.matchAll(/ipc\.handle\(([^,]+),/g)].map(match => match[1])).toEqual([
      'PREVIEW_IPC.web',
      'PREVIEW_IPC.print',
    ])
    expect(preview.match(/isTrustedSender\(event, window\)/g)).toHaveLength(2)
    const save = readFileSync(join(SRC, 'main', 'save-host.ts'), 'utf8')
    const saveChannels = [...save.matchAll(/ipc\.handle\(([^,]+),/g)].map(match => match[1])
    expect(saveChannels).toEqual([
      'SAVE_IPC.begin',
      'SAVE_IPC.write',
      'SAVE_IPC.end',
      'SAVE_IPC.keep',
      'SAVE_IPC.discard',
    ])
    expect(save.match(/trusted\(event\)/g)).toHaveLength(saveChannels.length)
    const place = readFileSync(join(SRC, 'main', 'place-host.ts'), 'utf8')
    expect([...place.matchAll(/ipc\.handle\(([^,]+),/g)].map(match => match[1])).toEqual([
      'PLACE_IPC.pickDirectory',
    ])
    expect(place.match(/isTrustedSender\(event, window\)/g)).toHaveLength(1)
    const preloads = files(join(SRC, 'preload'))
    expect(preloads.map(file => relative(SRC, file))).toEqual(['preload/preload.ts'])
    expect(imports(preloads[0]!).toSorted()).toEqual([
      '../shared/desktop-bridge.ts',
      '../shared/place-bridge.ts',
      '../shared/preview-bridge.ts',
      '../shared/save-bridge.ts',
      'electron',
    ])
    const preload = readFileSync(preloads[0]!, 'utf8')
    expect([...preload.matchAll(/exposeInMainWorld\(([^,]+),/g)].map(match => match[1])).toEqual([
      "'omneDesktop'",
    ])
    const windows = files(join(SRC, 'main'))
      .filter(file => /windowOptions\(|openAppWindow\(/.test(readFileSync(file, 'utf8')))
      .flatMap(file =>
        [...readFileSync(file, 'utf8').matchAll(/(?:windowOptions|openAppWindow)\(([^)\n]*)/g)].map(
          match => `${relative(join(SRC, 'main'), file)}: ${match[1]}`,
        ),
      )
      .filter(call => !call.startsWith('window.ts: '))
    expect(windows.toSorted()).toEqual([
      'desk-window.ts: undefined',
      'look-window.ts: undefined',
      'main.ts: saved, utility, log, updates.onTrial, {',
      'observe-host.ts: undefined',
      'page-candidate.ts: undefined',
      'screen-overlay.ts: undefined',
      'widget-window.ts: undefined',
    ])
    expect(readFileSync(join(SRC, 'main', 'window.ts'), 'utf8')).toContain(
      'new BrowserWindow(windowOptions(state, process.platform, look))',
    )
    const bad = (specifier: string) => /standalone\/(server|bin)\.ts$/.test(specifier)
    expect([...offending('main', bad), ...offending('utility', bad)]).toEqual([])
  })

  it('桌面层的页面只导入共用界面件、React、它自己目录与画法宿主的文件：不导入界面模块、协议客户端、SDK 与外壳', () => {
    const tree = entryTree('desk.html')
    expect(tree.files.length).toBeGreaterThan(1)
    expect(tree.files.some(file => file.startsWith('surface/'))).toBe(true)
    expect(tree.files.filter(file => !/^(desk|surface)\//.test(file))).toEqual([])
    expect(
      tree.bare.filter(
        specifier => !/^(@omne-harness\/ui-kit(\/.*)?|react|react-dom\/client)$/.test(specifier),
      ),
    ).toEqual([])
  })

  it('画法宿主所在的目录不导入界面模块、协议客户端、SDK 与外壳', () => {
    const bad = (specifier: string) =>
      DOMAIN_MEMBERS.has(memberOf(specifier)) ||
      /^@omne-harness\/(sdk|client-assembly|shell-contract)(\/|$)/.test(specifier) ||
      /(^|\/)shell(\/|$)/.test(specifier)
    expect(files(join(SRC, 'page', 'surface')).length).toBeGreaterThan(0)
    expect(offending('page/surface', bad)).toEqual([])
  })

  it('/device/ 下除截屏、figure 与看界面之外仍答 404', async () => {
    const route = firstRoute([
      deviceViewRoute({ open: () => undefined, deadlineMs: 1 }),
      deviceFigure({
        leave: true,
        open: () => {
          throw new Error('no window in this test')
        },
        main: {
          content: () => ({ x: 0, y: 0, width: 1, height: 1 }),
          visible: () => true,
          front: () => {},
        },
        cursor: () => ({ x: 0, y: 0 }),
        screenAt: () => ({ x: 0, y: 0, width: 1, height: 1 }),
        every: () => () => {},
        windows: {
          backend: async () => undefined,
          requestAccess: async () => {},
          ownPid: 1,
          now: () => 0,
        },
      }).route,
      deviceScreenRoute({
        backend: async () => undefined,
        window: { hide: async () => {}, show: () => {} },
        overlays: { open: () => {}, lock: () => {}, close: () => {} },
        requestAccess: async () => {},
        openSettings: null,
        now: () => 0,
      }),
    ])
    const status = async (method: string, path: string) =>
      (await route(new Request(`app://omne${path}`, { method })))?.status
    expect(await status('GET', '/device/figure')).toBe(200)
    expect(await status('GET', '/device/view')).toBe(405)
    for (const path of [
      '/device/camera',
      '/device/figures',
      '/device/',
      '/device/figure/other',
      '/device/view/other',
    ])
      expect(await status('GET', path), path).toBe(404)
  })

  it('外壳不导入任何领域的成员，也不导入装配文件', () => {
    const bad = (specifier: string) =>
      OUTSIDE_SHELL.has(memberOf(specifier)) || /(^|\/)assembly\.tsx?$/.test(specifier)
    expect(offending('page/shell', bad)).toEqual([])
  })

  it('页面里只有两份装配文件点名领域的成员：主窗口的与小组件宿主页的', () => {
    const naming = files(join(SRC, 'page'))
      .filter(file => imports(file).some(specifier => DOMAIN_MEMBERS.has(memberOf(specifier))))
      .map(file => relative(SRC, file))
    expect(naming).toEqual(['page/assembly.tsx', 'page/widgets/assembly.tsx'])
  })

  it('装配文件列出全部界面模块', () => {
    const modules = imports(join(SRC, 'page', 'assembly.tsx'))
      .filter(specifier => specifier.endsWith('-ui/cordis'))
      .sort()
    expect(modules).toEqual([
      '@omne-harness/agent-ui/cordis',
      '@omne-harness/assets-ui/cordis',
      '@omne-harness/browser-ui/cordis',
      '@omne-harness/calendar-ui/cordis',
      '@omne-harness/canvas-ui/cordis',
      '@omne-harness/computer-ui/cordis',
      '@omne-harness/drb-ui/cordis',
      '@omne-harness/file-view-ui/cordis',
      '@omne-harness/goal-ui/cordis',
      '@omne-harness/human-intervention-ui/cordis',
      '@omne-harness/identity-ui/cordis',
      '@omne-harness/im-ui/cordis',
      '@omne-harness/interface-ui/cordis',
      '@omne-harness/live-ui/cordis',
      '@omne-harness/long-run-ui/cordis',
      '@omne-harness/mcp-ui/cordis',
      '@omne-harness/media-ui/cordis',
      '@omne-harness/model-ui/cordis',
      '@omne-harness/notification-ui/cordis',
      '@omne-harness/plugin-ui/cordis',
      '@omne-harness/schedule-ui/cordis',
      '@omne-harness/session-ui/cordis',
      '@omne-harness/slash-command-ui/cordis',
      '@omne-harness/tool-ui/cordis',
      '@omne-harness/usage-ui/cordis',
      '@omne-harness/workspace-ui/cordis',
    ])
    expect(modules.every(specifier => DOMAIN_MEMBERS.has(memberOf(specifier)))).toBe(true)
  })

  it('领域成员的名单读得到', () => {
    expect(DOMAIN_MEMBERS.has('@omne-harness/session-ui')).toBe(true)
    expect(DOMAIN_MEMBERS.has('@omne-harness/identity-protocol')).toBe(true)
    expect(DOMAIN_MEMBERS.has('@omne-harness/shell-contract')).toBe(false)
    expect(DOMAIN_MEMBERS.has('@omne-harness/client-assembly')).toBe(false)
    expect(DOMAIN_MEMBERS.has('@omne-harness/json-text')).toBe(false)
    expect(OUTSIDE_SHELL.has('@omne-harness/json-text')).toBe(true)
    expect(OUTSIDE_SHELL.has('@omne-harness/ui-kit')).toBe(false)
    expect(OUTSIDE_SHELL.has('@omne-harness/dynamis-cordis')).toBe(false)
    expect(DOMAIN_MEMBERS.has('@omne-harness/dynamis')).toBe(false)
  })
})
