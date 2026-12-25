# 05 工作区知识怎样、何时到达 agent

基线 integration/mainline@5a5b672ec2。只读取证，未构建、未跑测试或模型。缩写：`SA`=packages/session/session-adapters/src，`HS`=apps/harness-server/src。

## 1. 会话工作目录块

- 有状态块 `session.working-directory`：读者 model/coordinator/extension，`required:true`、`per-step`、`checkpointed`、`carriesPrevious:true`，写者只有 coordinator（SA/cordis/working-directory-block.ts:11-27）。
- 值是联合 `default|attached|drb|unusable`：目录、文件范围、workspace、instance、generation（SA/working-directory-schema.ts:19-60）。没有分支、版本、git 状态、内容约定字段。Adoption revision `'3'`，另留 `'2'` 给旧会话（同文件:55-68）。
- 写入点唯一：步前动作（SA/cordis/working-directory-step.ts:81 注释，:183、:237-270）。每步重新核验所选实例（:137-181）；与已提交值不同才提交（:255-257）；核验不可用则这一步失败（:254）。
- 调用点：`beforeStep`（新步开始，SA/cordis/model-telling.ts:167-181）、`ensureHistory`（请求前，step 记作 'request'，:129-166）、压缩后（:183 起）。提交后返回 `again`，在新修订上重写这一步（model-telling-steps.ts:133-167）。
- **没有专门的提醒文案**。模型看到的是通用渲染：`Runtime context: the current values…` + `<block key="session.working-directory" revision="…">` + 键排序的 JSON（packages/context/runtime-context-contract/src/reminder-text.ts:24-35）；变化时 `…these values changed…`，带 `<previous>`（:38-59）。
- 「运行时上下文只经会话日志里的提醒到达模型」：packages/session/SPEC.md:131，packages/context/SPEC.md:189。
- Tool 侧：固定请求原样钉住这一步告诉模型的目录与范围（apps/harness-server/SPEC.md:271）。

## 2. 目录指导（AGENTS.md，PR #1626 / 提交 ed37243697）

- 名称：issue 号 1625 在源码中无任何引用（只在提交说明里）。实现叫 `workspace-guidance` / `guidance-*.ts`。
- 有状态块 `session.workspace-guidance`，读者只有 model，`required:true`、`per-step`、`checkpointed`（SA/workspace-guidance.ts:69-83）；值 `inactive | unavailable{path,reason,diagnostic} | attached{root,sources[{path,digest,text}],absent}`（:29-50）。
- 规格：packages/context/SPEC.md「工作区目录指导」一节（约:110-121）。要点：发现依据只能是**已接纳工具结果确认的实际目录**，调用参数、列举出的子项、stdout 路径都不算；取祖先链到实例根；摘要与截断正文不算已加载；压缩后一次补齐；资格收窄时从模型视图撤下。
- 访问事实链：宿主观察（packages/tool/tool-host-local/src/directory-visits.ts:6-37，只认固定根内的规范绝对路径）→ 归约进快照 `workspaceVisit`/`workspaceBackgroundVisits`（packages/session/session-contract/src/workspace-visit.ts:7-52，按 workspace+instance+generation 过滤）。
- 读取：HS/rows/session-ad03/workspace-guidance.ts:15-81。集合由 `guidanceDirectories(root, visited)` 算（packages/context/request-context-contract/src/guidance-directories.ts:4-13）；并发 4（:46）；**直接用宿主文件原语**（createHostFiles/createHostFileLookup，要求 rootIdentity `dev:ino`，:30-42），不经执行环境提供者，只支持本机；文件名写死 `AGENTS.md`（:50、:110）；**任一来源失败整块 unavailable**，进而该步失败（model-reminders.ts:255-270）。
- 每步都重读来读去：值未变时返回 refreshed（working-directory-step.ts:258-271），但比较前已执行一次完整读取。(推断：没有看到缓存。)
- 投递不走通用 JSON 渲染：`model-reminders.ts` 按 `workspaceGuidanceDescriptor.key` 特判，只补缺的原文（:255-289、:316、:329）。长文本的「只补欠缺」机制是为这一个键写死的。
- 归属：实现在 session-adapters 与 session-ad03 行，不在 workspace 包组。

