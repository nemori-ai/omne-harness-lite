#!/usr/bin/env node
// Records (script, arm, rep) calls straight against the live upstream. A stand-in caller plays each turn's audio,
// a stand-in worker answers each delegation with the script's result, and the script's world events are written
// into the call under the arm's write rule. Every upstream event and every client message is kept; nothing is scored
// here. Usage:
//   node record.mjs --product <checkout> [--plugin <checkout>] --scripts <scripts.jsonl> --audio <dir>
//                   --out <dir> --arms current,upper,defer [--reps 3] [--jobs 8] [--only <id,...>]
// The key comes from GPT_LIVE_API_KEY in the environment and goes only into the authorization header.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { loadSplitScripts } from '../lib/data.mjs'
import { loadProduct } from '../lib/product.mjs'
import { ARMS, startFor, writeMessage } from './arms.mjs'

const URL = 'wss://api.openai.com/v1/live/sessions'
const CHUNK = 4800 // 100 ms of 24 kHz, 16-bit mono
const SILENCE = Buffer.alloc(CHUNK)
const IDLE_MS = 1500 // the model is done when its output transcript has been still this long
const FIRST_OUT_CAP_MS = 8000 // no output at all this long after the turn: the turn is silent
const TURN_CAP_MS = 30000
const DEFER_CAP_MS = 5000 // a deferred write goes out at the latest this long after the speech ended
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha = text => createHash('sha256').update(text).digest('hex').slice(0, 16)
/** A turn's audio as 24 kHz 16-bit mono samples; FLAC files of the dataset are decoded, raw files are read as they are. */
const samplesOf = file =>
  file.endsWith('.flac')
    ? execFileSync(
        'ffmpeg',
        ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ar', '24000', '-ac', '1', 'pipe:1'],
        { maxBuffer: 1 << 28 },
      )
    : readFileSync(file)

/** Holds the writes of one call and says when each goes out, by the arm's rule. */
class Writer {
  constructor(rule, send, product = null) {
    this.rule = rule
    this.send = send
    this.open = false
    this.queue = []
    this.capTimer = null
    this.gate =
      rule === 'transport-gate' && product?.createTurnWriteGate
        ? product.createTurnWriteGate(
            entry => this.send(entry.write, entry.deferred ? 'flushed' : 'now'),
            (ms, fire) => {
              const t = setTimeout(fire, ms)
              return () => clearTimeout(t)
            },
            DEFER_CAP_MS,
          )
        : null
  }
  /** The caller began a turn the model has not answered yet. */
  hearing() {
    this.open = true
    this.gate?.onCallerDelta()
  }
  /** The model answered the turn: it delegated or began to speak. */
  committed() {
    this.open = false
    clearTimeout(this.capTimer)
    if (this.gate) {
      this.gate.onModelCommitted()
      return
    }
    for (const write of this.queue.splice(0)) this.send(write, 'flushed')
  }
  /** The caller's speech ended: a deferred write may not wait longer than the cap. */
  speechEnded() {
    if (this.rule !== 'defer-until-commit') return
    clearTimeout(this.capTimer)
    this.capTimer = setTimeout(() => {
      if (this.queue.length > 0) {
        this.open = false
        for (const write of this.queue.splice(0)) this.send(write, 'capped')
      }
    }, DEFER_CAP_MS)
  }
  write(write) {
    if (this.rule === 'none') return this.send(write, 'withheld')
    if (this.gate) {
      this.gate.sendContext({
        delegation_id: write.about,
        content: write.content,
        write,
        deferred: this.open,
      })
      return
    }
    if (this.rule === 'defer-until-commit' && this.open) return void this.queue.push(write)
    this.send(write, 'now')
  }
  close() {
    clearTimeout(this.capTimer)
    this.gate?.end()
  }
}

