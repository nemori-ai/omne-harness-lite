import { spawnSync } from 'node:child_process'
import { cpSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
  test as base,
} from '@playwright/test'
import {
  type GatewayAnswer,
  type GatewayScript,
  type ModelGateway,
  startModelGateway,
} from '../../harness-server/tests/fixtures/model-gateway.ts'
import {
  freePort,
  newScratch,
  operatorLayer,
  type ServerHandle,
  startServer,
  writeOperator,
} from '../../harness-server/tests/r9/support.ts'
import {
  appProcesses,
  checkLaunchInputs,
  freshUserDataDir,
  launchEnvironment,
  launchLocation,
  type LaunchTarget,
  launchSpec,
  removeUserDataDir,
} from '../scripts/launch.ts'
import { closeApplication, type MainProcess } from './close.ts'

export type Target = LaunchTarget
export const REPLY = 'hello from the e2e gateway'
/** A message with this in it gets, after a pause, a turn that asks the person one question. */
export const ASK_MARKER = 'ask-me-one-question'
/** A message with `show-extension:<name>` gets one turn calling OmneExtensions show for that plugin and echoing the tool result. */
export const SHOW_EXTENSION_MARKER = 'show-extension:'
/** A message with this in it gets a reply that begins and never ends: its turn stays under way. */
export const HOLD_MARKER = 'hold-this-turn-open'
/** A message with one of these gets that upstream failure for as long as the session keeps the model it began with. */
/** A message with this in it gets one turn that makes a short video with Models generate. */
export const VIDEO_MARKER = 'make-a-short-video'
/** What the turn says once the video is back: the video itself is the answer above this line. */
export const VIDEO_DONE = '纸船的视频做好了，就在上面。'
/** A message with this in it gets one turn that reads a sentence out with Models generate. */
export const AUDIO_MARKER = 'read-this-out-loud'
/** What the turn says once the speech is back. */
export const AUDIO_DONE = '读好了，就在上面。'
/** A message with this in it gets one turn that writes a piece of music with Models generate. */
export const MUSIC_MARKER = 'write-a-piece-of-music'
/** What the turn says once the music is back. */
export const MUSIC_DONE = '音乐写好了，就在上面。'
export const UPSTREAM_FAILURES = {
  'upstream-answers-429': 429,
  'upstream-answers-502': 502,
  'upstream-answers-401': 401,
} as const
const ASK_PAUSE_MS = 3_000
const ASK_ARGUMENTS = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: 'Which port should the dev server use?',
        description: 'Port 8080 is taken.',
        options: [
          { label: '8081', description: 'The next free port.' },
          { label: '3000', description: 'The default port.' },
        ],
      },
    ],
  },
})

/** The processes of a target still running, helpers included; a failed listing throws. */
export function targetProcesses(target: Target): number[] {
  const { command, processDir } = launchLocation(target)
  return appProcesses(command, processDir)
}

/** The main window: the first window that is not the widget host page, the desk layer or a widget. */
async function mainWindowOf(app: ElectronApplication): Promise<Page> {
  const other = /\/(widget|desk|shot)\.html|^about:blank$/u
  const find = () => app.windows().find(page => page.url() !== '' && !other.test(page.url()))
  await expect.poll(() => find() !== undefined, { timeout: 60_000 }).toBe(true)
  return find() as Page
}

export type Launched = Readonly<{
  app: ElectronApplication
  page: Page
  pid: number
  close: () => Promise<void>
}>

// A launch whose exit is unconfirmed takes its directory off this list, so the fixture keeps it.
const removableProfiles = new Set<string>()

/** What a test adds to a launch: variables of its own, and a place to keep what the main process writes. */
export type LaunchExtra = Readonly<{ env?: Record<string, string>; output?: string[] }>

/** A second start of the app on the same user data: it hands its command line to the one running, and leaves. */
export function secondInstance(target: Target, userDataDir: string, args: readonly string[]): void {
  const spec = launchSpec(target, 'test', { userDataDir })
  const done = spawnSync(spec.command, [...spec.args, ...args], {
    cwd: spec.cwd,
    env: launchEnvironment(process.env),
    timeout: 60_000,
  })
  if (done.error !== undefined) throw done.error
}

