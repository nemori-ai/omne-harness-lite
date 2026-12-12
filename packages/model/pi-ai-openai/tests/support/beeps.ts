import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import type { PiMaterializedMedia } from '@omne-harness/pi-ai-transport'

// Three beeps of 880 Hz, one a second, made with ffmpeg for the record streams of the models that
// take speech: the city a model asks the weather of shows whether it heard them.
const BYTES = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../fixtures/media/three-beeps.mp3', import.meta.url))),
)

export const BEEPS_REF = {
  storage: 'tests',
  key: 'three-beeps',
  mediaType: 'audio/mpeg',
  bytes: String(BYTES.byteLength),
  digest: createHash('sha256').update(BYTES).digest('hex'),
}

export const BEEPS_FACTS = { kind: 'voice', durationMs: 4100, sampleRate: 16000, channels: 1 }

export const BEEPS: PiMaterializedMedia = {
  reference: BEEPS_REF,
  mime: BEEPS_REF.mediaType,
  bytes: BYTES,
  measurement: {
    reference: BEEPS_REF,
    bytes: BEEPS_REF.bytes,
    mediaType: BEEPS_REF.mediaType,
    kind: 'voice',
    durationMs: '4100',
    sampleRate: '16000',
    channels: '1',
  },
}

// A clip the record streams of the models that read video refer to: the model reads it through the
// client, so the stream ends with its read and its bytes are never sent.
export const CLIP_REF = {
  storage: 'tests',
  key: 'four-colours',
  mediaType: 'video/mp4',
  bytes: '20480',
  digest: 'c'.repeat(64),
}

/** The media a fixture's request refers to: the beeps where it carries them, nothing else. */
export function fixtureMedia(request: LlmModelRequest): readonly PiMaterializedMedia[] {
  return JSON.stringify(request.messages).includes(`"digest":"${BEEPS_REF.digest}"`) ? [BEEPS] : []
}
