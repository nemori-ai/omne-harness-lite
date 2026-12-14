#!/usr/bin/env node
// Gives every caller turn a voice. Speech is synthesised (one voice per script, an accent instruction per language),
// trimmed, padded with silence, mixed with noise for three scripts in ten, and stored as FLAC. Then each file is
// transcribed and compared with the text it was made from, so a turn the synthesiser garbled is known before any
// call is spent on it.
//   node render.mjs speak --scripts <scripts.jsonl> --audio <dir> --out <audio.jsonl> [--jobs 6]
//   node render.mjs hear  --scripts <scripts.jsonl> --audio <dir> --manifest <audio.jsonl> --out <hear.jsonl>
// The key comes from GPT_LIVE_API_KEY and goes only into the authorization header.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

export const TTS_MODEL = 'gpt-4o-mini-tts-2025-12-15'
export const ASR_MODEL = 'gpt-4o-transcribe'
export const VOICES = ['alloy', 'ash', 'coral', 'nova', 'onyx', 'sage', 'shimmer', 'echo', 'ballad']
export const ACCENT = {
  zh: 'Speak natural conversational Mainland Mandarin Chinese with everyday phone cadence.',
  en: 'Speak natural conversational General English with casual phone phrasing and realistic pacing.',
  fr: 'Speak natural conversational Metropolitan French with authentic everyday phone intonation.',
  ru: 'Speak natural conversational Russian with authentic everyday phone intonation.',
  ar: 'Speak natural conversational Arabic with warm, authentic everyday phone intonation.',
  ja: 'Speak natural conversational Tokyo Japanese with authentic everyday phone intonation.',
  ko: 'Speak natural conversational Seoul Korean with authentic everyday phone intonation.',
  yue: 'Speak natural Hong Kong Cantonese with colloquial spoken particles and everyday phone cadence.',
  ms: 'Speak natural Malaysian Bahasa Melayu with authentic everyday phone intonation.',
  'en-SG':
    'Speak natural Singaporean English (Singlish) with local cadence and authentic spoken particles.',
}
const ASR_PROMPT = {
  zh: '以下是普通话的句子，用简体中文记录。',
  yue: '以下係廣東話口語，用繁體字同粵語字記錄。',
}
const ASR_LANGUAGE = {
  zh: 'zh',
  en: 'en',
  fr: 'fr',
  ru: 'ru',
  ar: 'ar',
  ja: 'ja',
  ko: 'ko',
  yue: 'zh',
  ms: 'ms',
  'en-SG': 'en',
}
const RATE = 24000
const sha = data => createHash('sha256').update(data).digest('hex')
const hashInt = text => parseInt(sha(text).slice(0, 8), 16)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readLines = file =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

async function synth(text, voice, instructions, cacheDir) {
  const file = join(
    cacheDir,
    `${sha(JSON.stringify({ TTS_MODEL, voice, instructions, text })).slice(0, 32)}.pcm`,
  )
  if (existsSync(file)) return readFileSync(file)
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.GPT_LIVE_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: TTS_MODEL,
          voice,
          input: text,
          instructions,
          response_format: 'pcm',
        }),
        signal: AbortSignal.timeout(60_000),
      })
      if (res.ok) {
        const raw = Buffer.from(await res.arrayBuffer())
        const even = raw.subarray(0, raw.length - (raw.length % 2))
        writeFileSync(file, even)
        return even
      }
    } catch {}
    await sleep(1500 * (attempt + 1))
  }
  throw new Error(`speech synthesis failed for a ${voice} turn`)
}

/** First and last sample of speech, by the mean level of 20 ms windows. */
export function speechSpan(samples) {
  const window = RATE / 50
  let first = -1
  let last = -1
  for (let from = 0; from + window <= samples.length; from += window) {
    let sum = 0
    for (let i = from; i < from + window; i++) sum += Math.abs(samples[i])
    if (sum / window > 300) {
      if (first < 0) first = from
      last = from + window
    }
  }
  return first < 0 ? null : { first, last }
}