## 3. Run 开始时的来源采用

- 入口：`startRun` 命令 → `adoptForStartedRun`（HS/rows/adoption-sources/sources.ts:379；run-sources.ts:98-113），键 = run id；另一处在按名字取工作区定义时（sources.ts:464）。
- `adoptWorkspace`（run-sources.ts:62-78）：无选择则跳过；DRB 走成员展开；否则 `WorkspaceSources.adopt({workspace,instance,key,layouts})`。`layouts` 只来自资产类别的 `layout{namespace,limits}`（packages/workspace/workspace-asset-source/src/index.ts:31-35）。
- 读取：两根 `.omne.local`、`.omne`，只读 `<root>/<namespace>/<name>/` 目录包，两遍一致（或第三遍）才算（packages/workspace/workspace/src/source-reading.ts:10-13、:49-96）。**不读任何根下散文件**。
- 失败不拦 Run：只记 warn「the run starts without a workspace layer」（sources.ts:344）。
- **意外**：同一个键永远指向同一份读取，「后来带着另一个工作区来，答的也是第一次记下的那一份」（packages/workspace/SPEC.md「来源采用记录与交给求值」，约:117-120）。工作目录块按步换，资产层按 Run 定。
- **意外**：`.omne/workspace.json` 在规格（packages/workspace/SPEC.md:103）与产品正文（.meta_harness/design/product/workspaces/design.md:55）有约定，但在 packages/ 与 apps/ 的 .ts 中**没有任何读取它的代码**。其扩展路径、允许的配值、禁用、兼容来源（Codex/Claude Code）均未实现。（查法：grep `workspace.json`，仅命中两份正文。）

## 4. 设置与工作区层

- **今天没有任何设置从工作区层取值**。证据：设置来源作用域枚举只有 `organization|tenant|session|owner`（packages/assets/settings/src/sources.ts:8）；持有层只有 `official|tenant`（packages/assets/assets/src/held.ts:116；资产层枚举含 workspace，layers.ts:5，但工作区层不进登记表，packages/assets/SPEC.md:约150）；workspace.json 无读取者（上节）；workspace-asset-source 不含 settings。
- 规格与此不一致：packages/workspace/SPEC.md「同层求值」与 packages/assets/SPEC.md:约114（「设置照同一次序取这一层的值」）写了工作区层配值；实现里没找到。
- 唯一叫 workspace 的设置是**租户**独立设置 `workspaceOutsideFiles`（HS/rows/workspace/index.ts:83）。

## 5. 独立设置声明

- 贡献点 `createIndependentSettingsPoint` / 服务 `independentSettings`（packages/assets/settings/src/independent-point.ts:56；assets-cordis-contract/src/cordis.ts:681-768）。领域一行 `independentSettingsPlugin(name, definition)`。
- 限制：不得含 governance 项与 secret 项（independent-point.ts:25-37）；同键两份不同声明则该键被剔除（:39-54）；值是租户层（组织/部署可见规则另见治理），无工作区维度。

## 6. Runtime Context 块：声明、供给、渲染

声明字段（packages/context/runtime-context-contract/src/descriptor.ts:5-37）：`key, schema, consumers, required, disclosure, carriesPrevious, volatility('stable'|'per-step'|'per-read')`；supplied 另有 `recovery('persisted'|'reread'|'recompute')`，stateful 另有 `persistence('checkpointed'|'untracked')`、`writers`、`reduce`。

