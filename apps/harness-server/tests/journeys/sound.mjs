// The sound of a recorded journey: what the microphone gave and what the far end said, each taped in the page
// as its own track, with a mark on the picture that says where the tracks sit on the film.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Runs in the page: tapes every stream the page asks of the microphone and every track a peer connection receives. */
function install() {
  if (window.__omneTape !== undefined) return
  const tape = { markAt: 0, tracks: [] }
  window.__omneTape = tape
  const taped = (name, stream) => {
    if (stream.getAudioTracks().length === 0) return
    const recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()), {
      mimeType: 'audio/webm;codecs=opus',
    })
    const track = { name, startedAt: 0, chunks: [], recorder }
    recorder.addEventListener('dataavailable', event => track.chunks.push(event.data))
    recorder.addEventListener('start', () => (track.startedAt = Date.now()), { once: true })
    recorder.start(1000)
    tape.tracks.push(track)
  }
  const devices = navigator.mediaDevices
  const ask = devices.getUserMedia.bind(devices)
  devices.getUserMedia = async constraints => {
    const stream = await ask(constraints)
    taped('person', stream)
    return stream
  }
  const Native = window.RTCPeerConnection
  window.RTCPeerConnection = new Proxy(Native, {
    construct(target, given) {
      const peer = new target(...given)
      peer.addEventListener('track', event => {
        if (event.track.kind === 'audio') taped('agent', new MediaStream([event.track]))
      })
      return peer
    },
  })
  // The mark: a square in the corner for a moment, at a time this page knows.
  const mark = document.createElement('div')
  mark.style.cssText =
    'position:fixed;left:0;top:0;width:16px;height:16px;background:#ff00ff;z-index:2147483647'
  requestAnimationFrame(() => {
    document.documentElement.append(mark)
    requestAnimationFrame(() => {
      tape.markAt = Date.now()
      setTimeout(() => mark.remove(), 600)
    })
  })
}

async function collect() {
  const tape = window.__omneTape
  if (tape === undefined) return undefined
  const read = blob =>
    new Promise(done => {
      const reader = new FileReader()
      reader.addEventListener('load', () => done(String(reader.result).split(',')[1] ?? ''))
      reader.readAsDataURL(blob)
    })
  const tracks = []
  for (const track of tape.tracks) {
    if (track.recorder.state !== 'inactive') {
      const stopped = new Promise(done =>
        track.recorder.addEventListener('stop', done, { once: true }),
      )
      track.recorder.stop()
      await stopped
    }
    tracks.push({
      name: track.name,
      startedAt: track.startedAt,
      base64: await read(new Blob(track.chunks, { type: 'audio/webm' })),
    })
  }
  return { markAt: tape.markAt, tracks }
}

/** Starts taping the sound of `page`; the page keeps taping across what it does until `saveSound`. */
export async function tapeSound(page) {
  await page.addInitScript(install)
  await page.evaluate(install)
}

/** Writes each taped track and `sound.json` (the mark and when each track began, in the page's wall clock) into `dir`. */
export async function saveSound(page, dir) {
  const tape = await page.evaluate(collect).catch(() => undefined)
  if (tape === undefined) return
  const tracks = tape.tracks.map((track, index) => {
    const file = `sound-${String(index + 1)}-${track.name}.webm`
    writeFileSync(join(dir, file), Buffer.from(track.base64, 'base64'))
    return { name: track.name, startedAt: track.startedAt, file }
  })
  writeFileSync(join(dir, 'sound.json'), JSON.stringify({ markAt: tape.markAt, tracks }, null, 2))
}
