import { readTenantText } from '@omne-harness/public-contract'
import { InlineNotice, LoadingIndicator } from '@omne-harness/ui-kit'
import {
  compareInstants,
  encodeInstant,
  parseInstant,
  type Instant,
} from '@omne-harness/utc-instant'
import { useEffect, useState, type JSX } from 'react'
import type { EndpointState } from './endpoint-state.tsx'
import { mcpEndpointConnect } from './parts.ts'
import type { McpStatus } from './port.ts'
import { reasonOf } from './reasons.ts'

const POLL_MS = 2_000

/** Why a connection could not be begun, in the person's words; the server's sentence is for the machine. */
const NOT_BEGUN: Readonly<Record<string, string>> = {
  disabled: '这个接入点停用了。',
  'target-missing': '还没有地址：在下面「连接目标」一行填上。',
  'target-invalid': '地址不对：要 https，或本机回环地址上的 http。',
  'client-id-invalid': '「客户端标识」的配值不对，在下面那一行改。',
  'no-resource-metadata': '对方没有说明它要怎样授权，这个地址接不了 OAuth。',
  'no-authorization-server': '对方没有给出授权服务器，这个地址接不了 OAuth。',
  'issuer-mismatch': '授权服务器说的身份和它的地址对不上，不连。',
  'no-pkce': '授权服务器不支持 PKCE（S256），不连。',
  'insecure-endpoint': '授权服务器给的地址不是 https，不连。',
  malformed: '授权服务器的说明读不懂。',
  'no-registration':
    '对方要求先登记一个应用：在对方那里登记，回跳地址填下面这个，得到的客户端标识填进下面「客户端标识」一行，再点「连接」。',
  'registration-refused':
    '对方拒绝了自动登记：在对方那里登记一个应用，回跳地址填下面这个，客户端标识填进下面「客户端标识」一行。',
}

type Said = Readonly<{ text: string; raw?: string }>

const LATER: Said = { text: '现在连不了，稍后再试。' }
const NOT_ENDED: Said = { text: '没有断开，稍后再试。' }
const END_UNKNOWN: Said = { text: '不知道断开没有：上面是重新读到的状态。' }

/** A sign-in begun from this page: when it ends, and how many minutes it was open when begun. */
type SignIn = Readonly<{ until: Instant; minutes: number }>

const signInOf = (until: Instant): SignIn => ({
  until,
  minutes: Math.max(1, Math.round((Date.parse(encodeInstant(until)) - Date.now()) / 60_000)),
})

function lapsedAt(signIn: SignIn): boolean {
  const now = parseInstant(new Date().toISOString())
  return now.ok && compareInstants(now.value, signIn.until) >= 0
}

function notBegun(reason: string, text: string): Said {
  const known = NOT_BEGUN[reason]
  return known === undefined
    ? { text: `连不上：${reasonOf(text).said}。`, raw: text }
    : { text: known }
}

type Props = Readonly<{
  status: McpStatus | null
  tenant: string
  name: string
  state: EndpointState
  reread: () => void
  ending: Ending
}>

/** Ending a connection that is there: offered behind the endpoint's ⋯; a failed or unknown end is said here. */
export type Ending = Readonly<{ ended: Said | null; disconnect: (() => void) | undefined }>

export function useEnding(
  status: McpStatus | null,
  tenant: string,
  name: string,
  state: EndpointState,
  reread: () => void,
): Ending {
  const [ended, setEnded] = useState<Said | null>(null)
  const endpoint = state.kind === 'read' ? state.body.endpoint : undefined
  const owner = readTenantText(tenant)
  const end = status?.disconnect
  const there =
    endpoint?.connect !== undefined &&
    endpoint.connect !== 'connecting' &&
    endpoint.credentialState === 'present'
  if (!there || end === undefined || owner === undefined) return { ended, disconnect: undefined }
  const disconnect = () => {
    setEnded(null)
    void end({ tenant: owner, name })
      .then(answer => {
        if (answer.outcome !== 'succeeded')
          setEnded(answer.outcome === 'unknown' ? END_UNKNOWN : NOT_ENDED)
      })
      .catch(() => setEnded(NOT_ENDED))
      .finally(reread)
  }
  return { ended, disconnect }
}

/** OAuth endpoints only: connect in the system browser, wait for the consent, or end the connection. */
export function EndpointConnect({
  status,
  tenant,
  name,
  state,
  reread,
  ending,
}: Props): JSX.Element | null {
  const [said, setSaid] = useState<Said | null>(null)
  const [signIn, setSignIn] = useState<SignIn | null>(null)
  const { ended, disconnect } = ending
  const endpoint = state.kind === 'read' ? state.body.endpoint : undefined
  const connecting = endpoint?.connect === 'connecting'
  const present = endpoint?.credentialState === 'present'
  useEffect(() => {
    if (present) setSignIn(null)
  }, [present])
  useEffect(() => {
    if (!connecting) return
    const timer = setInterval(reread, POLL_MS)
    return () => clearInterval(timer)
  }, [connecting, reread])
  const owner = readTenantText(tenant)
  if (endpoint?.connect === undefined || status === null || owner === undefined) return null
  const begin = status['begin-connect']
  const connect = () => {
    setSaid(null)
    setSignIn(null)
    void begin?.({ tenant: owner, name })
      .then(answer => {
        if (answer.outcome === 'succeeded') {
          window.open(answer.body.url, '_blank', 'noopener')
          setSignIn(signInOf(answer.body.expiresAt))
        } else
          setSaid(
            answer.outcome === 'not-committed'
              ? notBegun(answer.body.reason, answer.body.text)
              : LATER,
          )
      })
      .catch(() => setSaid(LATER))
      .finally(reread)
  }
  const label = endpoint.credentialState === 'reconnect-required' ? '重新连接' : '连接'
  const lapsed = signIn !== null && !connecting && lapsedAt(signIn)
  const action = connecting
    ? {}
    : present
      ? disconnect === undefined
        ? {}
        : { action: { label: '重试', onClick: disconnect } }
      : begin === undefined
        ? {}
        : {
            action: { label, onClick: connect },
          }
  const shown: Said | null = connecting
    ? {
        text:
          signIn === null
            ? '在浏览器里同意之后回到这里。'
            : `在浏览器里同意之后回到这里，${String(signIn.minutes)} 分钟内有效。`,
      }
    : present
      ? ended
      : (said ??
        (lapsed
          ? { text: `上次的登录过期了，没有连上：再点一次「${label}」。` }
          : { text: '这个接入点要先经 OAuth 连上。' }))
  if (shown === null) return null
  return (
    <div className="mcp-endpoint-connect" aria-busy={connecting} {...mcpEndpointConnect.props}>
      <InlineNotice
        {...(present && ended === NOT_ENDED
          ? { tone: 'danger' as const }
          : {
              tone: present && ended === END_UNKNOWN ? ('unknown' as const) : ('neutral' as const),
              role: 'status' as const,
            })}
        {...action}
        {...(shown.raw === undefined ? {} : { detail: shown.raw })}
      >
        <p>{shown.text}</p>
      </InlineNotice>
      {connecting ? <LoadingIndicator size="sm" /> : null}
      {present || endpoint.callback === undefined ? null : (
        <p className="mcp-endpoint-callback">
          回跳地址（在对方那里登记应用时填它）：<code>{endpoint.callback}</code>
        </p>
      )}
    </div>
  )
}