含义与约束：
- `per-read` 不存值、不进快照、不产生提醒；读者含 model 的 per-read 块登记即拒（runtime-context/src/producer.ts:86；context/SPEC.md:108、CX-47）。
- `stable` 与 `per-step` 对模型提醒的处理：diff 只排除 per-read 与非 model 读者（runtime-context-contract/src/diff.ts:13-18），未见两者在提醒上的差别。
- `recovery`：在 runtime-context/src 中**没找到按其取值分支的代码**（只进描述摘要，descriptor.ts:57-65）；恢复行为统一是给供给块打待刷新标记（context/SPEC.md:99）。
- `required:true` 且无值 → `missing`（runtime-context/src/reader.ts:173、:263）→ 提醒准备失败 → **这一步不跑**（model-reminders.ts:305、:324）。可有可无的知识必须 `required:false`。
- 租户级作用域（拓展点 `runtime-context.tenant-blocks`，runtime-context-cordis-contract/src/cordis.ts:119-160）只收 per-read、读者限 tool/extension/coordinator（tenant-blocks.ts:30-57）。**Plugin 存的事实到不了模型**（context/SPEC.md:87）。所以 Plugin 不能经现有拓展点发布模型可读块。

今天发布模型可读块的适配方（HS/assembly/session-context-initialization.ts:57-106；context-definitions.ts:104-163）：`session.modes`、`session.working-directory`、`session.workspace-guidance`、`goal.examining`、`session.recent-tool-calls`、`model.output-token-budget`、`execution.browser`。

供给型会话块的现成做法 `createSessionBlockPlugin`（SA/cordis/session-block-plugin.ts:31-95）：`value(access, work)` 返回值/null/undefined；每步前 `settle`（HS/rows/session-ad03/index.ts:76-81、:109-113；modes.ts:137-140）；值与 scopes 未变不重发（`distinct`，mode-publisher.ts:199-220；比较是 JSON.stringify，故值的次序须确定）；另有 supply 回调在首次注册与恢复时取值（mode-publisher.ts:139-165）。范例：HS/rows/browser/live-block.ts、rows/goal/examining-block.ts。

渲染与时机：
- 进程内首次告知给完整快照，之后只给变化；告知记录只在内存（model-reminders.ts:224、:302-330），重启后再追加一份全量快照。
- 提醒是单独的 Session 提交 `context-reminder`（model-reminder-commit.ts:27-62），在步开始之前。
- 块值大小：渲染路径里**没找到**上限。

## 7. 前缀缓存只追加

- context/SPEC.md:62（下一次请求以上一次为开头）、:190（块变化一律以提醒追加；**每次请求都会变的值不做成给模型读的块**）、:191-192（系统提示词与工具声明在一个 epoch 内不动，只在首次、压缩后、要改已有内容的采用、两层读不到时现算）；不变式 CX-28（:258）。
- 推论：内容约定的知识若进系统提示词或工具声明，中途切目录只能靠提醒追加，或开新 epoch。

## 8. 「工作区领域在 Run 开始与换目录时算出一个模型可读新块」的最短现有路径

做法（照 browser 块，全部现有机制；以下为推断，未试跑）：
1. 纯契约里声明 supplied 描述符（consumers:['model']，`required:false`，`volatility:'stable'`，`recovery:'persisted'`）、NeedBinding、Adoption（owner/name/revision/schema 摘要）。
2. HS 行里写 `value(access, work)` 与 `createSessionBlockPlugin`。
3. 登记三处：session-context-initialization.ts:57 `DECLARED`；context-definitions.ts:104 `ADOPTED` 与 :152 `SESSION_BLOCKS`；session-ad03/index.ts:76 `blocks`。
4. 行的 inject/依赖与块键类型扩充 `ContextBlocks`。

