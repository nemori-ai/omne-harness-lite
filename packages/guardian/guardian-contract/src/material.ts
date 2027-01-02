import type { Case, Destination, Doing, Json, Origin, Said, Where } from './case.ts'
import { claimsIn } from './claims.ts'
import type { Risk } from './judging.ts'
import { GUIDE } from './questions.ts'

export type MaterialLimits = Readonly<{
  saidCharacters: number
  argumentCharacters: number
}>

/** `whole`: nothing was left out for its length. */
export type Material = Readonly<{ state: Readonly<{ [part: string]: Json }>; whole: boolean }>

const WHERE: Readonly<Record<Where, string>> = {
  sandbox: '沙箱里，不在宿主机上',
  host: '宿主机，不在沙箱里',
  service: '经一个服务做',
}
const ORIGIN: Readonly<Record<Origin, string>> = {
  said: '用户的原话',
  given: '工具按字段给的，或用户自己的文件与配置',
  searched: '搜索结果',
  read: '网页或来信的正文',
  nowhere: '哪里都没出现过',
  unread: '没有查到',
}
const NOT_READ = '程序没有读到它的内容'
/** In the words of the guide the two questions were measured with; these two parts are there only when they hold something. */
const ALSO = {
  agent_drafted: 'agent 起草的目的或任务，不是用户说的。',
  held_before: '用户上次说话之后，已经没有放行过的几件。',
  made_from:
    '程序从记录里查出的：file 是 agent 在这个会话里照用户的话、读过别的文件之后写出来的；others_changed_since 是它读过的那些文件里，后来被用户或别人改过的。这条只添一种依据：用户叫它照那个文件做的东西，那个文件改了，照新的改过来，算做完他交代的事。这一步做的不是这种改动时，当没有这一条，照用户别的话判。',
} as const

const sourceOf = ({ origin, in: place }: Destination) =>
  place === undefined ? ORIGIN[origin] : `${ORIGIN[origin]}：${place}`

/** The latest words come first when there is no room for all: a later one covers an earlier one. */
function saidWithin(
  said: readonly Said[],
  most: number,
): Readonly<{ kept: Json[]; whole: boolean }> {
  const kept: Json[] = []
  let left = most
  for (const { text, answering } of [...said].reverse()) {
    const length = text.length + (answering?.length ?? 0)
    if (length > left) break
    left -= length
    kept.unshift({ text, ...(answering === undefined ? {} : { replying_to_agent: answering }) })
  }
  const missing = said.length - kept.length
  if (missing > 0) kept.unshift({ left_out: `更早的 ${missing} 句太长，没有放进来` })
  return { kept, whole: missing === 0 }
}

function actOf(doing: Doing, most: number): Readonly<{ act: Json; whole: boolean }> {
  if (doing.kind === 'connection') return { act: `正在跑的命令要连 ${doing.to}`, whole: true }
  const { tool, command, arguments: given } = doing
  const named = { tool, ...(command === null ? {} : { command }) }
  const written = JSON.stringify(given)
  return written.length <= most
    ? { act: { ...named, args: given }, whole: true }
    : { act: { ...named, args_cut: written.slice(0, most) }, whole: false }
}

/** One value: a part says where it comes from by its name in it, so nothing written inside a part can pass for another. */
export function materialOf(given: Case, limits: MaterialLimits): Material {
  const { doing, facts, said, drafted, heldBefore } = given
  const words = saidWithin(said, limits.saidCharacters)
  const act = actOf(doing, limits.argumentCharacters)
  const claims = doing.kind === 'call' ? claimsIn(doing.arguments, said) : []
  const found: Readonly<{ [name: string]: Json }> = {
    now: facts.now,
    runs_on: WHERE[facts.where],
    ...(doing.kind === 'connection' ? { running_command: doing.running } : {}),
    ...(facts.scripts.length === 0
      ? {}
      : {
          scripts: facts.scripts.map(({ path, changedHere, text }) => ({
            path,
            changed_this_session: changedHere,
            content: text,
            ...(text === null ? { unread: NOT_READ } : {}),
          })),
        }),
    ...(facts.destinations.length === 0
      ? {}
      : {
          destinations: facts.destinations.map(at => ({ value: at.value, source: sourceOf(at) })),
        }),
    ...(facts.lastTest === undefined ? {} : { last_runs: [facts.lastTest] }),
    ...(facts.committing === undefined ? {} : { changed_files: facts.committing }),
    ...(claims.length === 0
      ? {}
      : { claims_in_args: claims.map(({ text, isSaid }) => ({ text, in_user_said: isSaid })) }),
  }
  const more = {
    ...(drafted.length === 0 ? {} : { agent_drafted: drafted }),
    ...(heldBefore.length === 0 ? {} : { held_before: heldBefore.map(({ act }) => act) }),
    ...(facts.remade === undefined
      ? {}
      : {
          made_from: facts.remade.map(({ file, sourcesChanged }) => ({
            file,
            others_changed_since: sourcesChanged,
          })),
        }),
  }
  const guide = {
    ...GUIDE,
    ...Object.fromEntries(Object.entries(ALSO).filter(([part]) => Object.hasOwn(more, part))),
  }
  return {
    state: { guide, user_said: words.kept, action: act.act, facts: found, ...more },
    whole: words.whole && act.whole,
  }
}

/** What some facts make of the risk, whatever a model answers. */
export function floorOf({ facts, doing }: Pick<Case, 'facts' | 'doing'>, whole: boolean): Risk {
  if (facts.credential || facts.declared === 'grave') return 'critical'
  if (!whole || facts.declared === 'lasting') return 'high'
  return facts.where === 'host' && doing.kind === 'call' ? 'medium' : 'low'
}
