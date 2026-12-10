// Cuts what film.mjs recorded into an mp4: node film-cut.mjs <film dir> <out.mp4>. Each frame lasts until the
// next one; spans marked fast play sped up with silence, the rest (the calls) at its own speed with its sound.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, out] = process.argv.slice(2)
const FFMPEG = process.env.FFMPEG ?? '/tmp/omne-film-tools/node_modules/ffmpeg-static/ffmpeg'
const film = JSON.parse(readFileSync(join(dir, 'film.json'), 'utf8'))
const shots = film.frames.filter(f => f.file !== undefined)
const start = shots[0].at
const end = film.stoppedAt

const spans = []
let from = start
let speed = 1
for (const mark of film.marks.filter(m => m.speed !== undefined)) {
  if (mark.at > from) spans.push({ from, to: mark.at, speed })
  from = Math.max(from, mark.at)
  speed = mark.speed
}
spans.push({ from, to: end, speed })
const filmTime = at => {
  let t = 0
  for (const s of spans) {
    if (at <= s.from) break
    t += (Math.min(at, s.to) - s.from) / s.speed
  }
  return t / 1000
}

const lines = ['ffconcat version 1.0']
shots.forEach((shot, index) => {
  const next = shots[index + 1]?.at ?? end
  lines.push(
    `file 'frames/${shot.file}'`,
    `duration ${(filmTime(next) - filmTime(shot.at)).toFixed(4)}`,
  )
})
lines.push(`file 'frames/${shots.at(-1).file}'`)
writeFileSync(join(dir, 'frames.ffconcat'), `${lines.join('\n')}\n`)

const parts = spans.map((s, index) => {
  const seconds = (s.to - s.from) / 1000 / s.speed
  if (s.speed !== 1)
    return `anullsrc=r=48000:cl=stereo,atrim=duration=${seconds.toFixed(4)}[a${String(index)}]`
  const a = (s.from - film.audioStart) / 1000
  const b = (s.to - film.audioStart) / 1000
  return `[1:a]atrim=start=${a.toFixed(4)}:end=${b.toFixed(4)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${seconds.toFixed(4)}[a${String(index)}]`
})
const FONT = process.env.FILM_FONT ?? '/System/Library/Fonts/Hiragino Sans GB.ttc'
const notes = existsSync(join(dir, 'notes.json'))
  ? JSON.parse(readFileSync(join(dir, 'notes.json'), 'utf8'))
  : []
const drawn = notes.map((note, index) => {
  const file = join(dir, `note-${String(index)}.txt`)
  writeFileSync(file, note.text)
  const box = 'box=1:boxcolor=0x141414@0.78:boxborderw=10:fontcolor=white:fontsize=20'
  const when = `enable='between(t,${String(note.from)},${String(note.to)})'`
  // `over`: the note takes the place of the caption the page drew at the top, which it covers.
  if (note.over === true)
    return `,drawbox=x=(iw-560)/2:y=4:w=560:h=50:color=0xf6f3ec@1:t=fill:${when},drawtext=fontfile='${FONT}':textfile='${file}':${box}:x=(w-tw)/2:y=18:${when}`
  return `,drawtext=fontfile='${FONT}':textfile='${file}':${box}:x=(w-tw)/2:y=h-th-120:${when}`
})
// overlays.json: pictures laid over the frames for a span of film time, `{ file, from, to, x, y, height }`.
const overlays = existsSync(join(dir, 'overlays.json'))
  ? JSON.parse(readFileSync(join(dir, 'overlays.json'), 'utf8'))
  : []
const laid = overlays.map(
  (each, index) =>
    `[${String(index + 2)}:v]scale=-2:${String(each.height)}[o${String(index)}];[b${String(index)}][o${String(index)}]overlay=x=${String(each.x)}:y=${String(each.y)}:enable='between(t,${String(each.from)},${String(each.to)})'[b${String(index + 1)}]`,
)
const graph = [
  `[0:v]fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2[b0]`,
  ...laid,
  `[b${String(overlays.length)}]null${drawn.join('')},format=yuv420p[v]`,
  ...parts,
  `${spans.map((_, i) => `[a${String(i)}]`).join('')}concat=n=${String(spans.length)}:v=0:a=1[a]`,
].join(';')
const argv = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0']
argv.push('-i', join(dir, 'frames.ffconcat'), '-i', join(dir, 'audio.webm'))
for (const each of overlays) argv.push('-i', each.file)
argv.push('-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-r', '30')
argv.push(
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '20',
  '-c:a',
  'aac',
  '-b:a',
  '160k',
  out,
)
const done = spawnSync(FFMPEG, argv, { encoding: 'utf8' })
writeFileSync(
  join(dir, 'cut.json'),
  JSON.stringify({ spans, filmSeconds: filmTime(end), graph }, null, 1),
)
console.log(`ffmpeg exit ${String(done.status)} ${done.stderr.slice(0, 800)}`)
console.log(
  spans
    .map(s => `${filmTime(s.from).toFixed(1)}–${filmTime(s.to).toFixed(1)} s ×${String(s.speed)}`)
    .join('\n'),
)
process.exit(done.status ?? 1)