必须处理的缺口：
- `value` 拿到的 `Work` 只有 `residents|contextScopes`（session-block-plugin.ts:14），**看不到所选工作区**，须自己 `session.work.readWork` 或扩 `Work` 类型与 modes.settle 的传参（index.ts:109-113）。
- `settle` 在工作目录步前动作**之前**跑（working-directory.ts:43-46），读不到本步刚提交的工作目录块，只能按快照里的选择自己核验一次（或把计算挪进 StepDirectory，像 guidance 那样返回第二个 commit，那要改 session-adapters 的 `StepDirectoryResult` 联合与 stateful 块）。
- 没有单独的「Run 开始」供值点：供给块是**每步**现算。要「Run 开始时定、换目录时重算」，value 须自己按 (runId?, workspace, instance, 来源版本) 缓存；否则每步扫 `.omne/workspace.json` 与 marker。
- 换目录判据：选择变化按步生效；目录内 `cd`/访问子目录不改工作目录块，只进 `workspaceVisit`。「按子目录约定」若随访问变化，应走 guidance 那条访问事实链。
- 建会话之前已有的会话没有登记该块（注册随创建固定），发布会不被接受（mode-publisher.ts:218）；本次允许破坏性变更。
- DRB 多根：值需按成员分别给（working-directory-schema.ts 的 `drb.roots`）。
- 要给模型读长文本或自定义措辞：通用渲染只出 JSON；需像 guidance 一样在 model-reminders.ts 特判，或让值里带现成的话。

若内容约定由 Plugin 提供解读：现有拓展点给不了会话级模型可读块（第 6 节），需要工作区的宿主行代为供值（Plugin 只交数据/判定），或改 CX-47/租户作用域规则。

## 9. Plugin 里的 Skill 怎样到 agent

- 清单成员 `{"point":"skill.skills","key":<名>,"directory":<子目录>}`；目录型类别点成为一份在持项，只看得见该子目录（packages/plugin/SPEC.md:83、:174、:约358）。点声明：skill-cordis-contract/src/cordis.ts:229-233；键是技能名。
- 到达方式：非常驻 Skill 不进系统提示词，agent 经 `Skills search` 现算可见、下一次搜索即可见；常驻只来自 Agent 定义在采用点上的记录（packages/skills/SPEC.md:141-142）。人可用斜杠命令点名（skill-command-source）。
- 因此装上 Plugin 本身**不会主动告诉**运行中的 agent 有这个 Skill。(推断：要靠内容约定的块里写上 Skill 名，才有主动指向。)
- 工作区自带 Skill：`.omne/skills/`，走第 3 节的按 Run 采用。
- 官方 Skill 由装配放官方层（HS/rows/skills/official-skills.ts:51）。
- Skill 声明的必需工具缺席时在结果里写明（skills/SPEC.md:143）。

## 10. 守护这一区的形式模型与运行方式

### 10.1 直接相关
| 模型 | 位置 / 行数 / cfg | 守什么 | 怎样跑 |
|---|---|---|---|
| WorkingDirectory.tla | session-adapters/verification/working-directory/，191 行，16 cfg | ToldDirectory、ToldAtBoundary、PinnedDirectory、NoRefusal；8 条规则各有负控，5 个见证 | `./run-models.sh <仓库外输出目录>`（读 expect.txt；`TLA2TOOLS_JAR` 缺省 /opt/tlaplus/tla2tools.jar）。对照页 session-adapters/verification/formal-mapping.md:122-145 |
| WorkspaceGuidance / GuidanceAppend / GuidanceRecovery / GuidanceProjection | docs/architecture/verification/workspace-guidance/，48+32+46+180 行，各 1 cfg（check/append/recovery/projection） | 祖先闭包、最小增量、并发追加不重、撤权投影 | 在该目录逐份 TLC；负控靠手改 cfg 里的 `Fault`（README），**没有** expect.txt 与脚本 |
| EpochDeltas | docs/architecture/verification/epoch-deltas/（.tla+MC，cfg、expect.txt、run-tlc.sh） | 两层不动、只追加告知 | `./run-tlc.sh` |
| RcCommit / RcRead | context/runtime-context-contract/verification/models/ | 提交链、撤销与恢复围栏不披露 | 同目录 run-tlc.sh |
| FixedReplay 等 | context/request-context-contract/verification/models/{compaction,measurement-session,replay} | 请求重放与压缩 | cfg+expect.txt |

没找到任何针对 `.omne` 来源读取/采用记录（workspace 包组）或供给型会话块发布器（mode-publisher）的 TLA+ 或 tla-ts 模型（packages/workspace 下无 verification 模型）。

