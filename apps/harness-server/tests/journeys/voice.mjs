// The person's voice on a call: a script of silences and English sentences made into one WAV, 16-bit mono at
// 48 kHz, that the test profile's fake microphone plays once. macOS `say` speaks, `afconvert` converts.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RATE = 48_000

/** The samples of a WAV `afconvert` wrote: the bytes of its `data` chunk. */
function samplesOf(wav) {
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString('ascii', at, at + 4)
    const size = wav.readUInt32LE(at + 4)
    if (id === 'data') return wav.subarray(at + 8, at + 8 + size)
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

function header(bytes) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + bytes, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(bytes, 40)
  return head
}

/**
 * Writes `out` from `script`: `{ silence: seconds }` or `{ say: text }`, in order. Answers when each sentence
 * starts and ends, in seconds from the start of the file, and the length of the file.
 */
export function speechWav(script, out, { rate = 150, voice } = {}) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'omne-voice-')))
  try {
    const parts = []
    const said = []
    let seconds = 0
    script.forEach((part, index) => {
      if (part.silence !== undefined) {
        const bytes = Math.round(part.silence * RATE) * 2
        parts.push(Buffer.alloc(bytes))
        seconds += bytes / 2 / RATE
        return
      }
      const aiff = join(work, `${String(index)}.aiff`)
      const wav = join(work, `${String(index)}.wav`)
      for (const [command, argv] of [
        [
          'say',
          ['-r', String(rate), ...(voice === undefined ? [] : ['-v', voice]), '-o', aiff, part.say],
        ],
        ['afconvert', ['-f', 'WAVE', '-d', `LEI16@${String(RATE)}`, '-c', '1', aiff, wav]],
      ]) {
        const done = spawnSync(command, argv, { encoding: 'utf8' })
        if (done.status !== 0) throw new Error(`${command}: ${done.stderr}`)
      }
      const samples = samplesOf(readFileSync(wav))
      parts.push(samples)
      said.push({ text: part.say, from: seconds, to: seconds + samples.length / 2 / RATE })
      seconds += samples.length / 2 / RATE
    })
    const data = Buffer.concat(parts)
    writeFileSync(out, Buffer.concat([header(data.length), data]))
    return { said, seconds }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
