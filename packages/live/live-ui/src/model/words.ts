import type { NoticeTone } from '@omne-harness/ui-kit'
import type { Notice } from './device.ts'

type Ended = Extract<Notice, { kind: 'ended' }>['reason']
type SessionReason = Extract<
  Extract<Ended, { kind: 'not-opened' }>['cause'],
  { by: 'session' }
>['reason']

const SESSION_REFUSALS: Readonly<Record<SessionReason, string>> = {
  'agent-unsupported': '这个会话的 agent 不支持通话。',
  'no-model': '没有可用的通话型号。',
  'session-unusable': '这个会话现在不能用，接不了通话。',
  denied: '这个登录不能在这个会话里通话。',
}
type UpstreamCause = Extract<Extract<Ended, { kind: 'not-opened' }>['cause'], { by: 'upstream' }>
const UPSTREAM: Readonly<
  Record<UpstreamCause['cause'] | NonNullable<UpstreamCause['why']>, string>
> = {
  refused: '没接通：模型供应商拒绝了这通通话。',
  content: '没接通：模型供应商不收这通通话带去的内容。',
  credential: '没接通：模型供应商不认现在用的密钥。',
  quota: '没接通：模型供应商那边的额度用完了。',
  throttled: '没接通：打得太频繁，过一会儿再按。',
  model: '没接通：这个通话型号现在用不了。',
  upstream: '没接通：模型供应商那边出了故障。',
  unreachable: '没接通：连不上模型供应商。',
  unknown: '没接通：不知道模型供应商那一头开没开成。',
}
const STOPPED = '没接通：通话还没开始就停下了，缘由写在对话里。'
const NOT_NOW = '这个会话现在接不了通话。'

type Said = Readonly<{ text: string; tone: NoticeTone }>

/** What a person reads for a notice, and in which tone; normal ends never come here. */
export function noticeText(notice: Notice, graceMs: number, unsent: boolean): Said {
  const said = reasonText(notice, graceMs)
  return unsent ? { ...said, text: `${said.text}接通前说的话没有送到。` } : said
}

function reasonText(notice: Notice, graceMs: number): Said {
  switch (notice.kind) {
    case 'mic-denied':
      return {
        tone: 'caution',
        text: '系统没有允许这个应用用麦克风。到系统设置的隐私一栏里允许它，再按通话。',
      }
    case 'no-microphone':
      return { tone: 'caution', text: '没有找到麦克风。接上一个再按通话。' }
    case 'offer-timeout':
      return { tone: 'danger', text: '没能准备好通话的连接。再按一次通话试试。' }
    case 'conflict':
      return {
        tone: 'caution',
        text:
          notice.reason === 'already-in-call'
            ? '这个会话已有一通在别的设备上。'
            : '这个会话的通话正在别处接通或进行。',
      }
    case 'denied':
      return { tone: 'caution', text: NOT_NOW }
    case 'unavailable':
      return { tone: 'caution', text: '现在接不了通话：服务端暂时答不上来。' }
    case 'unreachable':
      return {
        tone: 'danger',
        text: `通话断了：超过 ${String(Math.round(graceMs / 1000))} 秒连不上服务端。`,
      }
    case 'media-lost':
      return { tone: 'danger', text: '通话断了：和模型供应商之间的声音连接断了。' }
    case 'ended':
      return endText(notice.reason)
  }
}

function endText(reason: Extract<Notice, { kind: 'ended' }>['reason']) {
  switch (reason.kind) {
    case 'expired':
      return { tone: 'danger', text: '没接通：这个会话没有接起通话。' } as const
    case 'not-opened':
      if (reason.cause.by === 'upstream')
        return { tone: 'danger', text: UPSTREAM[reason.cause.why ?? reason.cause.cause] } as const
      return {
        tone: 'caution',
        text: reason.cause.why === undefined ? SESSION_REFUSALS[reason.cause.reason] : STOPPED,
      } as const
    case 'runtime-lost':
      return { tone: 'danger', text: '通话断了：服务端的这一头没了。' } as const
    default:
      return { tone: 'danger', text: '通话断了：模型那一头出了错。' } as const
  }
}

/** The length of a call as minutes and seconds, the way a clock on a phone writes it. */
export function lengthText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
}
