export const meta = {
  name: 'lane-a-1-2-mend-tail',
  description: '甲道 1.2「改」：修最后一轮核对查出的——另存不盖草稿、关窗口前等写完、说的话要真、放手前等在途的写',
  phases: [{ title: '修编辑器这边' }, { title: '修服务端这边' }],
}
const RP = '$TREES'
const T = `${RP}/workspace-upgrade/tmp/workspace-upgrade`
const S = { type: 'array', items: { type: 'string' } }
const OUT = { type: 'object', required: ['commit', 'done', 'gates', 'decided', 'specIssues', 'notDone', 'next'], properties: {
  commit: { type: 'string', description: '交回时分支头的提交号' },
  done: { type: 'array', items: { type: 'object', required: ['item', 'commit', 'what'], properties: { item: { type: 'string' }, commit: { type: 'string' }, what: { type: 'string' } } } },
  gates: { type: 'array', items: { type: 'object', required: ['command', 'exit', 'line'], properties: { command: { type: 'string' }, exit: { type: ['number', 'string'] }, line: { type: 'string' } } } },
  decided: S, specIssues: S, notDone: S, next: S } }
const head = `先完整读 ${T}/brief-common.md 并照它做。你的工作树：${RP}/ws-land，分支 panqiwei/workspace-mend-2，卡 #2602，构建机 用检出 c。你不改正文；规格已照裁定改好，在这条分支上（提交 6fa9d28f63 与 cfd99ab68c，先读这两个提交的差异）。
核对原文在 ${T}/check-1-2-tail.json，findings 按次序编号 1 到 14。每一条先照它写的次序做成会红的用例，在起点的源码上确认真的红，再修；照它写的次序推不出来的，写明为什么不成立，不硬修。
另一位正在 ${RP}/ws-edit 上把主线与「看」合进来，之后会把你这条分支并过去：只改这些条要改的地方，不顺手搬动、改名、重排，生成物只在非改不可时重新生成。第 10 条（存上也算看过）与「收拾出来的另存」接到界面归他，你不做。`
phase('修编辑器这边')
const first = await agent(`${head}
做第 1、2、3、4、5、6、14 条，都在 packages/file-view 与 workspace-ui、桌面外壳里。要点：
- 第 3 条：草稿还在往设备上写时，标记不能说已经存在设备上；关窗口与退出时先等写完再关，等一会儿仍没写完或写不进才照存不下问。先列一张表：草稿的标记 × 写在途没有 × 登录的人换没换 × 关标签、关窗口、退出、重新载入，每格写做什么。
- 第 5、6 条改的是归约本身，file-view-contract 的源码级模型与性质测试跟着加上「两边都在才说都在」「说存上了的那几处还在」两条，各配一份改坏的负对照。
- 真浏览器慢层在检出 c 上能跑（办法见 ${T}/handover-1-2-gh.json 的 first.next）。`, { label: '1.2-l', phase: '修编辑器这边', schema: OUT, agentType: 'general-purpose' })
if (!first) return { first: null }
log(`编辑器这边交回：头 ${first.commit}`)
phase('修服务端这边')
const second = await agent(`${head}
你接着上一位往下做，他交回的头是 ${first.commit}，他说下一位要知道的事：${JSON.stringify(first.next)}。
做第 7、8、9、11、13 条，另加一件：
- 第 7 条：放手一个租户的单元之前，先停收新的写，再等在途的写收场，然后才归还登记表。等的过程不许没有尽头，也不许因此让单元永远让不出去；先画出「谁在等谁」再写。用两个进程的真用例，或能确定地排出先后的替身，把「写还在途时换手」做出来。
- 第 8 条：workspace/v1 第 3 版还没发行，答复里加上「这一段完整不完整」，树的上方照规格写那一句，人收掉就不再提。
- 第 9 条：连空位都没写进去的，由做那次写的进程自己接着补，带退避与停下时的归还；补上后说一声。
- 第 13 条：从哪一刻起按租户各记；客户端确知没写，自己换名字再写一次，不要人再按。
- 第 12 条很少见，不修，不用管。
- 另一件：经 Tools 转发的子调用，Tools 靠查询看到目标收场时，可能早于「碰过的文件」记进会话（见 ${T}/handover-1-2-gh.json 的 second.notDone 第 1 条）。照规格 packages/tool/SPEC.md「承接」那一条补齐，让两条路一样。
最后的头上把门禁全套重跑一次，两个人改过的成员快层整跑，够得着的慢层点名跑。`, { label: '1.2-m', phase: '修服务端这边', schema: OUT, agentType: 'general-purpose' })
return { first, second }
