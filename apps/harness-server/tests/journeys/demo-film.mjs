// What the filmed demo scenes share: a person who says only what the script tells it to, the wait for a typed
// round, and the cut that plays the quiet waits inside a call faster.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ended, history, terminals, type } from './live-desk.mjs'
import { callWithPersona, voices } from './persona.mjs'

const FFMPEG = process.env.FFMPEG ?? '/tmp/omne-film-tools/node_modules/ffmpeg-static/ffmpeg'

export const PERSON = [
  '你是用户陈一鸣，正在给自己的 AI 助手打电话。只说中文。',
  '规则只有一条：只有收到「现在说：……」的指示时才开口，把引号里的话原样说出来，一个字也不要多说；',
  '其余时间保持安静，不寒暄、不追问、不回应对方的话，对方问你问题也不回答，等下一条指示。',
  '在被告知「线路已接通」之前一句话也不要说。',
].join('\n')

/** Types `text`, waits for the round it starts to end, and answers the last reply on the page. */
export async function typeAndWait(d, page, text, minutes = 8) {
  const count = terminals(history(d)).length
  await type(page, text)
  await ended(d, count + 1, minutes)
  const reply = await page.locator('.omne-message[data-role=assistant]').last().innerText()
  return reply.replace(/^Agent\s*/u, '').trim()
}

/**
 * One call of the person, driven by `steps`: each is `{ when(ctx), run(ctx) }`, taken in order, one per tick at most.
 * `ctx` has the person, the voiced spans (`line`), the milliseconds since 通话 was pressed and a `say(text)`.
 * The call ends when the last step has run and the person has said `bye`. Answers the call and its window.
 */
export async function directedCall(
  d,
  page,
  snap,
  { label, steps, bye, seconds = 240, inject = false, settleMs = 3500 },
) {
  let line
  let at = 0
  let quietSince = 0
  const from = Date.now()
  const result = await callWithPersona(d, page, snap, {
    label,
    instructions: PERSON,
    via: { mic: inject ? 'webaudio' : 'direct', toPerson: 'direct' },
    kick: '线路已接通。安静等指示。',
    seconds,
    hardMs: seconds * 1000 + 5000,
    settleMs,
    until: person => at >= steps.length && bye.test(person.said()),
    onTick: async (ms, person) => {
      line ??= voices(person)
      const now = await line.read(ms)
      if (now.omne > 0.01 || now.person > 0.01) quietSince = ms
      if (at >= steps.length) return
      const ctx = {
        ms,
        person,
        line,
        /** How long neither side has made a sound. */
        quietMs: ms - quietSince,
        say: text => person.tell(`现在说：「${text}」`),
        /** Whether omne has said something (a second or more of voice) that began after `since`. */
        spokeSince: since =>
          line
            .spans('omne')
            .some(span => span.from >= since && (span.to ?? ms) - span.from >= 1000),
      }
      const step = steps[at]
      ctx.sinceStepMs = ms - (step.from ??= ms)
      if (await step.when(ctx)) {
        await step.run(ctx)
        d.step(`  导演 +${(ms / 1000).toFixed(1)} s：${step.name}`)
        at += 1
      }
    },
  })
  return { ...result, window: { from, to: Date.now() }, stepsRun: at }
}

/** The quiet spans of the film's sound, in wall-clock milliseconds. */
function quietSpans(dir, film, seconds) {
  const done = spawnSync(
    FFMPEG,
    [
      '-hide_banner',
      '-i',
      join(dir, 'audio.webm'),
      '-af',
      `silencedetect=noise=-42dB:d=${String(seconds)}`,
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8' },
  )
  const starts = [...done.stderr.matchAll(/silence_start: (-?[\d.]+)/gu)].map(m => Number(m[1]))
  const ends = [...done.stderr.matchAll(/silence_end: ([\d.]+)/gu)].map(m => Number(m[1]))
  return starts.map((start, index) => ({
    from: film.audioStart + start * 1000,
    to: film.audioStart + (ends[index] ?? (film.stoppedAt - film.audioStart) / 1000) * 1000,
  }))
}

/**
 * Finishes a film: inside each call window a quiet span of `quiet` seconds or more plays `speed` times faster
 * (a second kept at each end), `still` is appended as a last picture for `stillMs`, and film-cut makes the mp4.
 */
export function cutFilm(
  dir,
  out,
  { windows, quiet = 6, speed = 8, still, stillMs = 6000, stillNote },
) {
  const path = join(dir, 'film.json')
  const film = JSON.parse(readFileSync(path, 'utf8'))
  const added = []
  for (const span of quietSpans(dir, film, quiet))
    for (const window of windows) {
      const from = Math.max(span.from + 1000, window.from)
      const to = Math.min(span.to - 1000, window.to)
      if (to - from >= 3000) added.push({ from, to })
    }
  for (const { from, to } of added) film.marks.push({ at: from, speed }, { at: to, speed: 1 })
  film.marks.sort((a, b) => a.at - b.at)
  // `still` is a picture the journey put in frames/, the size of the others.
  const hasStill = still !== undefined && existsSync(join(dir, 'frames', still))
  if (hasStill) {
    film.frames.push({ at: film.stoppedAt, file: still })
    film.stoppedAt += stillMs
  }
  writeFileSync(path, JSON.stringify(film, null, 1))
  // Notes sit on film time: the same mapping film-cut uses.
  const spans = []
  let from = film.frames.find(f => f.file !== undefined).at
  let now = 1
  for (const mark of film.marks.filter(m => m.speed !== undefined)) {
    if (mark.at > from) spans.push({ from, to: mark.at, speed: now })
    from = Math.max(from, mark.at)
    now = mark.speed
  }
  spans.push({ from, to: film.stoppedAt, speed: now })
  const filmTime = at => {
    let t = 0
    for (const span of spans) {
      if (at <= span.from) break
      t += (Math.min(at, span.to) - span.from) / span.speed
    }
    return t / 1000
  }
  const notes = added.map(({ from, to }) => ({
    text: `后台会话在办（这一段 ×${String(speed)}）`,
    from: filmTime(from).toFixed(2),
    to: filmTime(to).toFixed(2),
  }))
  if (hasStill && stillNote !== undefined)
    notes.push({
      text: stillNote,
      from: filmTime(film.stoppedAt - stillMs).toFixed(2),
      to: filmTime(film.stoppedAt).toFixed(2),
    })
  writeFileSync(join(dir, 'notes.json'), JSON.stringify(notes, null, 1))
  const cut = spawnSync(process.execPath, [join(import.meta.dirname, 'film-cut.mjs'), dir, out], {
    encoding: 'utf8',
  })
  return {
    status: cut.status,
    said: `${cut.stdout}${cut.stderr}`.slice(0, 1500),
    fast: added.length,
  }
}