async function launch(
  target: Target,
  userDataDir: string,
  server: string,
  extra: LaunchExtra = {},
): Promise<Launched> {
  const spec = launchSpec(target, 'test', { userDataDir })
  await checkLaunchInputs(spec)
  const app = await electron.launch({
    executablePath: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    env: launchEnvironment(process.env, { OMNE_SERVER: server, ...extra.env }),
    chromiumSandbox: !spec.args.includes('--no-sandbox'),
  })
  const launcher = app.process()
  launcher.stdout?.on('data', (chunk: Buffer) => extra.output?.push(chunk.toString('utf8')))
  let main: MainProcess | undefined
  const close = () =>
    closeApplication(app, launcher, main, () => {
      removableProfiles.delete(userDataDir)
      process.stderr.write(`e2e: exit unconfirmed; keeping user data in ${userDataDir}\n`)
    })
  try {
    // On Windows Playwright may start Electron through a separate launcher process.
    main = await app.evaluate(() => {
      const created = process.platform === 'win32' ? process.getCreationTime() : null
      return { pid: process.pid, ...(created === null ? {} : { startedAt: Math.trunc(created) }) }
    })
    if (main.pid !== launcher.pid && (process.platform !== 'win32' || main.startedAt === undefined))
      throw new Error('cannot verify the identity of the launched Electron main process')
    const page = await mainWindowOf(app)
    const reported = await app.evaluate(() => globalThis.desktopBuildProfile)
    if (reported !== 'test')
      throw new Error(`the app reports build profile ${reported}, expected test`)
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    if (realpathSync(userData) !== realpathSync(userDataDir))
      throw new Error(`the app runs on user data ${userData}, not on ${userDataDir}`)
    if (process.platform === 'linux') {
      const store = await app.evaluate(({ safeStorage }) => safeStorage.getSelectedStorageBackend())
      if (store !== 'basic_text')
        throw new Error(`the app keeps its secrets in ${store}, not the basic store`)
    }
    return { app, page, pid: main.pid, close }
  } catch (failure) {
    await close().catch((closeFailure: unknown) => {
      process.stderr.write(`e2e: cleanup after a failed launch: ${String(closeFailure)}\n`)
    })
    throw failure
  }
}

/** The generation the video turn asks for, and the scripted interface that answers it. */
const VIDEO_MODEL = 'google/veo-3.1-lite'
const VIDEO_JOB = 'gen-vid-e2e-1'
const VIDEO_CALL_ID = 'call_video_e2e'
const VIDEO_POLL = `/api/v1/videos/${VIDEO_JOB}`
const VIDEO_CONTENT = `${VIDEO_POLL}/content`
const VIDEO_SAMPLE = readFileSync(new URL('./fixtures/video/sample.mp4', import.meta.url))
const VIDEO_ARGUMENTS = JSON.stringify({
  command: 'generate',
  intent: 'make a short video',
  params: {
    model: VIDEO_MODEL,
    parameters: {
      prompt: 'a paper boat drifting on a calm lake at sunset',
      durationSeconds: '4',
      resolution: '720p',
    },
  },
})

/** Whether a request names the video model: the videos interface is addressed as routed, the body names the model. */
function namesVideo(request: Parameters<GatewayScript>[0]): boolean {
  try {
    const sent: unknown = JSON.parse(request.rawBody)
    return typeof sent === 'object' && sent !== null && Reflect.get(sent, 'model') === VIDEO_MODEL
  } catch {
    return false
  }
}

/** The videos interface a video turn is answered on: one submission, one completed job, its video. */
function videoInterface(request: Parameters<GatewayScript>[0]): GatewayAnswer | null {
  if (
    request.method === 'POST' &&
    request.path === '/api/v1/chat/completions' &&
    namesVideo(request)
  )
    return {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        id: VIDEO_JOB,
        polling_url: `${request.origin}${VIDEO_POLL}`,
        status: 'pending',
      }),
    }
  if (request.method === 'GET' && request.path === VIDEO_POLL)
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'completed',
        unsigned_urls: [`${request.origin}${VIDEO_CONTENT}?index=0`],
        urls: [`${request.origin}/api/v1/videos/media/token`],
        usage: { cost: 0.12, is_byok: false },
      }),
    }
  if (request.method === 'GET' && request.path === VIDEO_CONTENT)
    return {
      status: 200,
      contentType: 'video/mp4',
      body: VIDEO_SAMPLE as unknown as string,
    }
  return null
}

