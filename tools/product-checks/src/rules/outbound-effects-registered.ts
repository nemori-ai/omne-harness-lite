import type { Rule, Violation } from '@omne-harness/repo-toolchain/core/rule'
import {
  codeMatches,
  importsOf,
  lineAt,
  viewsOf,
} from '@omne-harness/repo-toolchain/core/source-text'

const OUTBOUND_MODULES =
  /^(?:node:)?(?:child_process|http|https|http2|net|tls|dgram)$|^undici$|^ws$|^@slack\/(?:web-api|socket-mode)$/
const GLOBAL_FETCH = /(?:\bawait|\breturn|=|\?\?|\()\s*fetch\b(?!\s*\??:)/
const NEW_SOCKET = /\bnew\s+WebSocket\s*\(/
const SERVER_SOURCE = /^(?:[^/]+\/[^/]+|harness-server)\/src\//
const NOT_SERVER = /^harness-server\/src\/lab\//

/** Each site with what stands before its effects: the gate, or why none is needed. A key ending in `/` is a directory. */
export const OUTBOUND_SITES: Readonly<Record<string, string>> = {
  'access/server-entry/src/http.ts':
    'gated: answers leave through writeAnswer and frames through SseStream; both pass beforeOutbound first',
  'access/sdk/src/core/http.ts': 'not the server: the client side of the protocols',
  'harness-server/src/daemon-children.ts':
    'gated: starts the processes of this assembly from the same tree, on the files the daemon wrote for them; no state leaves the assembly',
  'harness-server/src/daemon.ts':
    'gated: the front door hands a request to the worker socket of this assembly, so no state leaves the assembly',
  'harness-server/src/daemon-front.ts':
    'gated: the front door hands a request to the worker socket of this assembly, so no state leaves the assembly',
  'harness-server/src/rows/execution-sandbox/host-proxy.ts':
    'no effect: reads which proxy the system is set to go out by',
  'harness-server/src/local/supervise-command.ts':
    'not the server: the supervisor process that starts it',
  'harness-server/src/local/service-command.ts':
    'not the server: the operator command that asks launchctl of this machine to hold the supervisor',
  'model/pi-ai-transport/src/http.ts':
    'gated: a request starts after beforeStart of the send boundary (row model-records)',
  'model/pi-ai-transport/src/pool-agent.ts': 'no effect: the connection pool of the requests',
  'model/pi-ai-transport/src/live/direct.ts':
    'gated: a direct live session is made when it opens, after beforeStart of the send boundary (row model-records)',
  'model/pi-ai-transport/src/cost-lookup.ts':
    'not gated: it carries only the request identifier the provider itself gave',
  'model/pi-ai-transport/src/job-follow.ts':
    'not gated: it asks only addresses the provider gave for a job a gated send submitted; a cancel follows an intent or deadline the log already holds',
  'tool/tool-host-local/src/web/':
    'gated: used by a tool call after its start authority answered started (row tool-bindings), or by the web port of plugins, which passes the gate itself',
  'execution/execution-environment-host-local/src/':
    'gated: processes start on a lease, taken by a tool call after its start authority answered started or by a loop extension after its run location was given; what the host starts for itself tells nothing of storage',
  'office-files/office-files-engine/src/layout.ts':
    'no effect: starts the layout program that is installed with it on a copy of one file, in a folder made for it that is taken away after; the program is given no network and no folder of the person where the system can keep it from them',
  'execution/execution-environment-sandbox/src/own-processes.ts':
    'no effect: reads which processes of this machine started which',
  'execution/execution-environment-sandbox/src/macos-seatbelt/':
    'no effect: compiles the rules of a sandbox, tries them on a program of its own that changes nothing, and reads which ports of this machine are in use; the command itself starts on the lease of the host provider',
  'execution/egress-proxy/src/':
    'gated: every connection is one a confined program makes on the lease of its call; it goes only after the guard of that call let its destination through and after the line of it was written down',
  'execution/browser-host-local/src/host-process.ts':
    'gated: the browser facility is used by a tool call after its start authority answered started; the host it starts answers only that process, and its pages load what the call asked for',
  'execution/browser-host-local/src/macos-seat.ts':
    'no effect: reads the seat of this machine (the front application, how the host is classed, the pasteboard count, a bundle plist) and changes none of it',
  'execution/screen/src/platforms.ts':
    'gated: the screen facility is used by a tool call after its start authority answered started',
  'computer/computer-host-local/src/helper.ts':
    'gated: the desktop facility is used by a tool call after its start authority answered started, and the helper is also started to show a stop the person left standing, which keeps everything from being done; it answers only this process, over a socket of this machine',
  'computer/computer-testbed/src/displays.ts':
    'not the server: the trials of the computer group put up displays that stand for those of a person with it',
  'computer/computer-testbed/src/outside.ts':
    'not the server: the trials of the computer group start the program that looks on from outside with it',
  'computer/computer-testbed/src/stage.ts':
    'not the server: the tests of the computer group start their own windows with it',
  'execution/video/src/index.ts':
    'gated for Files: ffprobe and ffmpeg run for Files open after its start authority answered started, and for video.transcribe inside the conversion of a medium the byte store already holds; either way they read a private copy of the bytes and reach no network',
  'workspace/workspace-copies-git/src/git-command.ts':
    'no effect: git merges what it was given in a private directory that goes away with the answer, and reaches no network',
  'mcp/mcp-host-local/src/':
    'gated for tool calls by the start authority; discovery and token traffic carry what the vault holds, and the vault is written before the facts',
  'storage/sqlite-provider/src/service.ts':
    "not gated: the socket carries the storage calls of the assembly's own processes over its own state directory, not an effect of a model or tool call",
  'calendar/calendar-local/src/sources/http.ts':
    'not gated: it reads fixed public addresses and tells nothing of storage',
  'harness-server/src/rows/mcp/callback-receiver.ts':
    'gated: the page says connected only after the gate (rows/mcp/oauth.ts)',
  'im/im-slack/src/':
    'gated: a message is given after the gate and after it was written down (im-local); hearing, looking for a message and reading tell nothing of storage',
  'goal/goal-plugin/src/rerun.ts': 'gated: the runner is wrapped by afterGate',
  'harness-server/src/rows/plugin-outbound/client.ts':
    'gated: the outbound port of plugins passes the gate before each send (rows/plugin-outbound/port.ts)',
  'harness-server/src/control-channel.ts':
    'not gated: it tells the operator the outcome of a row swap, nothing of a tenant',
}

const typeOnly = (text: string, index: number): boolean =>
  /^\s*import\s+type\b/.test(text.slice(text.lastIndexOf('\n', index) + 1, index + 12))

const siteOf = (path: string): string | undefined =>
  Object.keys(OUTBOUND_SITES).find(key => (key.endsWith('/') ? path.startsWith(key) : path === key))

export const outboundEffectsRegistered: Rule = {
  id: 'outbound-effects-registered',
  source: 'packages/storage/SPEC.md「落盘与过闸」：效果离开进程之前，已生效的写先落盘',
  description:
    '服务端源码里用到能对外的运行时原语（进程、网络）的文件要登记在 OUTBOUND_SITES，写明由哪道闸守着或为什么不用；登记了而不再用的要删',
  check(files) {
    const out: Violation[] = []
    const used = new Set<string>()
    for (const file of files) {
      if (!SERVER_SOURCE.test(file.path) || NOT_SERVER.test(file.path)) continue
      const found: number[] = []
      for (const ref of importsOf(file)) {
        if (ref.specifier === undefined || !OUTBOUND_MODULES.test(ref.specifier)) continue
        if (typeOnly(file.text, ref.index)) continue
        found.push(ref.index)
      }
      const views = viewsOf(file)
      for (const m of codeMatches(views, GLOBAL_FETCH)) found.push(m.index)
      for (const m of codeMatches(views, NEW_SOCKET)) found.push(m.index)
      if (found.length === 0) continue
      const key = siteOf(file.path)
      if (key !== undefined) {
        used.add(key)
        continue
      }
      out.push({
        rule: this.id,
        path: file.path,
        line: lineAt(file.text, Math.min(...found)),
        message:
          '用到了能对外的运行时原语而没有登记；在 OUTBOUND_SITES 写明它的效果由哪道闸守着，或为什么不用过闸',
      })
    }
    const scanned = new Set(files.map(file => file.path))
    for (const key of Object.keys(OUTBOUND_SITES)) {
      if (used.has(key)) continue
      const present = key.endsWith('/')
        ? [...scanned].some(path => path.startsWith(key))
        : scanned.has(key)
      if (!present) continue
      out.push({
        rule: this.id,
        path: key,
        line: 1,
        message: '登记在 OUTBOUND_SITES，但已经不用任何能对外的运行时原语；删掉这一条',
      })
    }
    return out
  },
}
