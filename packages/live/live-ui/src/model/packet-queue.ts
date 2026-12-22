/** One 20 ms packet at 48 kHz, in samples of the clock the connection stamps its frames with. */
export const PACKET_SAMPLES = 960
export const KEPT_PACKETS = 30 * 50
/** What one frame of the connection may take along, about a megabit a second: hundreds at once are lost on the way. */
export const PACKETS_AT_ONCE = 20

export type Timed = Readonly<{ data: ArrayBuffer; at: number }>

/** The packets of a voice on their way out: held until released, then first, and every later frame behind them. */
export class PacketQueue {
  #packets: ArrayBuffer[] = []
  #phase: 'held' | 'due' | 'through' = 'held'
  #next: number | null = null
  #shift = 0

  /** Past the most it holds the oldest goes, so a line that never comes up holds no more than this. */
  keep(packet: ArrayBuffer): void {
    if (this.#phase === 'through') return
    this.#packets.push(packet)
    if (this.#packets.length > KEPT_PACKETS) this.#packets.shift()
  }

  release(): void {
    if (this.#phase === 'held') this.#phase = 'due'
  }

  through(): boolean {
    return this.#phase === 'through'
  }

  /** What goes out when the connection makes one frame; the stamps never go back. */
  next(frame: Timed): readonly Timed[] {
    if (this.#phase === 'held') return []
    if (this.#phase === 'through') return [{ ...frame, at: stamp(frame.at + this.#shift) }]
    const from = this.#next ?? frame.at
    const packets = this.#packets.splice(0, PACKETS_AT_ONCE)
    // The sound of this frame is among the kept packets, now or later: they go in its place.
    const out = (packets.length === 0 ? [frame.data] : packets).map((data, index) => ({
      data,
      at: stamp(from + index * PACKET_SAMPLES),
    }))
    this.#next = from + out.length * PACKET_SAMPLES
    if (this.#packets.length > 0) return out
    this.#phase = 'through'
    this.#shift = this.#next - PACKET_SAMPLES - frame.at
    return out
  }
}

/** The clock of the frames is 32 bits wide and wraps. */
const stamp = (at: number): number => at >>> 0