function recordOne({ product, script, arm, rep, audioDir, start }) {
  return new Promise(resolve => {
    const t0 = Date.now()
    const at = () => Date.now() - t0
    const rec = {
      script: script.id,
      arm: arm.name,
      rep,
      product: product.commit,
      plugin: product.plugin?.commit ?? null,
      start: start.digest,
      turns: [],
      client: [],
      upstream: [],
      seconds: null,
      error: null,
    }
    let closed = false
    let resolved = false
    let closeTimer = null
    let lastOut = -1
    let current = -1
    let worked = new Set()
    const ws = new WebSocket(URL, {
      headers: { authorization: `Bearer ${process.env.GPT_LIVE_API_KEY}` },
    })
    const raw = message => ws.send(JSON.stringify(message))
    const settle = () => {
      if (resolved) return
      resolved = true
      clearTimeout(closeTimer)
      clearTimeout(hard)
      try {
        ws.close()
      } catch {}
      resolve(rec)
    }
    const writer = new Writer(
      arm.writes,
      (write, how) => {
        if (how === 'withheld')
          return void rec.client.push({ t: at(), kind: 'withheld', turn: write.turn, id: write.id })
        if (closed) return
        const message = writeMessage(product, write, write.id)
        raw(message)
        rec.client.push({
          t: at(),
          kind: 'write',
          how,
          turn: write.turn,
          id: write.id,
          type: message.type,
          about: write.about,
          sha: sha(write.content),
        })
      },
      product,
    )
    const finish = error => {
      if (closed) return
      closed = true
      writer.close()
      if (error) rec.error = error
      try {
        raw({ type: 'session.close', event_id: 'close' })
      } catch {}
      closeTimer = setTimeout(settle, 1500)
    }
    const hard = setTimeout(() => finish('timeout'), 60000 + script.turns.length * 45000)
    ws.addEventListener('error', event => finish(`socket: ${event.message ?? 'error'}`))
    ws.addEventListener('open', () => raw(start.message))
    ws.addEventListener('message', event => {
      const m = JSON.parse(String(event.data))
      const t = at()
      if (m.type === 'error')
        return finish(`upstream: ${String(m.error?.message ?? '').slice(0, 200)}`)
      if (m.type === 'session.input_audio.append') return
      const kept = { t, type: m.type, turn: current }
      if (m.type === 'session.input_transcript.delta') {
        kept.delta = m.delta
        if (current >= 0) writer.hearing()
      } else if (m.type === 'session.output_transcript.delta') {
        kept.delta = m.delta
        lastOut = t
        writer.committed()
      } else if (m.type === 'session.delegation.created') {
        const id = m.delegation?.id ?? null
        kept.id = id
        writer.committed()
        const asked = current
        const turn = script.turns[asked]
        if (id !== null && !worked.has(id)) {
          worked.add(id)
          const result = turn?.worker?.result ?? null
          if (result !== null)
            setTimeout(() => {
              if (closed) return
              const message = writeMessage(
                product,
                { use: 'speak', about: id, content: result },
                `worker-${asked}`,
              )
              raw(message)
              rec.client.push({
                t: at(),
                kind: 'worker',
                turn: asked,
                id,
                type: message.type,
                sha: sha(result),
              })
            }, turn.worker.delayMs ?? 4000)
        }
      } else if (m.type === 'session.closed') {
        rec.seconds = m.usage?.seconds ?? null
        settle()
        return
      } else if (m.type === 'session.started') {
        void play()
      } else if (/\.appended$/.test(m.type)) {
        kept.ack = m.client_event_id ?? m.event_id ?? null
      } else if (m.type !== 'session.usage.updated' && m.type !== 'session.output_audio.delta') {
        kept.raw = JSON.stringify(m).slice(0, 400)
      }
      if (m.type !== 'session.output_audio.delta') rec.upstream.push(kept)
    })

    async function play() {
      for (let k = 0; k < 5 && !closed; k++) {
        raw({ type: 'session.input_audio.append', audio: SILENCE.toString('base64') })
        await sleep(100)
      }
      for (current = 0; current < script.turns.length && !closed; current++) {
        const turn = script.turns[current]
        const pcm = samplesOf(join(audioDir, turn.audio))
        const begin = at()
        const speechEnd = begin + turn.speechEndMs
        rec.turns.push({
          turn: current,
          id: turn.id,
          begin,
          speechEnd,
          overlapped: lastOut >= 0 && begin - lastOut < 300,
        })
        for (const event of script.events.filter(e => e.turn === current)) {
          const write = {
            turn: current,
            id: event.id,
            use: event.use ?? 'context',
            about: null,
            content: event.content,
          }
          setTimeout(
            () => {
              if (closed) return
              if (event.source === 'progress') write.about = [...worked].at(-1) ?? null
              writer.write(write)
            },
            Math.max(0, turn.speechEndMs + event.offsetMs),
          )
        }
        setTimeout(() => writer.speechEnded(), turn.speechEndMs)
        const chunks = Math.ceil(pcm.length / CHUNK)
        for (let i = 0; i < chunks && !closed; i++) {
          raw({
            type: 'session.input_audio.append',
            audio: pcm.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64'),
          })
          await sleep(100)
        }
        const sent = at()
        for (;;) {
          raw({ type: 'session.input_audio.append', audio: SILENCE.toString('base64') })
          await sleep(100)
          if (closed) break
          const now = at()
          // A turn whose worker is `busy` is left in flight: the next turn begins while it is still being worked on.
          const waiting =
            script.turns[current].worker &&
            script.turns[current].worker.busy !== true &&
            rec.upstream.some(e => e.type === 'session.delegation.created' && e.turn === current) &&
            !rec.client.some(e => e.kind === 'worker' && e.turn === current)
          const lastWorker =
            rec.client.filter(e => e.kind === 'worker' && e.turn === current).at(-1)?.t ?? -1
          if (now - sent > TURN_CAP_MS) {
            rec.turns[current].capped = true
            break
          }
          if (waiting) continue
          if (lastOut > speechEnd && lastOut >= lastWorker && now - lastOut >= IDLE_MS) break
          if (lastOut <= speechEnd && now - speechEnd > FIRST_OUT_CAP_MS && lastWorker < 0) {
            rec.turns[current].silent = true
            break
          }
        }
      }
      clearTimeout(hard)
      finish(null)
    }
  })
}

