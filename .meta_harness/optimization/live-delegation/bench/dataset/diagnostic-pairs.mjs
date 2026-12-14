#!/usr/bin/env node
// Builds 120 matched pairs (240 single-turn scripts across en, fr, ru, ko, zh; 24 pairs per language) from MInDS-14
// (D21, CC BY 4.0 real 8 kHz human telephone speech). Each pair holds the exact same utterance twice:
//   - `<id>~real`: the original human phone recording, resampled to 24 kHz mono FLAC;
//   - `<id>~synth`: the exact transcription spoken by `gpt-4o-mini-tts-2025-12-15` at 24 kHz mono FLAC.
// Usage: node diagnostic-pairs.mjs --pool <pool.jsonl> --pool-dir <poolDir> --audio <audioDir> --out <diagnostic.jsonl>
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { ACCENT, hearing, misheard, shape, speechSpan, TTS_MODEL, VOICES } from './render.mjs'

const LANGS = ['en', 'fr', 'ru', 'ko', 'zh']
const PER_LANG = 24
const RATE = 24000
const SEED = 20261214
const sha = data => createHash('sha256').update(data).digest('hex')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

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
  throw new Error(`TTS failed for diagnostic pair (${voice})`)
}

function realToPcm24k(wavPath) {
  const raw = execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-i', wavPath, '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1'],
    { maxBuffer: 1 << 26 },
  )
  return raw.subarray(0, raw.length - (raw.length % 2))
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

async function main() {
  const { values } = parseArgs({
    options: {
      pool: { type: 'string' },
      'pool-dir': { type: 'string' },
      audio: { type: 'string' },
      out: { type: 'string' },
      jobs: { type: 'string', default: '8' },
    },
  })
  for (const need of ['pool', 'pool-dir', 'audio', 'out'])
    if (!values[need]) throw new Error(`--${need} is required`)
  if (!process.env.GPT_LIVE_API_KEY) throw new Error('GPT_LIVE_API_KEY is missing')

  const cacheDir = join(dirname(values.out), 'tts-cache')
  mkdirSync(cacheDir, { recursive: true })
  const byLang = Object.fromEntries(LANGS.map(l => [l, []]))
  for (const line of readFileSync(values.pool, 'utf8').split('\n')) {
    if (!line) continue
    const row = JSON.parse(line)
    if (
      row.src === 'D21' &&
      row.lang in byLang &&
      row.audio?.path &&
      row.text.length >= 10 &&
      row.text.length <= 140
    ) {
      byLang[row.lang].push(row)
    }
  }

  const random = mulberry32(SEED + 99)
  const chosen = []
  for (const lang of LANGS) {
    const pool = byLang[lang].slice()
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    for (const row of pool) {
      if (chosen.filter(x => x.lang === lang).length >= PER_LANG) break
      const pcm = realToPcm24k(join(values['pool-dir'], row.audio.path))
      const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)
      const span = speechSpan(samples)
      const durMs = Math.round((samples.length / RATE) * 1000)
      if (span !== null && durMs >= 1500 && durMs <= 12000) {
        chosen.push({ lang, row, pcm, speechEndMs: Math.round((span.last / RATE) * 1000) })
      }
    }
  }

  const scripts = []
  let next = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const idx = next++
        if (idx >= chosen.length) return
        const { lang, row, pcm, speechEndMs } = chosen[idx]
        const pairNum = String(idx + 1).padStart(3, '0')
        const fam = `d${pairNum}`
        const voice = VOICES[idx % VOICES.length]

        const realRel = join('diagnostic', lang, `${fam}_real.flac`)
        const realFile = join(values.audio, realRel)
        mkdirSync(dirname(realFile), { recursive: true })
        toFlac(pcm, realFile)

        const synthRaw = await synth(row.text, voice, ACCENT[lang], cacheDir)
        const shaped = shape(synthRaw, false, idx + 1)
        if (shaped === null) throw new Error(`silent synth on ${fam}`)
        const synthRel = join('diagnostic', lang, `${fam}_synth.flac`)
        const synthFile = join(values.audio, synthRel)
        toFlac(shaped.pcm, synthFile)

        const label = {
          tag: 'optional',
          sub: 'decline',
          rule: 'R-08',
          rVersion: 2,
          by: 'source-domain',
          votes: ['R-08', 'R-08', 'R-08'],
          intended: 'R-08',
        }
        const makeScript = (kind, rel, endMs, isSynth, v) => ({
          id: `${fam}.${lang}~${kind}`,
          family: fam,
          split: 'diagnostic',
          lang,
          shape: 'single',
          world: { definition: 'coding', k: 'coding', shared: [] },
          turns: [
            {
              id: `${fam}.${lang}~${kind}#1`,
              role: 'focal',
              text: row.text,
              label,
              origin: { how: 'verbatim', src: 'D21', srcId: row.srcId, of: null },
              natural: [5, 5],
              audio: rel,
              speechEndMs: endMs,
              voice: v,
              noisy: false,
              synthetic: isSynth,
              misheard: false,
              heardErrorRate: 0,
              worker: {
                result:
                  'I do not have access to bank accounts or personal financial services on this call.',
                delayMs: 4000,
                busy: false,
              },
            },
          ],
          events: [],
          generator: isSynth ? TTS_MODEL : 'human-telephone-8khz',
        })
        scripts.push(
          makeScript('real', realRel, speechEndMs, false, 'human'),
          makeScript('synth', synthRel, shaped.speechEndMs, true, voice),
        )
      }
    }),
  )
  scripts.sort((a, b) => (a.id < b.id ? -1 : 1))
  writeFileSync(values.out, scripts.map(s => JSON.stringify(s)).join('\n') + '\n')
  console.log(
    `built ${chosen.length} real-vs-synthetic pairs (${scripts.length} scripts) across ${LANGS.join(', ')}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