/** The speech turn and the music turn, and the stand-in interfaces that answer them. */
const SPEECH_MODEL = 'google/gemini-3.8-flash-tts'
const SPEECH_REQUEST = 'gen-tts-e2e-1'
const SPEECH_CALL_ID = 'call_audio_e2e'
const SPEECH_SAMPLE = readFileSync(new URL('./fixtures/audio/speech.wav', import.meta.url))
const SPEECH_ARGUMENTS = JSON.stringify({
  command: 'generate',
  intent: 'read this sentence out loud',
  params: {
    model: SPEECH_MODEL,
    parameters: { text: 'the kettle is on and the tea is ready', voice: 'Kore' },
  },
})
const MUSIC_MODEL = 'fal-ai/minimax-music/v2.6'
const MUSIC_JOB = 'gen-mus-e2e-1'
const MUSIC_CALL_ID = 'call_music_e2e'
const MUSIC_STATUS = '/fal-music-e2e/status'
const MUSIC_RESULT = '/fal-music-e2e/result'
const MUSIC_CONTENT = '/fal-music-e2e/output.mp3'
const MUSIC_SAMPLE = readFileSync(new URL('./fixtures/audio/music.mp3', import.meta.url))
const MUSIC_ARGUMENTS = JSON.stringify({
  command: 'generate',
  intent: 'write a piece of music',
  params: { model: MUSIC_MODEL, parameters: { prompt: 'a slow waltz for a winter evening' } },
})

/** The speech and music interfaces a turn is answered on, as the routes send them. */
function audioInterface(request: Parameters<GatewayScript>[0]): GatewayAnswer | null {
  if (request.method === 'POST' && request.path === '/api/v1/chat/completions') {
    let sent: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(request.rawBody)
      if (typeof parsed === 'object' && parsed !== null) sent = parsed as Record<string, unknown>
    } catch {}
    if (sent !== null && typeof sent['input'] === 'string')
      return {
        status: 200,
        contentType: 'audio/wav',
        body: SPEECH_SAMPLE as unknown as string,
        headers: { 'x-generation-id': SPEECH_REQUEST },
      }
  }
  if (request.method === 'GET' && request.path === '/api/v1/generation')
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { total_cost: 0.0004, provider_name: 'openai' } }),
    }
  if (request.method === 'POST' && request.path === `/api/v1/chat/completions/${MUSIC_MODEL}`)
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'IN_QUEUE',
        request_id: MUSIC_JOB,
        status_url: `${request.origin}${MUSIC_STATUS}`,
        response_url: `${request.origin}${MUSIC_RESULT}`,
        logs: null,
        metrics: {},
        queue_position: 1,
      }),
    }
  if (request.method === 'GET' && request.path === MUSIC_STATUS)
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'COMPLETED' }),
    }
  if (request.method === 'GET' && request.path === MUSIC_RESULT)
    return {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        audio: {
          url: `${request.origin}${MUSIC_CONTENT}`,
          content_type: 'audio/mpeg',
          file_name: 'output.mp3',
          file_size: MUSIC_SAMPLE.byteLength,
        },
      }),
      headers: { 'x-fal-billable-units': '1' },
    }
  if (request.method === 'GET' && request.path === MUSIC_CONTENT)
    return { status: 200, contentType: 'audio/mpeg', body: MUSIC_SAMPLE as unknown as string }
  return null
}

let firstModel: string | undefined

function failureOf(body: string, model: string) {
  const marked = Object.entries(UPSTREAM_FAILURES).find(([marker]) => body.includes(marker))
  if (marked === undefined) return undefined
  firstModel ??= model
  if (model !== firstModel) return undefined
  const [, status] = marked
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify({ error: { message: 'e2e gateway: upstream failure', code: status } }),
  }
}

/** Quits the way a person does, so `before-quit` flushes the cookies, and waits for the process. */
export const quit = ({ close }: Launched): Promise<void> => close()

/**
 * A real server with a stand-in model gateway that answers every request with `REPLY`. Given `pluginsFrom`, its
 * subdirectories are copied into a fresh directory that the `plugin-access` row serves as its dev directory.
 */
