// Films a desktop journey: whole-page screenshots in a loop (stamped, identical ones dropped), both remote
// audio tracks of a call (persona.mjs) mixed and recorded in the page, a caption line, and the spans to speed up.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './lib.mjs'

function filmPage() {
  const ctx = new AudioContext()
  void ctx.resume()
  const mix = ctx.createMediaStreamDestination()
  const floor = ctx.createConstantSource()
  floor.offset.value = 0
  floor.connect(mix)
  floor.start()
  const keep = []
  addEventListener('persona-track', ({ detail: track }) => {
    const element = new Audio()
    element.muted = true
    element.srcObject = new MediaStream([track])
    element.play().catch(() => undefined)
    keep.push(element)
    ctx.createMediaStreamSource(new MediaStream([track])).connect(mix)
  })
  const recorder = new MediaRecorder(mix.stream, { mimeType: 'audio/webm;codecs=opus' })
  let queue = Promise.resolve()
  recorder.ondataavailable = ({ data }) => {
    queue = queue.then(async () => {
      if (data.size === 0) return
      const bytes = new Uint8Array(await data.arrayBuffer())
      let text = ''
      for (let at = 0; at < bytes.length; at += 0x8000)
        text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
      await window.__filmChunk(btoa(text))
    })
  }
  recorder.onstart = () => window.__filmStarted(Date.now(), ctx.state)
  window.__filmStop = () =>
    new Promise(done => {
      recorder.onstop = () => queue.then(() => setTimeout(done, 200))
      recorder.stop()
    })
  window.__filmCaption = text => {
    let line = document.getElementById('omne-film-caption')
    if (line === null) {
      line = document.createElement('div')
      line.id = 'omne-film-caption'
      line.setAttribute('aria-hidden', 'true')
      const look = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;'
      line.style.cssText = `${look}pointer-events:none;background:rgba(20,20,20,.78);color:#fff;font:600 18px/1.4 system-ui,sans-serif;padding:6px 16px;border-radius:8px;max-width:80%;text-align:center`
      document.body.append(line)
    }
    line.textContent = text
  }
  recorder.start(1000)
}

/** Starts filming `page` into `dir`; answers `caption`, `fast` and `stop` (which writes `film.json`). */
export async function startFilm(d, page, dir, { frameMs = 150 } = {}) {
  mkdirSync(join(dir, 'frames'), { recursive: true })
  const audio = join(dir, 'audio.webm')
  writeFileSync(audio, Buffer.alloc(0))
  const frames = []
  const marks = []
  const state = { audioStart: null, audioState: null, stop: false, last: null }
  await page.exposeFunction('__filmChunk', b64 => appendFileSync(audio, Buffer.from(b64, 'base64')))
  await page.exposeFunction('__filmStarted', (at, audioState) =>
    Object.assign(state, { audioStart: at, audioState }),
  )
  await page.evaluate(filmPage)
  while (state.audioStart === null) await sleep(50)
  d.step(
    `录像开始：声音 ${String(state.audioState)}，起于 ${new Date(state.audioStart).toISOString()}`,
  )
  const loop = (async () => {
    while (!state.stop) {
      const at = Date.now()
      const shot = await page
        .screenshot({ type: 'jpeg', quality: 85, scale: 'css' })
        .catch(() => null)
      if (shot !== null) {
        const hash = createHash('sha1').update(shot).digest('hex')
        if (hash !== state.last) {
          const file = `${String(at)}.jpg`
          writeFileSync(join(dir, 'frames', file), shot)
          frames.push({ at, file })
          state.last = hash
        } else frames.push({ at, same: true })
      }
      await sleep(Math.max(0, frameMs - (Date.now() - at)))
    }
  })()
  return {
    async caption(text) {
      marks.push({ at: Date.now(), caption: text })
      await page.evaluate(t => window.__filmCaption(t), text)
      d.step(`字幕：${text}`)
    },
    fast(speed) {
      marks.push({ at: Date.now(), speed })
    },
    async stop() {
      state.stop = true
      await loop
      await page.evaluate(() => window.__filmStop())
      const film = { audioStart: state.audioStart, frames, marks, stoppedAt: Date.now() }
      writeFileSync(join(dir, 'film.json'), JSON.stringify(film, null, 1))
      const shots = frames.filter(f => f.file !== undefined).length
      d.step(`录像停：抓了 ${String(frames.length)} 次，去重后 ${String(shots)} 帧`)
      return film
    },
  }
}
