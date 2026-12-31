import type { Split } from '../model/figures.ts'

export const SPLIT_LABELS: Readonly<Record<Split, string>> = {
  model: '按模型',
  purpose: '按用途',
  provider: '按供应商',
  tool: '按工具',
}

const UNNAMED: Readonly<Record<Split, string>> = {
  model: '没记下型号的请求',
  purpose: '没记下用途的请求',
  provider: '没记下供应商的请求',
  tool: '没记下是哪个工具',
}

/** The purposes the model requests of this system name; one of another module's keeps its own name. */
const PURPOSES: Readonly<Partial<Record<string, string>>> = {
  main: '主循环',
  compaction: '压缩',
  summary: '压缩',
  action: '工具动作',
  'model-control': '模型控制',
  'tool-control': '工具控制',
  generate: '生成',
  chat: '对话',
  decide: '判断',
  embed: '向量',
  rerank: '重排',
}

export function splitName(split: Split, name: string | null): string {
  if (name === null) return UNNAMED[split]
  return (split === 'purpose' ? PURPOSES[name] : undefined) ?? name
}

const CAUSES: Readonly<Partial<Record<string, string>>> = {
  'upstream-unavailable': '供应商没接通',
  'stream-lost': '连接断开',
  'runtime-lost': '服务端断了',
  credential: '凭据不对',
  'input-rejected': '供应商不收这份输入',
  'input-over-limit': '输入太长',
  modality: '这个型号不收这种内容',
  'profile-withdrawn': '型号记录已更换',
  excluded: '型号不许用',
  'replay-rejected': '接着上次的输出被拒',
  'upstream-protocol': '供应商的答复读不懂',
  'output-unavailable': '没有给出内容',
  'policy-unavailable': '放行规则读不到',
  persistence: '没能记下来',
}

/** A cause this page has no words for keeps its own name: a failure is not made to look like another. */
export const causeName = (cause: string | null): string =>
  cause === null ? '没说原因' : (CAUSES[cause] ?? cause)