### 10.2 `pnpm run check:model`（tla-ts）
- scripts/check-tla-ts.mjs：扫 packages/、apps/ 下 `verification/*.tla.ts`（:9、:26）；`--base <ref>` 按改动成员收窄；单模型超时 60s（:87）；`bad-*` 或 `.bad.tla.ts` 期望违例（:82）。用 `node_modules/.bin/tla`，本树未装依赖。
- 准入要求：直接导入真实源码、数秒跑完、附负对照（docs/architecture/assurance.md:247）。范例：packages/dynamis/dynamis/verification/floor-breaker.tla.ts（87 行，`import … from '../src/floor.ts'`）。
- 它**不跑** TLC 模型。`pnpm run check:formal-tools` 只查环境（tools/spec-tools/SPEC.md:10）。本机 /opt/tlaplus 有 tla2tools.jar 与 tla2tools-2026.09.12.jar。「formal task 登记」在 tools/、scripts/、.meta_harness/tooling 中按词没搜到。

现有 29 个 .tla.ts（行数）：apps/desktop page-update-machine 43；apps/harness-server daemon-liveness 41；access/server-entry observation-records 52；agent/agent handover-close 21；dynamis bad-floor-unbounded-settle 25、catalog-report-ask 62、floor-breaker 87；execution/browser-host-local host-protocol 72；execution/browser bad-capacity 49、bad-identity-epoch 35、bad-process-phase 55、bad-refs 13、bad-storage-snapshot 35、capacity 129、hold 122、identity-epoch 78、outline 80、process-phase 94、refs 45、storage-snapshot 78；interface-access ledger-reconnect 41；live/live-ui call-voice 77；model-storage-sql quota-escrow 63；model/model live-body 32；plugin-protocol side-state 46；schedule job-stop 31；sqlite-provider bad-register-batch 29、leases-admits 37、register-batch 90。命令统一为 `pnpm run check:model [-- --base <ref> | <file>]`。

### 10.3 TLA+（.tla）
全仓 243 个文件。惯例：目录内 `X.tla` + `*.cfg`（`bad-*` 负控、`witness-*` 见证）+ `expect.txt`（"<cfg> pass|<性质>"，36 份）+ `run-tlc.sh`（仅 working-directory 叫 run-models.sh）+ 上层 `formal-mapping.md`。跨领域放 docs/architecture/verification/<题>/，领域内放成员 verification/。
分布（目录: .tla 数/总行/cfg 数）：
- docs/architecture/verification/：browser-handoff 1/164/5，browser-instance 1/165/10，call-handoff 1/372/23，canvas-place 1/196/9，compaction 2/250/23，compaction-handoff 1/277/7，cross-process-gate 1/172/11，drb-release 1/119/4，epoch-deltas 2/152/6，form-secret 1/132/5，live-switch 1/426/29，locality 1/154/7，loop-source-wait 2/134/4，media-custody 1/251/8，member-views 1/80/3，open-facts 2/248/25，quota-escrow 1/154/5，recovery 1/398/10，rest 1/92/8，slot-seats 1/118/5，slot-start 1/120/6，tenant-writes 1/268/18，unit-lease-handoff 1/215/6，unit-ownership 2/579/34，workflow-interrupt 1/181/10，workspace-guidance 4/306/4，write-set 1/219/12，writer-view 1/204/13
- session 组：session-adapters/{binding-order 157，closed-keep 108，execution-settlement 463，generation-handoff 243，journal-facts 412，journal-open-set 289，working-directory 191}；session-contract/verification/models/* 18 个题；session/{advance-liveness 381，advance-wait 55，control-after-end 97，control-propagation 297，reload-handover 193}
- 其余按成员：agent、assembly、assets-local、settings、calendar、computer、context 各成员、dispatch、drb、dynamis、execution、goal、governance-local、human-intervention、identity、mcp、model、notification、plugin-protocol（137 行 2 cfg）、schedule、session-storage-sql、skill、slash-command、sql-contract、tool、test-runner（均在 `packages|tools/**/verification/`）。