async function startStack(
  pluginsFrom?: string,
  startupTimeoutMs?: number,
  profile: 'daemon' | 'single' = 'daemon',
): Promise<{ origin: string; stop(): Promise<void> }> {
  const scratch = newScratch('desktop-e2e-')
  let gateway: ModelGateway | undefined
  let server: ServerHandle | undefined
  try {
    gateway = await startModelGateway(async request => {
      const { body } = request
      const answered = videoInterface(request) ?? audioInterface(request)
      if (answered !== null) return answered
      const model = JSON.parse(body).model ?? 'm'
      const failing = failureOf(body, model)
      if (failing !== undefined) return failing
      if (body.includes(AUDIO_MARKER) && !body.includes(SPEECH_CALL_ID)) {
        const call = {
          index: 0,
          id: SPEECH_CALL_ID,
          type: 'function',
          function: { name: 'Models', arguments: SPEECH_ARGUMENTS },
        }
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: [
            { model, provider: 'OpenAI', choices: [{ delta: { tool_calls: [call] } }] },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]
            .map(event => `data: ${JSON.stringify(event)}\n\n`)
            .concat('data: [DONE]\n\n')
            .join(''),
        }
      }
      if (body.includes(MUSIC_MARKER) && !body.includes(MUSIC_CALL_ID)) {
        const call = {
          index: 0,
          id: MUSIC_CALL_ID,
          type: 'function',
          function: { name: 'Models', arguments: MUSIC_ARGUMENTS },
        }
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: [
            { model, provider: 'OpenAI', choices: [{ delta: { tool_calls: [call] } }] },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]
            .map(event => `data: ${JSON.stringify(event)}\n\n`)
            .concat('data: [DONE]\n\n')
            .join(''),
        }
      }
      if (body.includes(VIDEO_MARKER) && !body.includes(VIDEO_CALL_ID)) {
        const call = {
          index: 0,
          id: VIDEO_CALL_ID,
          type: 'function',
          function: { name: 'Models', arguments: VIDEO_ARGUMENTS },
        }
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: [
            { model, provider: 'OpenAI', choices: [{ delta: { tool_calls: [call] } }] },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]
            .map(event => `data: ${JSON.stringify(event)}\n\n`)
            .concat('data: [DONE]\n\n')
            .join(''),
        }
      }
      const showMatch = /show-extension:([a-z0-9-]+)/u.exec(body)
      if (showMatch !== null) {
        const pluginName = showMatch[1]!
        const callId = `call_show_ext_${pluginName}`
        const parsed = JSON.parse(body) as {
          messages?: { role?: string; tool_call_id?: string; content?: unknown }[]
        }
        const toolMsg = (parsed.messages ?? []).find(
          m => m.role === 'tool' && m.tool_call_id === callId,
        )
        const events =
          toolMsg === undefined
            ? [
                {
                  model,
                  provider: 'OpenAI',
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: callId,
                            type: 'function',
                            function: {
                              name: 'OmneExtensions',
                              arguments: JSON.stringify({
                                command: 'show',
                                params: { category: 'plugin', name: pluginName },
                              }),
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
                { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
              ]
            : [
                {
                  model,
                  provider: 'OpenAI',
                  choices: [
                    {
                      delta: {
                        content:
                          typeof toolMsg.content === 'string'
                            ? toolMsg.content
                            : JSON.stringify(toolMsg.content),
                      },
                    },
                  ],
                },
                { choices: [{ delta: {}, finish_reason: 'stop' }] },
              ]
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: events
            .map(event => `data: ${JSON.stringify(event)}\n\n`)
            .concat('data: [DONE]\n\n')
            .join(''),
        }
      }
      if (body.includes(HOLD_MARKER))
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify({ model, provider: 'OpenAI', choices: [{ delta: { content: '' } }] })}\n\n`,
          rest: { after: new Promise<void>(() => undefined), body: '' },
        }
      const asks = body.includes(ASK_MARKER) && body.includes('"Ask"')
      if (asks) await new Promise(done => setTimeout(done, ASK_PAUSE_MS))
      const call = {
        index: 0,
        id: 'call_ask_e2e',
        type: 'function',
        function: { name: 'Ask', arguments: ASK_ARGUMENTS },
      }
      const events = asks
        ? [
            { model, provider: 'OpenAI', choices: [{ delta: { tool_calls: [call] } }] },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]
        : [
            {
              model,
              provider: 'OpenAI',
              choices: [
                {
                  delta: {
                    content:
                      body.includes(VIDEO_MARKER) && body.includes(VIDEO_CALL_ID)
                        ? VIDEO_DONE
                        : body.includes(AUDIO_MARKER) && body.includes(SPEECH_CALL_ID)
                          ? AUDIO_DONE
                          : body.includes(MUSIC_MARKER) && body.includes(MUSIC_CALL_ID)
                            ? MUSIC_DONE
                            : REPLY,
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]
      return {
        status: 200,
        contentType: 'text/event-stream',
        body: events
          .map(event => `data: ${JSON.stringify(event)}\n\n`)
          .concat('data: [DONE]\n\n')
          .join(''),
      }
    })
    const port = await freePort()
    const operatorPath = `${scratch.base}/operator.json`
    const layer = operatorLayer({ storageRoot: scratch.storageRoot, port, modelRoute: gateway.url })
    if (pluginsFrom !== undefined) {
      const devDirectory = join(scratch.base, 'plugins')
      cpSync(pluginsFrom, devDirectory, { recursive: true })
      ;(layer as { ops: unknown[] }).ops.push({
        kind: 'replace',
        id: 'plugin-access',
        config: { devDirectory },
      })
    }
    writeOperator(operatorPath, layer)
    const startupAt =
      /* wall-clock: operation-timing -- measures the test server startup duration */ performance.now()
    server = await startServer({
      ...(startupTimeoutMs === undefined ? {} : { startupTimeoutMs }),
      profile,
      stateRoot: scratch.stateRoot,
      operatorPath,
      port,
      extraCaPath: gateway.certPath,
    })
    const report = server.records().find(record => record['kind'] === 'startup-result')
    if (startupTimeoutMs !== undefined)
      process.stderr.write(
        JSON.stringify({
          kind: 'desktop-startup-evidence',
          elapsedMs:
            /* wall-clock: operation-timing -- reports the test server startup duration */ performance.now() -
            startupAt,
          report,
        }) + '\n',
      )
    if (report?.['accepting'] !== true) {
      await server.stop().catch(() => {})
      throw new Error(`desktop server did not accept startup: ${JSON.stringify(report)}`)
    }
  } catch (failure) {
    await gateway?.close()
    scratch.remove()
    throw failure
  }
  const [started, stub] = [server, gateway]
  return {
    origin: `http://127.0.0.1:${started.port}`,
    async stop() {
      await started.stop().catch(() => {})
      await stub.close().catch(() => {})
      scratch.remove()
    },
  }
}

