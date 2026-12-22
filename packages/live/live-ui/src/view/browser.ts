import type { CallBrowser, DeviceClock, Meter, MicStream, Peer } from '../model/connection.ts'
import { levelOf } from '../model/level.ts'
import { browserLine, throughEncoded } from './voice-line.ts'

/** An analyser on one stream; none where the page has no audio context or the stream has no audio. */
function meterOf(stream: unknown): Meter | null {
  try {
    const context = new AudioContext()
    const source =
      stream instanceof MediaStream
        ? context.createMediaStreamSource(stream)
        : context.createMediaStreamSource(new MediaStream([stream as MediaStreamTrack]))
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    const frame = new Float32Array(analyser.fftSize)
    return {
      level: () => {
        analyser.getFloatTimeDomainData(frame)
        return levelOf(frame)
      },
      close: () => void context.close().catch(() => undefined),
    }
  } catch {
    return null
  }
}

/** The browser's own: the microphone as audio only, a connection whose encoded frames pass through this page both ways, and an audio element to hear the other end. */
export const browserCall: CallBrowser = {
  microphone: () => navigator.mediaDevices.getUserMedia({ audio: true }) as Promise<MicStream>,
  peer: () =>
    new RTCPeerConnection({
      encodedInsertableStreams: true,
    } as RTCConfiguration) as unknown as Peer,
  line: browserLine,
  hear(event, heard, broke) {
    throughEncoded(event, heard, broke)
    const audio = new Audio()
    audio.autoplay = true
    const [stream] = event.streams
    audio.srcObject = (stream ?? new MediaStream([event.track as MediaStreamTrack])) as MediaStream
    void audio.play().catch(() => undefined)
    return () => {
      audio.pause()
      audio.srcObject = null
    }
  },
  meter: meterOf,
}

export const systemClock: DeviceClock = {
  now: () =>
    /* wall-clock: operation-timing -- the length of a call shown to the person */ performance.now(),
  after(ms, run) {
    const handle = setTimeout(run, ms)
    return () => clearTimeout(handle)
  },
}
