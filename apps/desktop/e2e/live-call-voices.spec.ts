// Both ends of a call are real connections: the page that calls, and an other end made in the same page that answers
// its offer. What the person says before the line is up arrives whole, and the other end is heard.
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { FAKE_AUDIO_VARIABLE } from '../scripts/launch.ts'
import { signUp } from './desk.ts'
import { REPLY, expect, test as base } from './desktop.ts'
import {
  clientsOf,
  startLiveStack,
  streamed,
  toneWav,
  turnOnLive,
  type Stack,
} from './live-stack.ts'

/** How long the upstream takes to answer, so that what is said before it is long enough to count. */
const ANSWER_AFTER_MS = 2_000
const PACKETS_PER_SECOND = 50
const AUDIBLE = 0.005

let answering: (offer: string) => Promise<string> = () => Promise.reject(new Error('no page yet'))

const test = base.extend<object, { server: string; live: Stack }>({
  live: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startLiveStack(
        () =>
          streamed([
            { model: 'm', choices: [{ delta: { content: REPLY } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        offer => answering(offer),
      )
      await provide(stack)
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  server: [async ({ live }, provide) => provide(live.origin), { scope: 'worker' }],
})

/** What this walk uses of the page: a connection, and a tone to speak with. */
type Described = Readonly<{ type: 'offer' | 'answer'; sdp: string }>
type Connection = {
  readonly connectionState: string
  readonly iceGatheringState: string
  readonly localDescription: Described | null
  setRemoteDescription(description: Described): Promise<void>
  setLocalDescription(description: Described): Promise<void>
  createAnswer(): Promise<Described>
  addTrack(track: object, stream: object): void
  addEventListener(type: 'track', heard: (event: Readonly<{ track: object }>) => void): void
  getStats(): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>>
}
type Sound = { connect(to: object): void; start(): void }
type Loudness = {
  fftSize: number
  getFloatTimeDomainData(into: Float32Array): void
}
type InPage = {
  otherEnd?: Connection
  otherEar?: Loudness
  RTCPeerConnection: new () => Connection
  MediaStream: new (tracks: readonly object[]) => object
  Audio: new () => { srcObject: object | null; play(): Promise<void> }
  AudioContext: new () => {
    createOscillator(): Sound
    createAnalyser(): Loudness
    createMediaStreamSource(stream: object): Sound
    createMediaStreamDestination(): Readonly<{ stream: { getTracks(): readonly object[] } }>
  }
}

/** The other end takes its time, then answers the offer with a tone of its own. */
async function answerIn(page: Page, offer: string): Promise<string> {
  await page.waitForTimeout(ANSWER_AFTER_MS)
  return page.evaluate(async sdp => {
    const here = globalThis as unknown as InPage
    const other = new here.RTCPeerConnection()
    here.otherEnd = other
    const context = new here.AudioContext()
    const [tone, out] = [context.createOscillator(), context.createMediaStreamDestination()]
    tone.connect(out)
    tone.start()
    // What arrives is decoded only while something plays it.
    other.addEventListener('track', ({ track }) => {
      const stream = new here.MediaStream([track])
      void Object.assign(new here.Audio(), { srcObject: stream }).play()
      here.otherEar = context.createAnalyser()
      context.createMediaStreamSource(stream).connect(here.otherEar)
    })
    await other.setRemoteDescription({ type: 'offer', sdp })
    for (const track of out.stream.getTracks()) other.addTrack(track, out.stream)
    await other.setLocalDescription(await other.createAnswer())
    while (other.iceGatheringState !== 'complete') await new Promise(done => setTimeout(done, 20))
    return other.localDescription?.sdp ?? ''
  }, offer)
}

/** Whether the line is up on the other end, how many packets came, and how loud it is there now. */
const received = (page: Page) =>
  page.evaluate(async () => {
    const { otherEnd, otherEar } = globalThis as unknown as InPage
    if (otherEnd === undefined) return { up: false, packets: 0, loud: 0 }
    const stats = [...(await otherEnd.getStats()).values()]
    const inbound = stats.find(each => each['type'] === 'inbound-rtp')
    const heard = new Float32Array(otherEar?.fftSize ?? 1)
    otherEar?.getFloatTimeDomainData(heard)
    return {
      up: otherEnd.connectionState === 'connected',
      packets: Number(inbound?.['packetsReceived'] ?? 0),
      loud: Math.sqrt(heard.reduce((sum, sample) => sum + sample * sample, 0) / heard.length),
    }
  })

test('按下就说：接通前说的话一次送到，接通后两头都听得见', async ({
  launchApp,
  live,
}, testInfo) => {
  test.setTimeout(180_000)
  const wav = testInfo.outputPath('tone.wav')
  writeFileSync(wav, toneWav())
  process.env[FAKE_AUDIO_VARIABLE] = wav
  const { app, page } = await launchApp()
  // Nothing sounds on the machine that runs this; the tracks themselves are left as they are.
  await app.evaluate(({ webContents }) => {
    for (const each of webContents.getAllWebContents()) each.setAudioMuted(true)
  })
  await signUp(page)
  const { clients, tenant } = await clientsOf(app, live.origin)
  await turnOnLive(clients, tenant)
  await page.getByRole('button', { name: '新建会话' }).click()
  const call = page
    .locator('[data-omne-part="session.composer"]')
    .getByRole('button', { name: '通话', exact: true })
  await expect(call).toBeVisible({ timeout: 30_000 })
  answering = offer => answerIn(page, offer)

  const bar = page.getByRole('region', { name: '通话', exact: true })
  await call.click()
  await expect(bar.getByText('请说，正在接通')).toBeVisible({ timeout: 10_000 })
  await expect(bar.getByRole('img', { name: '麦克风开着' })).toBeVisible()
  expect((await received(page)).up).toBe(false)

  await expect
    .poll(async () => (await received(page)).up, { timeout: 60_000, intervals: [50] })
    .toBe(true)
  // Said while the answer was on its way: that long of it is there soon, not after as long again.
  await page.waitForTimeout(300)
  const early = await received(page)
  expect(early.packets).toBeGreaterThan((ANSWER_AFTER_MS / 1000) * PACKETS_PER_SECOND)
  await expect
    .poll(async () => (await received(page)).loud, { timeout: 10_000 })
    .toBeGreaterThan(AUDIBLE)
  // The other end is heard: the bar says it speaks, which it reads from the sound that came out.
  await expect(bar.getByText('在说')).toBeVisible({ timeout: 10_000 })
  // Once what waited has gone, the voice arrives as it is spoken.
  const inASecond = async () => {
    const before = (await received(page)).packets
    await page.waitForTimeout(1_000)
    return (await received(page)).packets - before
  }
  await expect.poll(inASecond, { timeout: 15_000 }).toBeLessThan(PACKETS_PER_SECOND * 1.4)
  const steady = await inASecond()
  process.stdout.write(
    `live-call-voices: ${String(early.packets)} packets 300 ms after the line came up, then ${String(steady)} in a second\n`,
  )
  expect(steady).toBeGreaterThan(PACKETS_PER_SECOND * 0.8)
  await page.getByRole('button', { name: '挂断' }).click()
  await expect(bar.getByRole('img', { name: '麦克风开着' })).toBeHidden({ timeout: 15_000 })
})