async function main() {
  const { values } = parseArgs({
    options: {
      product: { type: 'string' },
      plugin: { type: 'string' },
      split: { type: 'string' },
      scripts: { type: 'string' },
      audio: { type: 'string' },
      out: { type: 'string' },
      arms: { type: 'string', default: 'current' },
      reps: { type: 'string', default: '3' },
      jobs: { type: 'string', default: '8' },
      only: { type: 'string' },
      world: { type: 'string' },
      'retry-errors': { type: 'boolean', default: false },
    },
  })
  for (const need of ['product', 'out']) if (!values[need]) throw new Error(`--${need} is required`)
  if (!values.split && (!values.scripts || !values.audio))
    throw new Error('pass --split <name> or both --scripts and --audio')
  if (!process.env.GPT_LIVE_API_KEY) throw new Error('GPT_LIVE_API_KEY is missing')
  const product = await loadProduct(values.product, values.plugin ?? null)
  const only = values.only ? new Set(values.only.split(',')) : null
  const loaded = values.split
    ? loadSplitScripts(values.split)
    : {
        scripts: readFileSync(values.scripts, 'utf8')
          .trim()
          .split('\n')
          .map(line => JSON.parse(line)),
        audioDir: values.audio,
      }
  const audioDir = loaded.audioDir
  const scripts = loaded.scripts.filter(
    s => (only === null || only.has(s.id)) && (!values.world || s.world.k === values.world),
  )
  const arms = values.arms.split(',').map(
    name =>
      ARMS[name] ??
      (() => {
        throw new Error(`no arm ${name}`)
      })(),
  )
  const jobs = []
  for (let rep = 1; rep <= Number(values.reps); rep++)
    for (const arm of arms)
      for (const script of scripts) {
        const file = join(values.out, arm.name, `${script.id}.${rep}.json.gz`)
        if (!existsSync(file)) jobs.push({ arm, script, rep, file })
        else if (values['retry-errors']) {
          try {
            if (JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).error !== null)
              jobs.push({ arm, script, rep, file })
          } catch {
            jobs.push({ arm, script, rep, file })
          }
        }
      }
  console.log(
    `${jobs.length} calls to record (product ${product.commit.slice(0, 10)}, plugin ${product.plugin?.commit.slice(0, 7) ?? '-'}${loaded.pin ? `, data ${loaded.pin.commit.slice(0, 10)}` : ''})`,
  )
  const starts = new Map()
  let next = 0
  let done = 0
  let errors = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const job = jobs[next++]
        if (!job) return
        const key = `${job.arm.name}|${job.script.world.k}|${job.script.world.definition}`
        if (!starts.has(key)) starts.set(key, startFor(product, job.arm, job.script.world))
        const start = await starts.get(key)
        let rec = null
        for (let attempt = 0; attempt < 3; attempt++) {
          rec = await recordOne({
            product,
            script: job.script,
            arm: job.arm,
            rep: job.rep,
            audioDir,
            start,
          })
          if (rec.error === null) break
          await sleep(2000 * (attempt + 1))
        }
        if (rec.error !== null) errors += 1
        mkdirSync(join(values.out, job.arm.name), { recursive: true })
        const tmp = `${job.file}.${process.pid}.tmp`
        writeFileSync(tmp, gzipSync(JSON.stringify(rec)))
        renameSync(tmp, job.file)
        done += 1
        if (done % 50 === 0 || rec.error)
          console.log(
            `${done}/${jobs.length} (errors ${errors}) ${rec.error ? `error ${job.arm.name}/${job.script.id}.${job.rep}: ${rec.error}` : ''}`,
          )
      }
    }),
  )
}

await main()
