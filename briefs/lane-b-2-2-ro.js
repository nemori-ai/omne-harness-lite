export const meta = {
  name: 'lane-b-2-2-readonly',
  description: '乙道 2.2「挂几个」：只读改在算写范围的一处减，撤掉各条路上的预判；没人用的一份睡下；再由另一位只读核对',
  phases: [{ title: '标记与步前那一处' }, { title: '人的放开与新会话' }, { title: '核对' }],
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
  findings: { type: 'array', items: { type: 'object', required: ['title', 'where', 'sequence', 'consequence', 'level'], properties: { title: { type: 'string' }, where: { type: 'string' }, sequence: { type: 'string', description: '写得出的先后次序；推出来的还是跑出来的' }, consequence: { type: 'string' }, level: { enum: ['丢内容或写进只读', '说的不是真的', '其他'] } } } },
  held: S, notChecked: S } }
const base = `工作树：${RP}/ws-attach，分支 panqiwei/workspace-attach，卡 #2605，构建机 用检出 b。`
const design = `设计已定、已经有人拿反例打过：${T}/design-shape/readonly.md（形状）、readonly-table.md（全化表，每一格都有答复）、readonly/（四份模型与负对照）。规格在分支 panqiwei/workspace-spec-fixes 的提交 07ce734942。施工清单是 ${T}/handover-shape.json 里第一份的 final.codePlan，十二步。设计按 207365fd11 数的行号，你从现在的头动手，自己核。设计与真实代码对不上时，守 readonly.md 开头「要守的三句」，写进交回，不悄悄换形状。`
phase('标记与步前那一处')
const first = await agent(`先完整读 ${T}/brief-common.md 并照它做。${base}
先把 panqiwei/workspace-spec-fixes 用普通 merge 并进来（冲突只会在正文，取规格分支的）。${args && args.next ? `上一位说下一位要知道的事：${JSON.stringify(args.next)}。` : ''}
${design}
你做第 1、2、3、4、8、10 步：定义里的标记与「仍算数的」一列；执行层的除外只剩一种；会话日志两栏；步前唯一算一次；撤掉逐条路上的预判、留记号、租户排队与 drb_kept；租户放的种类不能给目录、子目录经过链接挂不上。撤和建放在同一程里，交回时不许两套并存。
先把全化表落成类型与以模型为判据的性质测试（两个会话的操作任意排，每次提交后断一次，只测每一步算出的范围），看它在旧码上红，再改。`, { label: '2.2-ro1', phase: '标记与步前那一处', schema: OUT, agentType: 'general-purpose' })
if (!first) return { first: null }
log(`第一段交回：头 ${first.commit}`)
phase('人的放开与新会话')
const second = await agent(`先完整读 ${T}/brief-common.md 并照它做。${base}
${design}
上一位做完第 1、2、3、4、8、10 步，头 ${first.commit}，他说下一位要知道的事：${JSON.stringify(first.next)}；没做的：${JSON.stringify(first.notDone)}。
你做第 5、6、7、9、11、12 步：人的放开（先写会话日志过闸，再写 DRB；按身份，带上看到的几枚）；新会话从来源带上（派发、查验、分叉受理时存，接续交接认回）；日程存进定义，另把日程到期接到 checkedPlace（${T}/check-arch.json 的 findings 第 8 条，规格已补）；没人用的一份睡下、不列；能不能写只从步上算的那一份取（findings 第 3、45 条）；守护与发行树用例照 DRB-24、DRB-28、DRB-31 的新写法，一条不少。告知里核一下有没有写明哪几样仍只读（findings 第 39 条）。
最后的头上把门禁全套重跑一次，改过的成员快层整跑，够得着的慢层点名跑；构建机 跳过的本机补。`, { label: '2.2-ro2', phase: '人的放开与新会话', schema: OUT, agentType: 'general-purpose' })
if (!second) return { first, second: null }
phase('核对')
const check = await agent(`你只读，不改任何文件，不跑重活。${base} 看提交 ${args && args.base ? args.base : '207365fd11'}..${second.commit}。
${design}
只答一件：readonly.md 开头「要守的三句」在真实代码里守没守住。沿每一条能让会话换地方、换成员、建出新会话、改目录的路走一遍代码，找得出先后次序的才算。另核：有没有旧的预判没撤净；同一件事有没有还存在两处；说「放开了」「仍只读」的地方说的是不是真的。写明哪些守住了、哪些没核。`, { label: '2.2-ro-check', phase: '核对', schema: CHECK, agentType: 'Explore' })
return { first, second, check }
