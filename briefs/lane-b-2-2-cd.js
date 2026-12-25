export const meta = {
  name: 'lane-b-2-2-settle-and-open',
  description: '乙道 2.2「挂几个」：断电重启不留没人用的、系统自己收场；同时只读核对核心；再开放给应用与 agent',
  phases: [{ title: '收场与核对' }, { title: '开放' }],
}
const RP = '$TREES'
const T = `${RP}/workspace-upgrade/tmp/workspace-upgrade`
const S = { type: 'array', items: { type: 'string' } }
const OUT = { type: 'object', required: ['commit', 'done', 'gates', 'decided', 'specIssues', 'notDone', 'next'], properties: {
  commit: { type: 'string', description: '交回时分支头的提交号' },
  done: { type: 'array', items: { type: 'object', required: ['item', 'commit', 'what'], properties: { item: { type: 'string' }, commit: { type: 'string' }, what: { type: 'string' } } } },
  gates: { type: 'array', items: { type: 'object', required: ['command', 'exit', 'line'], properties: { command: { type: 'string' }, exit: { type: ['number', 'string'] }, line: { type: 'string' } } } },
  decided: S, specIssues: S, notDone: S, next: S } }
const CHECK = { type: 'object', required: ['findings', 'covered', 'notChecked'], properties: {
  findings: { type: 'array', items: { type: 'object', required: ['where', 'promise', 'actual', 'evidence', 'severity'], properties: { where: { type: 'string' }, promise: { type: 'string' }, actual: { type: 'string' }, evidence: { type: 'string' }, severity: { type: 'string', enum: ['blocks-acceptance', 'should-fix', 'minor'] } } } }, covered: S, notChecked: S } }

const head = `先完整读 ${T}/brief-common.md 并照它做。工作树：${RP}/ws-attach，分支 panqiwei/workspace-attach（头 87409b1c7d，干净），卡 #2605，构建机 用检出 b。上几位的交回：${T}/handover-2-2-b.json（核心五样操作）、${T}/handover-2-1-e.json 第三份（底座）。规格以分支 panqiwei/workspace-spec-fixes 的头为准：第一位写者先把它并进来（只动正文与模型，冲突取规格分支的），之后以你树里的为准；你不改正文。构建机 上两类红（要起 Shell 的、报 create-session result uncertain 的）在本机单独重跑再下结论。`
phase('收场与核对')
const [settled, check] = await parallel([
  () => agent(`${head}
做 items.json 的 B7、B8、B9 余下的。先读树里 tmp/ws/attached-mapping.md 的「B3、B4、B6、B10 之后的落点」与 docs/architecture/verification/attached-workspaces/formal-mapping.md。
- B7：DRB 与会话两个存储之间的一步。待办和新的一份在同一次提交里写；会话换选按同一个操作号与预期的选择；答之前先过闸（断电不会把答过的收回去）；没换上时释放刚建的那一份，和了结待办同一次提交；第一次答「不知道」之后按原来的操作号认回，不能因为 DRB 后来又变了就答冲突。
- B8：没人用了系统自己收：照规格「系统什么时候释放它」那张表，读不出就不动。会话没了之后，它留下的「离开过的只读」记号也在这里清。
- B9：两个存储一起断开的夹具逐点枚举：每一次提交之后、每一个答复之后各断一次再恢复，核「不留没人用的一份」「答过的不丢」「绝不变宽」。做完后 stops.spec.ts 第一条的期望整张改成没有剩下。formal-mapping 列的四条检查逐条落到用例，各带一个改坏了会红的负对照。
- 照规格刚补的一句（packages/drb/SPEC.md「文件范围与只读」）：会带来写限制的种类没答出时同只读一样处置，由资源种类声明会不会带。`, { label: '2.2-c', phase: '收场与核对', schema: OUT, agentType: 'general-purpose' }),
  () => agent(`你只读核对，不改任何文件、不提交、不在这棵树里构建。工作树 ${RP}/ws-attach，只看提交 87409b1c7d（同时有人在这棵树上接着写，所以一律用 git show 87409b1c7d:<路径> 与 git diff e4dcfc87f9..87409b1c7d 读，不读工作区里的文件）。对象是「一个会话挂几个工作区」的核心：主工作区与合成的文件范围、少一样只少那一样、五样操作的表、只读、agent 放不宽写的范围。承诺在 packages/drb/SPEC.md（规格最新在分支 panqiwei/workspace-spec-fixes）、packages/session/docs/specs/protocol-and-ui.md「挂着的工作区」、packages/tool/SPEC.md；写者说的在 ${T}/handover-2-2-b.json，他的话不当证据。
要紧的先查：
1. agent 有没有一条路能写到只读的目录或范围外：套着的目录、同一个目录经两个工作区进来一个只读一个可写、软链接、大小写、只读的先离开再换个来路挂回、里面套一份 DRB、断线、换主。性质测试的模型和真实实现是不是同一个东西，还是只核了替身。
2. 五样操作的表：每一格真实实现与表一致；同一个请求键再来、带着旧的一版来、人和 agent 同时来、别的会话也在用。
3. 一轮的采用缺了几样之后，同一轮里前后两步看到的范围会不会不一样；下一轮再问会不会漏。
4. 改动对只挂一个工作区的老会话有没有变差：多读、多提交、慢了多少（读码数出来）。
5. 旧消费者有没有还照旧形状读工作目录块的。
每条写：在哪、承诺、实际、证据（读码写到行，能用一段独立脚本证的就证，脚本放 $TMPDIR 下你自己的目录）、轻重。没查的写没查。`, { label: '核对 2.2 核心', phase: '收场与核对', schema: CHECK, agentType: 'Explore' }),
])
if (!settled) return { settled: null, check }
log(`收场交回：头 ${settled.commit}；核对 ${check ? check.findings.length : '没有结果'} 条`)
phase('开放')
const opened = await agent(`${head}
你接着上一位往下做，他交回的头是 ${settled.commit}。他说下一位要知道的：${JSON.stringify(settled.next)}。没做的：${JSON.stringify(settled.notDone)}。
一、只读核对查出的，逐条先写会红的用例再修；判定不成立的写明理由：${JSON.stringify(check ? check.findings : [])}
二、做 items.json 的 B11、B12：
- B11：先加载技能 domain-access-plugin。七个操作共用一个答复形状；答复里要有应用画那一行枚要的全部：每个的名字、角色、是不是主的、能不能写、此刻用不用得了与原因、看到的是哪一版。别的会话也在用时先答「一起改还是给一份」，不替人选。挂着的变了，观察也要叫。
- B12：agent 的 DRB 工具能再挂、取走、换主、标只读，不写标题就是给本会话；SwitchWorkspace 改成走同一条「换成」，堵住现在绕过「放不宽写的范围」的那条路，用例证明堵上了；去掉它的 none。工具说明与 Skill drb 一起改，加载技能 multi-command-tool-design 照它量：说明更短、调用次数不增。`, { label: '2.2-d', phase: '开放', schema: OUT, agentType: 'general-purpose' })
return { settled, check, opened }
