// A live session of its own plays the person on a desktop call: its voice is the microphone of the call, the
// call's voice is what it hears. Node opens it with the key; the page only passes SDP and the two audio tracks.
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TREE, sleep } from './lib.mjs'
import { LIVE, callAndHangUp, history, keepHistory, liveKey } from './live-desk.mjs'

const API = 'https://api.openai.com/v1/live/sessions'
const CALLS = process.env.LV_CALLS ?? join(TREE, 'tmp/live-line/logs/persona/calls.md')
const offers = new WeakMap()
const exposed = new WeakSet()
const AUDIO = new Set(['session.output_audio.delta', 'session.input_audio.append'])

function pageSide() {
  if (window.__persona !== undefined) return
  const st = { pc: null, remote: null, sender: null, ctx: null, toPerson: null, mic: null }
  Object.assign(st, { omne: [], marks: {}, keep: [], via: { mic: 'direct', toPerson: 'direct' } })
  const mark = name => (st.marks[name] ??= Date.now())
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  const addTrack = RTCPeerConnection.prototype.addTrack
  const hear = track => {
    const element = new Audio()
    element.muted = true
    element.srcObject = new MediaStream([track])
    element.play().catch(() => undefined)
    st.keep.push(element)
  }
  const route = track => {
    if (st.via.toPerson === 'direct') return st.sender.replaceTrack(track)
    hear(track)
    st.ctx.createMediaStreamSource(new MediaStream([track])).connect(st.toPerson)
  }
  RTCPeerConnection.prototype.addTrack = function (track, ...streams) {
    if (this !== st.pc && !st.omne.includes(this)) {
      st.omne.push(this)
      this.addEventListener('track', event => {
        mark('omne-track')
        dispatchEvent(new CustomEvent('persona-track', { detail: event.track }))
        void route(event.track)
      })
    }
    return addTrack.call(this, track, ...streams)
  }
  navigator.mediaDevices.getUserMedia = async constraints => {
    if (!constraints?.audio || constraints.video || st.remote === null) return gum(constraints)
    mark('omne-asked-mic')
    if (st.via.mic === 'direct') return new MediaStream([st.remote.clone()])
    st.mic = st.ctx.createMediaStreamDestination()
    hear(st.remote)
    st.ctx.createMediaStreamSource(new MediaStream([st.remote])).connect(st.mic)
    return new MediaStream([st.mic.stream.getAudioTracks()[0]])
  }
  const audioStats = async pc => {
    const out = {}
    if (pc === null) return out
    ;(await pc.getStats()).forEach(r => {
      if (r.kind !== 'audio' && r.type !== 'media-source') return
      if (r.type === 'inbound-rtp')
        out.in = { packets: r.packetsReceived, level: r.audioLevel, energy: r.totalAudioEnergy }
      if (r.type === 'outbound-rtp') out.out = { packets: r.packetsSent, bytes: r.bytesSent }
      if (r.type === 'media-source')
        out.source = { level: r.audioLevel, energy: r.totalAudioEnergy }
    })
    return { ...out, state: pc.connectionState }
  }
  window.__persona = {
    marks: () => st.marks,
    async start(via) {
      st.via = via
      st.ctx = new AudioContext()
      await st.ctx.resume().catch(() => undefined)
      st.toPerson = st.ctx.createMediaStreamDestination()
      const pc = new RTCPeerConnection()
      st.pc = pc
      const got = new Promise(done =>
        pc.addEventListener('track', event => {
          st.remote = event.track
          dispatchEvent(new CustomEvent('persona-track', { detail: event.track }))
          mark('person-track')
          done()
        }),
      )
      st.sender = addTrack.call(pc, st.toPerson.stream.getAudioTracks()[0], st.toPerson.stream)
      pc.createDataChannel('oai-events')
      await pc.setLocalDescription(await pc.createOffer())
      if (pc.iceGatheringState !== 'complete')
        await new Promise(done => {
          pc.addEventListener('icegatheringstatechange', () => {
            if (pc.iceGatheringState === 'complete') done()
          })
          setTimeout(done, 5000)
        })
      const answer = await window.__personaOffer(pc.localDescription.sdp)
      if (!answer.ok) return answer
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      await Promise.race([got, new Promise(done => setTimeout(done, 10_000))])
      mark('person-ready')
      return { ok: st.remote !== null, audio: st.ctx.state }
    },
    async inject(base64) {
      if (st.mic === null) return { injected: false, why: 'the microphone is not mixed' }
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
      const buffer = await st.ctx.decodeAudioData(bytes.buffer)
      const source = st.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(st.mic)
      source.start()
      mark('injected')
      return { injected: true, seconds: buffer.duration, audio: st.ctx.state }
    },
    async stats() {
      return { person: await audioStats(st.pc), omne: await audioStats(st.omne.at(-1) ?? null) }
    },
    close(all) {
      st.pc?.close()
      if (all) for (const pc of st.omne) pc.close()
      mark(all ? 'closed-both' : 'closed-person')
    },
  }
}