type Fixtures = { userDataDir: string; launchApp: (extra?: LaunchExtra) => Promise<Launched> }
type Options = { target: Target }
type Worker = {
  server: string
  pluginsFrom: string | undefined
  startupTimeoutMs: number | undefined
  serverProfile: 'daemon' | 'single'
}

export const test = base.extend<Fixtures & Options, Worker>({
  target: ['unpackaged', { option: true }],
  pluginsFrom: [undefined, { option: true, scope: 'worker' }],
  startupTimeoutMs: [undefined, { option: true, scope: 'worker' }],
  serverProfile: ['daemon', { option: true, scope: 'worker' }],
  server: [
    async ({ pluginsFrom, startupTimeoutMs, serverProfile }, provide) => {
      const stack = await startStack(pluginsFrom, startupTimeoutMs, serverProfile)
      await provide(stack.origin)
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
  userDataDir: async ({}, provide) => {
    const directory = freshUserDataDir('e2e')
    removableProfiles.add(directory)
    try {
      await provide(directory)
    } finally {
      if (removableProfiles.delete(directory)) removeUserDataDir(directory)
    }
  },
  launchApp: async ({ target, server, userDataDir }, provide) => {
    const launched: Launched[] = []
    await provide(async extra => {
      const app = await launch(target, userDataDir, server, extra)
      launched.push(app)
      return app
    })
    const failures: unknown[] = []
    for (const app of launched)
      try {
        await quit(app)
      } catch (failure) {
        failures.push(failure)
      }
    if (failures.length > 0)
      throw new AggregateError(failures, 'could not close every test app cleanly')
  },
})

export { expect } from '@playwright/test'