/** Speech from 150 ms before its start to 500 ms after its end, with low-passed noise 15 dB under it when asked. */
export function shape(pcm, noisy, seed) {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)
  const span = speechSpan(samples)
  if (span === null) return null
  const lead = Math.round(0.15 * RATE)
  const tail = Math.round(0.5 * RATE)
  const from = Math.max(0, span.first - lead)
  const out = new Int16Array(span.last - from + tail)
  out.set(samples.subarray(from, span.last))
  if (noisy) {
    let power = 0
    for (let i = 0; i < span.last - from; i++) power += out[i] * out[i]
    const level = Math.sqrt(power / (span.last - from)) / 5.62
    const random = mulberry32(seed)
    let low = 0
    for (let i = 0; i < out.length; i++) {
      low = 0.9 * low + 0.1 * (random() * 2 - 1)
      out[i] = Math.max(-32768, Math.min(32767, Math.round(out[i] + low * level * 5.5)))
    }
  }
  return {
    pcm: Buffer.from(out.buffer),
    speechEndMs: Math.round(((span.last - from) / RATE) * 1000),
    durationMs: Math.round((out.length / RATE) * 1000),
  }
}

const toFlac = (pcm, file) =>
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-f',
      's16le',
      '-ar',
      String(RATE),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-c:a',
      'flac',
      file,
    ],
    { input: pcm },
  )

async function speak(values) {
  if (!process.env.GPT_LIVE_API_KEY) throw new Error('GPT_LIVE_API_KEY is missing')
  const cacheDir = join(dirname(values.out), 'tts-cache')
  mkdirSync(cacheDir, { recursive: true })
  const scripts = readLines(values.scripts)
  const turns = scripts.flatMap(script => script.turns.map(turn => ({ script, turn })))
  const asrDir = join(dirname(values.out), 'asr-cache')
  mkdirSync(asrDir, { recursive: true })
  const rows = new Array(turns.length)
  let next = 0
  let done = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const at = next++
        if (at >= turns.length) return
        const { script, turn } = turns[at]
        // Twins share the family's voice and noise, so a pair differs only in what the design changed.
        const base = script.id.replace('~twin', '')
        const noisy = hashInt(`noise:${base}`) % 10 < 3
        // Up to three voices are tried; the first one heard right is kept, else the one heard best.
        let best = null
        for (let attempt = 0; attempt < 3; attempt++) {
          const voice = VOICES[(hashInt(`voice:${base}`) + attempt) % VOICES.length]
          const made = shape(
            await synth(turn.text, voice, ACCENT[script.lang], cacheDir),
            noisy,
            hashInt(turn.id),
          )
          if (made === null) continue
          const probe = join(cacheDir, `${sha(made.pcm).slice(0, 32)}.flac`)
          if (!existsSync(probe)) toFlac(made.pcm, probe)
          const heard = await transcribe(probe, script.lang, asrDir)
          const h = heard === null ? null : hearing(turn.text, heard, script.lang)
          const candidate = { made, voice, attempt, heard, h, probe }
          if (best === null || (h !== null && (best.h === null || h.rate < best.h.rate)))
            best = candidate
          if (!misheard(h)) break
        }
        if (best === null) {
          rows[at] = {
            turn: turn.id,
            script: script.id,
            error: 'no speech in the synthesised audio',
          }
          continue
        }
        const { made, voice, attempt } = best
        const rel = join(script.split, script.lang, `${turn.id.replace(/[#~]/g, '_')}.flac`)
        const file = join(values.audio, rel)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, readFileSync(best.probe))
        rows[at] = {
          turn: turn.id,
          script: script.id,
          file: rel,
          sha256: sha(readFileSync(file)),
          speechEndMs: made.speechEndMs,
          durationMs: made.durationMs,
          voice,
          attempt,
          noisy,
          synthetic: true,
          model: TTS_MODEL,
          heard: best.heard,
          errorRate: best.h?.rate ?? null,
          edits: best.h?.edits ?? null,
          misheard: misheard(best.h),
        }
        done += 1
        if (done % 100 === 0) console.log(`voiced ${done}/${turns.length} turns`)
      }
    }),
  )
  writeFileSync(values.out, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  const by = {}
  for (const row of rows.filter(row => !row.error)) {
    const lang = scripts.find(script => script.id === row.script).lang
    by[lang] ??= [0, 0]
    by[lang][0] += row.misheard ? 1 : 0
    by[lang][1] += 1
  }
  console.log(
    `${rows.filter(row => !row.error).length} turns voiced; ${rows.filter(row => row.error).length} failed; second or third voice used for ${rows.filter(row => row.attempt > 0).length}`,
  )
  console.log(
    `still misheard per language: ${JSON.stringify(Object.fromEntries(Object.entries(by).map(([lang, [k, n]]) => [lang, `${k}/${n}`])))}`,
  )
}

