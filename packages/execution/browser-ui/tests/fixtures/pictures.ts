import type { BrowserSight } from '@omne-harness/browser-protocol'
import { vi } from 'vitest'

type Given = Readonly<{ type: string; timestamp: number }>

/** A decoder that draws each picture under its number at once, and refuses one that needs a picture it never had. */
export function stubDecoder() {
  const made: { config: any; closed: boolean }[] = []
  const broken = new Set<number>()
  class FakeDecoder {
    state = 'unconfigured'
    readonly #given: { output: (frame: unknown) => void; error: (error: Error) => void }
    readonly #made = { config: undefined as any, closed: false }
    constructor(given: FakeDecoder['given']) {
      this.#given = given
      made.push(this.#made)
    }
    declare given: { output: (frame: unknown) => void; error: (error: Error) => void }
    configure(config: any) {
      this.state = 'configured'
      this.#made.config = config
    }
    decode({ timestamp }: Given) {
      if (broken.has(timestamp)) {
        this.state = 'closed'
        this.#given.error(new Error('this picture is broken'))
        return
      }
      const { codedWidth: displayWidth, codedHeight: displayHeight } = this.#made.config
      this.#given.output({ timestamp, displayWidth, displayHeight, close: () => undefined })
    }
    close() {
      this.state = 'closed'
      this.#made.closed = true
    }
  }
  class FakeChunk {
    constructor(given: Given) {
      Object.assign(this, given)
    }
  }
  vi.stubGlobal('VideoDecoder', FakeDecoder)
  vi.stubGlobal('EncodedVideoChunk', FakeChunk)
  return { made, broken }
}

export const picture = (number: number, codec?: string, width = 800): BrowserSight => ({
  kind: 'picture',
  number,
  ...(codec === undefined ? {} : { codec }),
  width,
  height: 600,
  bytes: new Uint8Array([number]) as Uint8Array<ArrayBuffer>,
})
export const face = (more: object = {}): BrowserSight =>
  ({
    kind: 'face',
    url: 'http://site.test/t1',
    title: 'Form',
    loading: false,
    back: true,
    forward: false,
    width: 800,
    height: 600,
    ...more,
  }) as BrowserSight
