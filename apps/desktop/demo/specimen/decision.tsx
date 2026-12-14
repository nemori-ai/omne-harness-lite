import { useEffect, useMemo, useState } from 'react'
import type {
  HumanInterventionCardItem,
  HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import { CardsHub, SessionCards } from '@omne-harness/human-intervention-ui'
import '@omne-harness/human-intervention-ui/human-intervention-ui.css'
import type { ClientOf } from '@omne-harness/sdk/core'

/**
 * The decision paper drawn from card data, for the states the real app cannot be brought to on purpose (R7): a
 * section closed elsewhere. The cards are the walk's own question and a release card; a client in the page lists
 * them, says the question was already decided elsewhere when it is submitted, and lists the release card after.
 * `?decision=release` lists the release card alone (R7b): one section with two short one-time options answers with
 * them as buttons, each with the glyph of the role its asker gave it, and the kind line ends with when it was asked.
 * `?decision=form` lists a form card alone (R7c): its fields, where its secret values go and its marks. Its client
 * never says what came of a submit, so the paper stays in 结果不明 with the secret values gone from it.
 */
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_visualwalk00000001'
const TENANT_REF = 'tenant-specimen'

const ref = (cardId: string) => ({
  request: { tenantRef: TENANT_REF, requestId: `request-${cardId}` },
  cardId,
})

const QUESTION: HumanInterventionCardItem = {
  card: {
    kind: 'pending',
    ref: ref('port'),
    revision: '1',
    question: {
      kind: 'question',
      cardId: 'port',
      title: '开发服务器用哪个端口？',
      description: '8080 被本机另一个进程占用。',
      declineConsequence: '跳过之后这一轮按没有回答继续。',
      options: [
        { id: 'p8081', label: '8081（推荐）', description: '下一个空闲的端口。' },
        { id: 'p3000', label: '3000', description: '框架的缺省端口。' },
      ],
    },
  },
  origin: { kind: 'tool', sessionRef: SESSION, toolCallRef: 'call-ask' },
  displayContext: 'Ask',
}

const option = (
  id: string,
  label: string,
  scope: string,
  role: 'approve' | 'reject',
  offered: boolean,
  lasting: boolean,
) => ({
  id,
  label,
  description: scope,
  role,
  offered,
  lasting,
})

/** Asked a little over two hours before the page opened: the kind line reads 2 小时前 for the whole walk. */
const ASKED_AT = new Date(Date.now() - 125 * 60_000).toISOString()

const RELEASE: HumanInterventionCardItem = {
  card: {
    kind: 'pending',
    ref: ref('release'),
    revision: '1',
    question: {
      kind: 'release',
      cardId: 'release',
      title: '删除资料「搬家清单草稿」',
      description: '',
      declineConsequence: '这一次调用不执行。',
      target: { tool: 'Shell', command: 'execute', preview: 'rm 资料库/搬家清单草稿.md' },
      gateTitle: '执行命令',
      arguments: { text: '{"script":"rm 资料库/搬家清单草稿.md"}', truncated: false, digest: '' },
      origin: { session: SESSION, agent: 'exe-visual' },
      options: [
        option('deny-once', '这一次不放行', '只对这一次调用。', 'reject', true, false),
        option('allow-once', '这一次放行', '只对这一次调用。', 'approve', true, false),
        option(
          'allow-session',
          '这个会话里都放行',
          '这个会话里同一类动作。',
          'approve',
          true,
          true,
        ),
        option('allow-always', '以后都放行', '以后同一类动作。', 'approve', true, true),
        option('deny-always', '以后都不放行', '以后同一类动作。', 'reject', false, true),
      ],
    },
  },
  origin: { kind: 'admission', sessionRef: SESSION },
  displayContext: '',
  askedAt: ASKED_AT,
}

const field = (name: string, label: string, kind: 'text' | 'number' | 'boolean', extra = {}) => ({
  name,
  label,
  description: '',
  kind,
  values: [],
  required: false,
  secret: false,
  ...extra,
})

const FORM: HumanInterventionCardItem = {
  card: {
    kind: 'pending',
    ref: ref('form'),
    revision: '1',
    question: {
      kind: 'form',
      cardId: 'form',
      title: '登录纸品店，订搬家用的纸箱',
      description: '下单要用你在纸品店的账号。',
      declineConsequence: '不填的话这一轮不下单，先把清单留着。',
      fields: [
        field('account', '账号', 'text', { required: true }),
        field('password', '密码', 'text', {
          required: true,
          secret: true,
          description: '只填进纸品店的登录页。',
        }),
        {
          ...field('size', '纸箱大小', 'text'),
          kind: 'choice',
          values: [
            { id: 'v1', label: '小号' },
            { id: 'v2', label: '中号' },
            { id: 'v3', label: '大号' },
          ],
        },
        {
          ...field('extras', '一起买', 'text'),
          kind: 'choices',
          values: [
            { id: 'v1', label: '胶带' },
            { id: 'v2', label: '气泡膜' },
            { id: 'v3', label: '记号笔' },
          ],
        },
        field('count', '数量', 'number'),
        field('invoice', '要发票', 'boolean'),
      ],
      destination: { kind: 'browser-origin', origin: 'https://paper.example.com' },
      remember: true,
      options: [{ id: 'later', label: '这次先不买', description: '清单留着，以后再说。' }],
    },
  },
  origin: { kind: 'tool', sessionRef: SESSION, toolCallRef: 'call-form' },
  displayContext: 'Ask',
  askedAt: ASKED_AT,
}

type Client = ClientOf<HumanInterventionProtocol>

const PAPERS: Readonly<Record<string, readonly HumanInterventionCardItem[]>> = {
  release: [RELEASE],
  form: [FORM],
}

function specimenClient(which: string): Client {
  let pending = [...(PAPERS[which] ?? [QUESTION, RELEASE])]
  const wakers = new Set<() => void>()
  const changed = () => {
    for (const wake of wakers) wake()
  }
  const page = () => ({
    outcome: 'succeeded',
    body: { items: pending, next: null, snapshotRef: 'specimen', completeness: 'complete' },
  })
  return {
    'list-cards': async () => page(),
    'read-card': async () => ({ outcome: 'unavailable' }),
    'submit-reply': async (body: { card: { cardId: string } }) => {
      pending = pending.filter(item => item.card.ref.cardId !== body.card.cardId)
      queueMicrotask(changed)
      return {
        outcome: 'succeeded',
        body: {
          kind: 'already-decided',
          decision: {
            ref: {
              card: ref(body.card.cardId),
              decisionId: 'decided-elsewhere',
              submission: { tenantRef: TENANT_REF, actorRef: 'elsewhere', operationId: 'o' },
            },
            reply: { kind: 'selection', optionId: 'p3000' },
            basisRef: 'basis',
            commitReceipt: 'receipt',
          },
        },
      }
    },
    'query-submit-reply': async () => ({ outcome: 'unknown' }),
    'submit-form': async () => ({ outcome: 'unknown' }),
    'query-submit-form': async () => ({ outcome: 'unknown' }),
    observe: {
      'observe-cards': (_open: unknown, options: { signal: AbortSignal }) =>
        (async function* frames() {
          while (!options.signal.aborted) {
            await new Promise<void>(resolve => {
              wakers.add(resolve)
              options.signal.addEventListener('abort', () => resolve(), { once: true })
            })
            wakers.clear()
            if (!options.signal.aborted) yield { kind: 'changed' }
          }
          return { kind: 'aborted' }
        })(),
    },
  } as unknown as Client
}

export function DecisionSpecimen() {
  const hub = useMemo(
    () =>
      new CardsHub({
        client: specimenClient(new URLSearchParams(location.search).get('decision') ?? ''),
      }),
    [],
  )
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <main className="specimen-decision" data-specimen={ready ? 'ready' : 'loading'}>
      <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
    </main>
  )
}
