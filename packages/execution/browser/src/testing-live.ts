import type { DriverPage, ScopeKey } from './backend.ts'
import type {
  FilePart,
  PageNews,
  PageSize,
  PersonInput,
  PersonPage,
  QuestionAnswer,
} from './live.ts'

/** What one fake page was told by the person's side, and a way to say what a real one would. */
export type FakeLive = Readonly<{
  identity: ScopeKey
  attended: boolean
  /** How wide its pictures are taken; undefined while nobody watches. */
  watched: number | undefined
  looks: number
  seen: readonly number[]
  used: readonly PersonInput[]
  answers: readonly (readonly [ask: number, answer: QuestionAnswer | null])[]
  size: PageSize | undefined
  say(news: PageNews): void
  /** Its next picture; one that stands on its own when `whole`, or when it was asked to begin anew. */
  draw(whole?: boolean): number
}>

/** The person's side of a page that shows nothing by itself. */
export class FakePersonPage implements PersonPage {
  attended = false
  watched: number | undefined
  looks = 0
  readonly taken: number[] = []
  readonly used: PersonInput[] = []
  readonly files: FilePart[] = []
  readonly answers: [number, QuestionAnswer | null][] = []
  size: PageSize | undefined
  private listener: ((news: PageNews) => void) | undefined
  private drawn = 0
  private anew = true

  onNews(listener: (news: PageNews) => void) {
    this.listener = listener
  }
  say(news: PageNews): void {
    this.listener?.(news)
  }
  draw(whole = false): number {
    this.drawn += 1
    const codec = whole || this.anew ? 'avc1.640028' : null
    this.anew = false
    const picture = { number: this.drawn, codec, width: 2, height: 2, bytes: new Uint8Array([1]) }
    this.say({ kind: 'picture', picture })
    return this.drawn
  }
  async watch(width: number) {
    this.watched = width
    this.looks += 1
    this.anew = true
  }
  async unwatch() {
    this.watched = undefined
  }
  seen(picture: number) {
    this.taken.push(picture)
  }
  async attend(attended: boolean) {
    this.attended = attended
  }
  async use(inputs: readonly PersonInput[]) {
    if (!this.attended) throw new Error('nobody has their hands in the page')
    this.used.push(...inputs)
  }
  async resize(size: PageSize) {
    this.size = { width: size.width, height: size.height }
  }
  async handFile(part: FilePart) {
    this.files.push(part)
    return 'taken' as const
  }
  async answer(ask: number, answer: QuestionAnswer | null) {
    this.answers.push([ask, answer])
  }
  live(identity: ScopeKey): FakeLive {
    return {
      identity,
      attended: this.attended,
      watched: this.watched,
      looks: this.looks,
      seen: [...this.taken],
      used: [...this.used],
      answers: [...this.answers],
      size: this.size,
      say: news => this.say(news),
      draw: whole => this.draw(whole),
    }
  }
}

export type OpenedListener = (opener: DriverPage, page: DriverPage) => (() => boolean) | undefined
