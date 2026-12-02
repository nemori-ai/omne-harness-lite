import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Continuation, Driver } from './object.ts'

export const DSH_COMMIT = '841f76d3c51966375ebed9b25512ebce4ac02079'

const WORKER = join(
  'benchmarks',
  '.dsh-build',
  'agent-continuation',
  'profile-continuation.worker.js',
)

const BUILT: Continuation = {
  turns: 100,
  callsPerTurn: 8,
  fileBytes: 2048,
  inputBytes: 26,
  answer: { textBytes: 160, reasoningBytes: 240 },
}

const TIMEOUT_MS = 60_000

type Report = Readonly<{
  totalMs: number
  bootMs: number
  turnsMs: number
  closeMs: number
  requests: number
  toolCalls: number
}>

const sameWork = (work: Continuation): boolean =>
  work.turns === BUILT.turns &&
  work.callsPerTurn === BUILT.callsPerTurn &&
  work.fileBytes === BUILT.fileBytes &&
  work.inputBytes === BUILT.inputBytes &&
  work.answer.textBytes === BUILT.answer.textBytes &&
  work.answer.reasoningBytes === BUILT.answer.reasoningBytes

function reportOf(root: string, worker: string, directory: string): Promise<Report> {
  const env = { ...process.env }
  delete env['NODE_OPTIONS']
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, directory], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      const line = stdout
        .trim()
        .split('\n')
        .findLast(one => one.startsWith('{'))
      if (code !== 0 || line === undefined)
        reject(
          new Error(
            `the dsh worker ended with ${String(code ?? signal)}: ${stderr.trim().slice(-400)}`,
          ),
        )
      else resolve(JSON.parse(line) as Report)
    })
  })
}

export const dshOf = (root: string): Driver => ({
  id: 'dsh',
  title: `dsh at ${DSH_COMMIT.slice(0, 9)}: its own profile-continuation worker, the sdk-minimal profile driven through its SDK`,
  assembly: {
    object: 'dsh',
    commit: DSH_COMMIT,
    worker: 'benchmarks/agent-continuation profile-continuation',
    profile: 'sdk-minimal',
    sessions: 'jsonl, zstd',
    model: 'scripted adapter',
  },
  paths: [],
  limits: [
    'dsh: the worker its pnpm run build:bench built at the pinned commit runs as it is, under the Node of this checkout; a turn ends when its SDK returns the run, and the profile starting is not in the turns.',
    'dsh: the worker counts a call only when its result holds the text of the file, and fails unless every turn ended.',
  ],
  run: async (work, place) => {
    if (!sameWork(work))
      throw new Error(
        `dsh runs only the workload its worker was built with: ${JSON.stringify(BUILT)}`,
      )
    const head = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
    if (head.stdout.trim() !== DSH_COMMIT)
      throw new Error(`the dsh checkout at ${root} is not at the pinned commit ${DSH_COMMIT}`)
    const worker = join(root, WORKER)
    if (!existsSync(worker))
      throw new Error(`the dsh worker is not built: run pnpm run build:bench in ${root}`)
    const report = await reportOf(root, worker, place.dataDirectory)
    return {
      turns: work.turns,
      requests: report.requests,
      calls: report.toolCalls,
      turnsMs: report.turnsMs,
      eachTurnMs: null,
      startMs: report.bootMs,
      processorMs: null,
    }
  },
})