/** The person's call, opened before 通话; `via` per track: `direct` forwards it, `webaudio` mixes (for `inject`). */
export async function attachPersona(d, page, { instructions, via, hardMs = 120_000, label }) {
  const key = liveKey()
  if (key === '') throw new Error('this process has no GPT_LIVE_API_KEY')
  const redact = text => text.split(key).join('<redacted>')
  const log = d.file('persona.jsonl')
  const T0 = Date.now()
  const note = (what, data = {}) =>
    appendFileSync(log, `${redact(JSON.stringify({ t: Date.now() - T0, what, ...data }))}\n`)
  const deltas = []
  const state = { side: null, id: null, created: null, closed: null, usage: null, stopped: false }
  const acks = []

  function attach(id) {
    const side = new WebSocket(`${API}/${id}/attach`.replace('https:', 'wss:'), {
      headers: { Authorization: `Bearer ${key}` },
    })
    state.side = side
    side.addEventListener('message', ({ data }) => {
      let event
      try {
        event = JSON.parse(String(data))
      } catch {
        return note('side.raw', { size: String(data).length })
      }
      if (AUDIO.has(event.type)) return
      const who = {
        'session.output_transcript.delta': 'person',
        'session.input_transcript.delta': 'heard',
      }[event.type]
      if (who !== undefined) {
        deltas.push({ who, text: event.delta, at: Date.now(), startMs: event.start_ms })
        return note('transcript', { who, startMs: event.start_ms, text: event.delta })
      }
      if (event.type === 'session.closed') {
        state.closed = Date.now()
        state.usage = event.usage?.seconds ?? null
      }
      if (/appended$|^error$/u.test(event.type)) acks.push(event)
      note('side.event', { event })
    })
    side.addEventListener('close', ({ code }) => note('side.close', { code }))
  }

  offers.set(page, async sdp => {
    const body = { session: { model: LIVE, instructions }, transport: { type: 'webrtc', sdp } }
    note('create.request', { instructions })
    const response = await fetch(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    state.created = Date.now()
    let made
    try {
      made = JSON.parse(text)
    } catch {
      made = undefined
    }
    note('create.response', { status: response.status, error: made?.error ?? null })
    if (response.status !== 201 || typeof made?.transport?.sdp !== 'string')
      return { ok: false, status: response.status }
    state.id = made.session.id
    attach(state.id)
    return { ok: true, sdp: made.transport.sdp }
  })
  if (!exposed.has(page)) {
    exposed.add(page)
    await page.exposeFunction('__personaOffer', sdp => offers.get(page)(sdp))
  }
  await page.evaluate(pageSide)

  const finish = async (all, why) => {
    if (state.stopped) return
    state.stopped = true
    clearTimeout(hard)
    await page.evaluate(both => window.__persona.close(both), all).catch(() => undefined)
    const asked = Date.now()
    while (state.closed === null && Date.now() - asked < 5000) await sleep(100)
    state.side?.close()
    const end = state.closed ?? Date.now()
    const seconds = state.created === null ? 0 : (end - state.created) / 1000
    d.step(
      `「人」那一通收场（${why}）：上游 session.closed ${state.closed === null ? '没有看到' : `在关连接之后 ${String(state.closed - asked)} ms`}，计费 ${String(state.usage)} 秒，建会话到结束 ${seconds.toFixed(1)} s`,
    )
    const started = state.created === null ? '-' : new Date(state.created).toISOString()
    appendFileSync(
      CALLS,
      `| ${d.dir.split('/').at(-1)} ${label} 人 | ${started} | ${new Date(end).toISOString()} | ${seconds.toFixed(1)}（计费 ${String(state.usage)}） |\n`,
    )
  }
  const hard = setTimeout(() => {
    d.step(`到了硬上限 ${String(hardMs / 1000)} s：关两条连接`)
    void finish(true, 'hard stop')
  }, hardMs)

  const started = await page.evaluate(v => window.__persona.start(v), via)
  note('started', started)
  if (started.ok !== true) {
    await finish(false, 'not started')
    throw new Error(`the person's call did not open: ${JSON.stringify(started)}`)
  }
  d.step(
    `「人」那一通接好了（${via.mic}/${via.toPerson}）：建会话之后 ${String(Date.now() - state.created)} ms 收到音轨`,
  )

  const segments = () => {
    const out = []
    for (const delta of deltas) {
      const last = out.at(-1)
      if (last?.who === delta.who) last.text += delta.text
      else out.push({ who: delta.who, text: delta.text, at: delta.at, startMs: delta.startMs })
    }
    return out
  }
  let commands = 0
  return {
    T0,
    acks,
    segments,
    said: () =>
      segments()
        .filter(s => s.who === 'person')
        .map(s => s.text)
        .join(''),
    heard: () =>
      segments()
        .filter(s => s.who === 'heard')
        .map(s => s.text)
        .join(''),
    marks: () => page.evaluate(() => window.__persona.marks()),
    stats: () => page.evaluate(() => window.__persona.stats()),
    tell(content) {
      commands += 1
      const event = {
        type: 'session.instructions.append',
        event_id: `evt_persona_${String(commands)}`,
        delegation_id: null,
        content,
      }
      state.side?.send(JSON.stringify(event))
      note('side.send', { event })
    },
    inject: base64 => page.evaluate(b => window.__persona.inject(b), base64),
    stopped: () => state.stopped,
    close: () => finish(false, 'hang up'),
    closeBoth: why => finish(true, why),
    keep(name = 'persona.transcript.md') {
      const text = segments()
        .map(
          s =>
            `- +${((s.at - T0) / 1000).toFixed(1)} s ${s.who === 'person' ? '人说' : '人听到'}：${s.text}`,
        )
        .join('\n')
      writeFileSync(d.file(name), `${redact(text)}\n`)
      return text
    },
  }
}

/** Keeps audio stats every 2 s; `report` writes them, both transcripts and the latencies into the record. */
export function talkLog(d, persona) {
  const at = { pressed: null, connected: null }
  const stats = []
  let next = 0
  return {
    pressed: async () => (at.pressed = Date.now()),
    connected: () => (at.connected = Date.now()),
    async tick(ms) {
      if (ms < next) return
      next = ms + 2000
      const now = await persona.stats().catch(failure => ({ failure: String(failure) }))
      stats.push({ ms, ...now })
    },
    report(call) {
      const rel = t => (at.pressed === null ? NaN : (t - at.pressed) / 1000)
      const segments = persona.segments()
      const firstPerson = segments.find(s => s.who === 'person')
      const firstOmne = call.lines.find(line => line.role === 'assistant')
      d.step(
        `时延：按下到接通 ${(call.micMs / 1000).toFixed(1)} s；到「人」第一句（转写到达）${firstPerson === undefined ? '没有' : `${rel(firstPerson.at).toFixed(1)} s`}；到 omne 第一句字幕 ${firstOmne === undefined ? '没有' : `${(firstOmne.at / 1000).toFixed(1)} s`}`,
      )
      for (const each of stats)
        d.record(
          `  - 声音 +${(each.ms / 1000).toFixed(0)} s：人 ${JSON.stringify(each.person)}；omne ${JSON.stringify(each.omne)}`,
        )
      d.record(
        `\n「人」那一通的转写（人说 = 它的输出，人听到 = omne 的声音）：\n${segments
          .map(
            s =>
              `- +${rel(s.at).toFixed(1)} s ${s.who === 'person' ? '人说' : '人听到'}：${s.text}`,
          )
          .join('\n')}\n`,
      )
      d.record(
        `\nomne 的字幕：\n${call.final.map(line => `- ${line.role}：${line.text}`).join('\n')}\n`,
      )
      d.record(`\n「人」旁路上的命令应答：${JSON.stringify(persona.acks).slice(0, 600)}\n`)
      persona.keep()
      return { stats, at }
    },
  }
}

const countEnds = text =>
  (text.match(/^#\d+ message\.\w+: Live call[^\n]*: it ended/gmu) ?? []).length

/** Opens the person, presses 通话, tells the person the line is up once it is, and hangs up when `until` holds. */
export async function callWithPersona(d, page, snap, options) {
  const { instructions, via, kick, until, seconds, onTick = async () => undefined } = options
  const label = options.label ?? 'call'
  const hardMs = options.hardMs ?? 120_000
  const persona = await attachPersona(d, page, { instructions, via, label, hardMs })
  const endedBefore = countEnds(history(d))
  d.record(`\n「人」的人设：\n\n${instructions}\n`)
  const talk = talkLog(d, persona)
  try {
    const call = await callAndHangUp(d, page, snap, {
      label,
      seconds,
      settleMs: options.settleMs ?? 5000,
      onPressed: talk.pressed,
      onConnected: async () => {
        talk.connected()
        persona.tell(kick)
      },
      onTick: async ms => {
        await talk.tick(ms)
        await onTick(ms, persona)
      },
      until: () => until(persona),
    })
    // The person's own transcript comes seconds after the sound; it keeps listening until what it heard stops growing.
    for (
      let last = persona.heard(), still = 0, waited = 0;
      still < 2000 && waited < 6000;
      waited += 250
    ) {
      await sleep(250)
      still = persona.heard() === last ? still + 250 : 0
      last = persona.heard()
    }
    await persona.close()
    const endsIn = () => countEnds(keepHistory(d)) - endedBefore
    let ends = endsIn()
    for (let turn = 0; turn < 10 && ends === 0; turn += 1) {
      await sleep(1000)
      ends = endsIn()
    }
    d.step(`omne 那一通的结局写进了会话历史：${ends > 0 ? '有（it ended）' : '没有'}`)
    talk.report(call)
    return { call, persona, ended: ends > 0 }
  } finally {
    await persona.closeBoth('journey end')
  }
}

/** Voiced spans from the desktop's connection: `person` goes up as its microphone, `omne` comes down. */
export function voices(persona, threshold = 0.01) {
  const timeline = []
  const spans = side => {
    const out = []
    for (const point of timeline) {
      const on = point[side] > threshold
      const last = out.at(-1)
      if (on && (last === undefined || last.to !== null)) out.push({ from: point.ms, to: null })
      if (!on && last?.to === null) last.to = point.ms
    }
    return out
  }
  return {
    timeline,
    spans,
    async read(ms) {
      const { omne } = await persona.stats().catch(() => ({ omne: {} }))
      timeline.push({ ms, person: omne?.source?.level ?? 0, omne: omne?.in?.level ?? 0 })
      return timeline.at(-1)
    },
    voicedFor(side) {
      const last = spans(side).at(-1)
      return last === undefined || last.to !== null ? 0 : (timeline.at(-1)?.ms ?? 0) - last.from
    },
    describe: side =>
      spans(side)
        .map(s => `${(s.from / 1000).toFixed(1)}–${s.to === null ? '…' : (s.to / 1000).toFixed(1)}`)
        .join('、'),
  }
}
