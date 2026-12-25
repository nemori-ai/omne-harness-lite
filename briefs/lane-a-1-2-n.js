export const meta = {
  name: 'lane-a-1-2-roots',
  description: '甲道 1.2「改」：一次调用带几个工作区的形状与欠着的告诉；同时把架构核对里局部的几处改掉；再只读核对',
  phases: [{ title: '写' }, { title: '核对' }],
}
const RP = '$TREES'
const T = `${RP}/workspace-upgrade/tmp/workspace-upgrade`
const S = { type: 'array', items: { type: 'string' } }
const OUT = { type: 'object', required: ['commit', 'done', 'gates', 'decided', 'specIssues', 'notDone', 'next'], properties: {
  commit: { type: 'string', description: '交回时分支头的提交号' },
  done: { type: 'array', items: { type: 'object', required: ['item', 'commit', 'what'], properties: { item: { type: 'string' }, commit: { type: 'string' }, what: { type: 'string' } } } },
  gates: { type: 'array', items: { type: 'object', required: ['command', 'exit', 'line'], properties: { command: { type: 'string' }, exit: { type: ['number', 'string'] }, line: { type: 'string' } } } },
  decided: S, specIssues: S, notDone: S, next: S } }
const CHECK = { type: 'object', required: ['findings', 'held', 'notChecked'], properties: {
  findings: { type: 'array', items: { type: 'object', required: ['title', 'where', 'sequence', 'consequence', 'level'], properties: { title: { type: 'string' }, where: { type: 'string' }, sequence: { type: 'string' }, consequence: { type: 'string' }, level: { enum: ['丢内容或漏告诉', '说的不是真的', '其他'] } } } },
  held: S, notChecked: S } }
phase('写')
const [roots, local] = await parallel([
  () => agent(`先完整读 ${T}/brief-common.md 并照它做。工作树：${RP}/ws-edit，分支 panqiwei/workspace-edit，卡 #2602，构建机 用检出 a。起点头 ${args.head}。
做架构核对的结构性第 0 条，连同第 17、25 条。设计已定、已经有人拿反例打过：${T}/design-shape/roots.md、roots-table.md、roots/（两份模型）。规格已改好，在这条分支上（提交 07ce734942 里 tool、workspace 两组）。施工清单是 ${T}/handover-shape.json 第二份的 final.codePlan，你只做「甲」的三笔，次序不换：甲1 换形状、单个工作区行为一处不变；甲2 说得出不全；甲3 落账前从内存说的那一次换成账本里的待办。final.openChoices 里标「写者要核」的几条先核再动手。
Telling 与 Scope 两份模型随它们守的成员留下，带负对照。会话存储组合版本若已在这条分支上升过，就在同一版里改，不另升。
另一位同时在 ${RP}/ws-land 上改 packages/execution 的另存、file-view 与 common 的行差异、workspace 的作者种类：你不碰那几处。
最后的头上把门禁全套重跑一次。`, { label: '1.2-n', phase: '写', schema: OUT, agentType: 'general-purpose' }),
  () => agent(`先完整读 ${T}/brief-common.md 并照它做。工作树：${RP}/ws-land，分支 ${args.sideBranch}，卡 #2602，构建机 用检出 c。起点头 ${args.head}。
改架构核对里局部的四条，原文在 ${T}/check-arch.json 的 findings，第 4、5、9、30 条，每条带复核；先读复核的 why，复核推翻的那一部分不做：
- 4：作者是哪一种由协议说，界面不拿「你」这个字认人。
- 5：行差异与 LineSpan 只用 packages/common/line-changes 那一份，删掉另一套；改动大时两边说的行要一样，用性质测试对着旧的两套各跑一遍再删。
- 9：另存的配置只存一份，或在装配时核对两处一致。
- 30：另存按租户分份、单份有上限（在换上之前拒绝，写明能留多大）、答复写明最早哪一刻空出来；规格已补在 packages/execution/SPEC.md「按内容核对的写」。held-limits.json 随之改。界面与 agent 的回执照实说。
另一位同时在 ${RP}/ws-edit 上改 packages/tool、会话的事实与 packages/workspace/workspace 的改动记录：你不碰那几处。`, { label: '1.2-o', phase: '写', schema: OUT, agentType: 'general-purpose' }),
])
phase('核对')
const check = roots && await agent(`你只读，不改任何文件，不跑重活。工作树 ${RP}/ws-edit，看提交 ${args.head}..${roots.commit}。设计在 ${T}/design-shape/roots.md（「要守的」五条）与 roots-table.md。
只答一件：那五条在真实代码里守没守住。沿每一条能改文件、能收结局、能丢失、能停下、能断电、能停用租户的路走一遍，找得出先后次序的才算。另核：落账前从内存说的那一次撤净没有；读旧形状（单数 workspace）的地方还有没有；待办还不清时会不会没有尽头地转。写明哪些守住了、哪些没核。`, { label: '1.2-n-check', phase: '核对', schema: CHECK, agentType: 'Explore' })
return { roots, local, check }
