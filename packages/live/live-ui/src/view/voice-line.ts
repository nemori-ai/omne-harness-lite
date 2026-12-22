import type { MicStream, Peer, PeerTrackEvent, VoiceLine } from '../model/connection.ts'
import type { FromLine, ToLine } from './voice-line-worker.ts'

type SoundReader = Readonly<{
  read(): Promise<Readonly<{ done: boolean; value?: AudioData }>>
  cancel(): Promise<void>
}>
type TrackProcessor = new (init: Readonly<{ track: MediaStreamTrack }>) => {
  readonly readable: { getReader(): SoundReader }
}
type Encoded = {
  createEncodedStreams(): Readonly<{ readable: ReadableStream; writable: WritableStream }>
}

const BITRATE = 32_000
const PACKET_US = 20_000

/** Every sound the track gives from now, as 20 ms Opus packets, until it is closed. */
function packetsOf(
  track: MediaStreamTrack,
  give: (packet: ArrayBuffer) => void,
  broke: () => void,
): () => void {
  const { MediaStreamTrackProcessor: Processor } = globalThis as unknown as {
    MediaStreamTrackProcessor: TrackProcessor
  }
  const reader = new Processor({ track }).readable.getReader()
  const encoder = new AudioEncoder({
    output(chunk) {
      const packet = new ArrayBuffer(chunk.byteLength)
      chunk.copyTo(packet)
      give(packet)
    },
    error: broke,
  })
  let closed = false
  const pump = async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done || value === undefined) return
      if (encoder.state === 'unconfigured')
        encoder.configure({
          codec: 'opus',
          sampleRate: value.sampleRate,
          numberOfChannels: value.numberOfChannels,
          bitrate: BITRATE,
          opus: { frameDuration: PACKET_US, application: 'voip' },
        } as AudioEncoderConfig)
      if (encoder.state === 'configured') encoder.encode(value)
      value.close()
    }
  }
  pump().catch(() => {
    if (!closed) broke()
  })
  return () => {
    closed = true
    void reader.cancel().catch(() => undefined)
    if (encoder.state !== 'closed') encoder.close()
  }
}

/** The microphone's way to the other end: kept on this page from the first sound, sent at once when it is released. */
export function browserLine(peer: Peer, broke: () => void): VoiceLine {
  const { sender } = (peer as unknown as RTCPeerConnection).addTransceiver('audio')
  const worker = new Worker(new URL('./voice-line-worker.js', import.meta.url), { type: 'module' })
  const tell = (said: ToLine, handed: Transferable[] = []): void => worker.postMessage(said, handed)
  const streams = (sender as unknown as Encoded).createEncodedStreams()
  tell({ kind: 'sender', ...streams }, [streams.readable, streams.writable])
  let stop: () => void = () => undefined
  worker.onmessage = ({ data }: MessageEvent<FromLine>) =>
    data.kind === 'through' ? stop() : broke()
  worker.onerror = broke
  return {
    keep(mic: MicStream) {
      const [track] = (mic as unknown as MediaStream).getAudioTracks()
      if (track === undefined) return broke()
      stop = packetsOf(track, data => tell({ kind: 'packet', data }, [data]), broke)
      sender.replaceTrack(track).catch(broke)
    },
    release: () => tell({ kind: 'release' }),
    close() {
      stop()
      worker.terminate()
    },
  }
}

/** On a connection that hands its encoded frames to the page, a track nobody passes on is silent. */
export function throughEncoded(event: PeerTrackEvent, heard: () => void, broke: () => void): void {
  const { receiver } = event as unknown as RTCTrackEvent
  const { readable, writable } = (receiver as unknown as Encoded).createEncodedStreams()
  const pass = async () => {
    const [reader, writer] = [readable.getReader(), writable.getWriter()]
    const { done, value } = await reader.read()
    if (done) return
    heard()
    await writer.write(value)
    reader.releaseLock()
    writer.releaseLock()
    await readable.pipeTo(writable)
  }
  pass().catch(broke)
}