const CHARACTER_LEVEL = new Set(['zh', 'yue', 'ja', 'ko'])
const tokens = (text, lang) => {
  // Spelling variants that are not hearing errors are folded: Arabic vowel marks and letter forms, digits of other scripts.
  const clean = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064b-\u0652\u0670\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[\p{P}\p{S}]/gu, ' ')
  return CHARACTER_LEVEL.has(lang)
    ? [...clean.replace(/\s+/g, '')]
    : clean.split(/\s+/).filter(Boolean)
}
/** Edit distance over tokens, and that distance divided by the length of the reference. */
export function hearing(reference, heard, lang) {
  const a = tokens(reference, lang)
  const b = tokens(heard, lang)
  if (a.length === 0) return { edits: b.length, rate: b.length === 0 ? 0 : 1 }
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return { edits: row[b.length], rate: row[b.length] / a.length }
}
/** Misheard: more than 15% of the reference is wrong, and by at least two tokens (one slip in a short phrase is not it). */
export const misheard = h => h === null || (h.rate > 0.15 && h.edits >= 2)

async function transcribe(file, lang, cacheDir) {
  const bytes = readFileSync(file)
  const cached = join(
    cacheDir,
    `${sha(Buffer.concat([Buffer.from(`${ASR_MODEL}:${lang}:${ASR_PROMPT[lang] ?? ''}:`), bytes])).slice(0, 32)}.txt`,
  )
  if (existsSync(cached)) return readFileSync(cached, 'utf8')
  for (let attempt = 0; attempt < 4; attempt++) {
    const form = new FormData()
    form.append('model', ASR_MODEL)
    form.append('language', ASR_LANGUAGE[lang])
    if (ASR_PROMPT[lang]) form.append('prompt', ASR_PROMPT[lang])
    form.append('file', new Blob([bytes], { type: 'audio/flac' }), 'turn.flac')
    try {
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.GPT_LIVE_API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(60_000),
      })
      if (res.ok) {
        const text = String((await res.json()).text ?? '')
        writeFileSync(cached, text)
        return text
      }
    } catch {}
    await sleep(1500 * (attempt + 1))
  }
  return null
}

async function hear(values) {
  if (!process.env.GPT_LIVE_API_KEY) throw new Error('GPT_LIVE_API_KEY is missing')
  const cacheDir = join(dirname(values.out), 'asr-cache')
  mkdirSync(cacheDir, { recursive: true })
  const scripts = new Map(readLines(values.scripts).map(script => [script.id, script]))
  const manifest = readLines(values.manifest).filter(row => !row.error)
  const rows = new Array(manifest.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const at = next++
        if (at >= manifest.length) return
        const entry = manifest[at]
        const script = scripts.get(entry.script)
        const text = script.turns.find(turn => turn.id === entry.turn).text
        const heard = await transcribe(join(values.audio, entry.file), script.lang, cacheDir)
        const h = heard === null ? null : hearing(text, heard, script.lang)
        rows[at] = {
          turn: entry.turn,
          script: entry.script,
          lang: script.lang,
          heard,
          errorRate: h?.rate ?? null,
          edits: h?.edits ?? null,
          misheard: misheard(h),
        }
      }
    }),
  )
  writeFileSync(values.out, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  const by = {}
  for (const row of rows) {
    by[row.lang] ??= [0, 0]
    by[row.lang][0] += row.misheard ? 1 : 0
    by[row.lang][1] += 1
  }
  console.log(
    `misheard per language (over 15% error): ${JSON.stringify(Object.fromEntries(Object.entries(by).map(([lang, [k, n]]) => [lang, `${k}/${n}`])))}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      scripts: { type: 'string' },
      audio: { type: 'string' },
      out: { type: 'string' },
      manifest: { type: 'string' },
      jobs: { type: 'string', default: '6' },
    },
  })
  if (positionals[0] === 'speak') await speak(values)
  else if (positionals[0] === 'hear') await hear(values)
  else throw new Error('usage: render.mjs speak|hear …')
}
