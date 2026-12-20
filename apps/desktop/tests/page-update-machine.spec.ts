import { describe, expect, it } from 'vitest'
import {
  UPDATE_START,
  stepUpdate,
  type Offered,
  type Update,
  type UpdateEvent,
  type UpdateState,
} from '../src/main/page-update-machine.ts'

const offered = (version: string, digest = `d-${version}`): Offered => ({
  version,
  digest,
  note: `note of ${version}`,
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dc',
})
const V = offered('0.2.0')
const W = offered('0.3.0')
const SERVING = 'd-serving'

const at = (state: UpdateState, refused: readonly string[] = []): Update => ({ state, refused })
const listed = (...versions: readonly Offered[]): UpdateEvent => ({
  kind: 'listed',
  versions,
  serving: SERVING,
})
const of = (kind: Exclude<UpdateState['kind'], 'unknown'>, version: Offered = V): UpdateState => ({
  kind,
  offered: version,
})

describe('a version the server supplies, v (T5)', () => {
  describe('not known', () => {
    it('the server has v: it is downloaded', () => {
      expect(stepUpdate(UPDATE_START, listed(V))).toEqual({
        update: at(of('downloading')),
        effects: [{ kind: 'download', offered: V }],
      })
    })

    it('the newest the server has is the one: an older one is not downloaded', () => {
      expect(stepUpdate(UPDATE_START, listed(V, W)).update).toEqual(at(of('downloading', W)))
    })

    it('nothing when the newest is the one served now, or one that was refused', () => {
      const served = offered('0.2.0', SERVING)
      expect(stepUpdate(UPDATE_START, listed(served))).toEqual({
        update: UPDATE_START,
        effects: [],
      })
      expect(stepUpdate(at({ kind: 'unknown' }, [V.digest]), listed(V))).toEqual({
        update: at({ kind: 'unknown' }, [V.digest]),
        effects: [],
      })
    })

    it.each([
      { kind: 'downloaded', offered: V },
      { kind: 'failed', offered: V, reason: 'x' },
      { kind: 'ready', offered: V },
      { kind: 'not-ready', offered: V, reason: 'x' },
      { kind: 'now', offered: V },
      { kind: 'later', offered: V },
      { kind: 'idle' },
      { kind: 'restarted' },
    ] as const)('%j changes nothing', event => {
      expect(stepUpdate(UPDATE_START, event)).toEqual({ update: UPDATE_START, effects: [] })
    })
  })

  describe('downloading v', () => {
    const now = at(of('downloading'))

    it('the server still has v: nothing changes', () => {
      expect(stepUpdate(now, listed(V))).toEqual({ update: now, effects: [] })
    })

    it('the server no longer has v: the download stops and is thrown away', () => {
      expect(stepUpdate(now, listed())).toEqual({
        update: UPDATE_START,
        effects: [{ kind: 'discard', offered: V }],
      })
    })

    it('downloaded and checked: it is started out of sight', () => {
      expect(stepUpdate(now, { kind: 'downloaded', offered: V })).toEqual({
        update: at(of('trying')),
        effects: [{ kind: 'try', offered: V }],
      })
    })

    it('the download failed or the check did not pass: not installed, not downloaded again, the person told why', () => {
      expect(stepUpdate(now, { kind: 'failed', offered: V, reason: '签名不对，没装' })).toEqual({
        update: at({ kind: 'unknown' }, [V.digest]),
        effects: [
          {
            kind: 'tell',
            notice: { kind: 'refused', version: V.version, reason: '签名不对，没装' },
          },
        ],
      })
    })

    it('a newer v′: this one stops and is thrown away, v′ is downloaded', () => {
      expect(stepUpdate(now, listed(V, W))).toEqual({
        update: at(of('downloading', W)),
        effects: [
          { kind: 'discard', offered: V },
          { kind: 'download', offered: W },
        ],
      })
    })

    it('the app starts again: back to not known, to ask the server again', () => {
      expect(stepUpdate(now, { kind: 'restarted' })).toEqual({ update: UPDATE_START, effects: [] })
    })

    it.each([
      { kind: 'ready', offered: V },
      { kind: 'not-ready', offered: V, reason: 'x' },
      { kind: 'now', offered: V },
      { kind: 'later', offered: V },
      { kind: 'idle' },
      { kind: 'downloaded', offered: W },
    ] as const)('%j changes nothing', event => {
      expect(stepUpdate(now, event)).toEqual({ update: now, effects: [] })
    })
  })

  describe('trying v', () => {
    const now = at(of('trying'))

    it('the server still has v, or no longer has it: the try goes on, what was installed stays', () => {
      expect(stepUpdate(now, listed(V))).toEqual({ update: now, effects: [] })
      expect(stepUpdate(now, listed())).toEqual({ update: now, effects: [] })
    })

    it('ready: the person is asked', () => {
      expect(stepUpdate(now, { kind: 'ready', offered: V })).toEqual({
        update: at(of('asking')),
        effects: [{ kind: 'ask', offered: V }],
      })
    })

    it('not ready: not asked, the person told why, not tried again', () => {
      expect(stepUpdate(now, { kind: 'not-ready', offered: V, reason: 'did not render' })).toEqual({
        update: at({ kind: 'unknown' }, [V.digest]),
        effects: [
          {
            kind: 'tell',
            notice: { kind: 'refused', version: V.version, reason: 'did not render' },
          },
        ],
      })
    })

    it('a newer v′: this try stops, v′ is downloaded', () => {
      expect(stepUpdate(now, listed(V, W))).toEqual({
        update: at(of('downloading', W)),
        effects: [
          { kind: 'stop-trying', offered: V },
          { kind: 'download', offered: W },
        ],
      })
    })

    it('listed reports the offered version is already serving: stops trying and returns to unknown', () => {
      expect(stepUpdate(now, { kind: 'listed', versions: [V], serving: V.digest })).toEqual({
        update: at({ kind: 'unknown' }),
        effects: [{ kind: 'stop-trying', offered: V }],
      })
    })

    it('the app starts again: it is tried again', () => {
      expect(stepUpdate(now, { kind: 'restarted' })).toEqual({
        update: now,
        effects: [{ kind: 'try', offered: V }],
      })
    })

    it.each([
      { kind: 'downloaded', offered: V },
      { kind: 'failed', offered: V, reason: 'x' },
      { kind: 'now', offered: V },
      { kind: 'later', offered: V },
      { kind: 'idle' },
      { kind: 'ready', offered: W },
    ] as const)('%j changes nothing', event => {
      expect(stepUpdate(now, event)).toEqual({ update: now, effects: [] })
    })
  })

  describe('asking about v', () => {
    const now = at(of('asking'))

    it('the server no longer has v: the question is taken back, what was installed stays', () => {
      expect(stepUpdate(now, listed())).toEqual({
        update: UPDATE_START,
        effects: [{ kind: 'withdraw', offered: V }],
      })
    })

    it('“switch now”: it is switched to', () => {
      expect(stepUpdate(now, { kind: 'now', offered: V })).toEqual({
        update: UPDATE_START,
        effects: [{ kind: 'switch', offered: V }],
      })
    })

    it('“switch when idle”: it waits for idle', () => {
      expect(stepUpdate(now, { kind: 'later', offered: V })).toEqual({
        update: at(of('waiting')),
        effects: [],
      })
    })

    it('idle while nobody answered: it is switched to', () => {
      expect(stepUpdate(now, { kind: 'idle' })).toEqual({
        update: UPDATE_START,
        effects: [
          { kind: 'withdraw', offered: V },
          { kind: 'switch', offered: V },
        ],
      })
    })

    it('a newer v′: the question is taken back, v′ is downloaded', () => {
      expect(stepUpdate(now, listed(V, W))).toEqual({
        update: at(of('downloading', W)),
        effects: [
          { kind: 'withdraw', offered: V },
          { kind: 'download', offered: W },
        ],
      })
    })

    it('the app starts again: it is asked again', () => {
      expect(stepUpdate(now, { kind: 'restarted' })).toEqual({
        update: now,
        effects: [{ kind: 'ask', offered: V }],
      })
    })

    it.each([
      listed(V),
      { kind: 'downloaded', offered: V },
      { kind: 'failed', offered: V, reason: 'x' },
      { kind: 'ready', offered: V },
      { kind: 'not-ready', offered: V, reason: 'x' },
      { kind: 'now', offered: W },
    ] as const)('%j changes nothing', event => {
      expect(stepUpdate(now, event)).toEqual({ update: now, effects: [] })
    })
  })

  describe('waiting for idle to switch to v', () => {
    const now = at(of('waiting'))

    it('the server no longer has v: back to not known', () => {
      expect(stepUpdate(now, listed())).toEqual({ update: UPDATE_START, effects: [] })
    })

    it('“switch now” or idle: it is switched to', () => {
      for (const event of [{ kind: 'now', offered: V }, { kind: 'idle' }] as const)
        expect(stepUpdate(now, event)).toEqual({
          update: UPDATE_START,
          effects: [{ kind: 'switch', offered: V }],
        })
    })

    it('a newer v′: v′ is downloaded', () => {
      expect(stepUpdate(now, listed(V, W))).toEqual({
        update: at(of('downloading', W)),
        effects: [{ kind: 'download', offered: W }],
      })
    })

    it('the app starts again: it still waits', () => {
      expect(stepUpdate(now, { kind: 'restarted' })).toEqual({ update: now, effects: [] })
    })

    it.each([
      listed(V),
      { kind: 'later', offered: V },
      { kind: 'downloaded', offered: V },
      { kind: 'failed', offered: V, reason: 'x' },
      { kind: 'ready', offered: V },
      { kind: 'not-ready', offered: V, reason: 'x' },
    ] as const)('%j changes nothing', event => {
      expect(stepUpdate(now, event)).toEqual({ update: now, effects: [] })
    })
  })

  it('a refused version is remembered past everything else that happens', () => {
    const refused = at(of('downloading', W), [V.digest])
    const next = stepUpdate(refused, { kind: 'downloaded', offered: W }).update
    expect(next.refused).toEqual([V.digest])
    expect(stepUpdate(at({ kind: 'unknown' }, [V.digest]), listed(V)).effects).toEqual([])
  })
})
