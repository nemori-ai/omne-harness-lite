# @omne-harness/product-checks

## 总体架构

product-checks 是本仓库的产品规则检查器。规则写死本仓库的产品路径或契约，随产品代码变化，所以不发布到 npm。规则引擎、源码收集、提交署名与验收锁来自 repo-toolchain。

| 部分                   | 源码                                           | 入口命令                                                |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| 包规则                 | `src/rules`，登记在 `RULES`                    | `pnpm run lint:rules`（成员脚本 `scan`）                |
| 仓库路径规则           | `src/repository.ts`，登记在 `REPOSITORY_RULES` | 同上                                                    |
| 整洁检查               | `src/hygiene`                                  | 同上，给 `--hygiene` 时跑；基线由 `hygiene:baseline` 写 |
| 验收覆盖声明           | `src/acceptance/coverage.ts`                   | 同上                                                    |
| 提交署名的历史审计基线 | `src/attribution-baseline.ts`                  | 同上                                                    |
| 场景状态               | `src/acceptance/scenario-status.ts`            | `pnpm run acceptance:scenarios`                         |
| 替身清点               | `src/retire`                                   | 成员脚本 `retire`                                       |

每个命令的参数、环境变量与退出码见它的 `--help`。

## 领域边界

本成员拥有：

- 每条产品规则与仓库路径规则判什么算违反，以及它不覆盖什么。
- 三份数据文件的形状：`commit-attribution-baseline.json`、`hygiene-baseline.json`、`retire-doubles.json`。

本成员不拥有：

- 规则的含义。每条规则的 `source` 字段指回拥有它的契约、节点约束或架构正文，那里改了，规则跟着改。
- 规则引擎、源码收集与 `commit-attribution` 本身：归 repo-toolchain。
- 长期产品正文与场景：归产品区。产品发现与编号场景的解析归 repo-toolchain 的 `src/product`。
- 测试临时目录的约定与理由：归[质量论证「包级测试责任与边界」](../../docs/architecture/assurance.md#包级测试责任与边界)。领域时间与操作计时的区别：归[时间、顺序与版本](../../docs/architecture/cross-cutting-concepts.md#时间顺序与版本)。
- 类型层的检查（失败集合闭合等）：在各包的 `tests/*.spec-d.ts` 里。

消费者：

- 根 `pnpm run lint:rules` 与 `pnpm run check` 的常驻步骤。CLI 读 repo-toolchain 与 `@omne-harness/legal-identity` 的 `dist`，`pnpm run check` 在这一步之前已经构建它们。
- 构建出的模块：`dist/rules/index.js` 导出 `RULES`、`rulesForRoot(root)`、逐项规则与规则工厂；`dist/repository.js` 导出 `collectRepositorySources(root)` 与 `REPOSITORY_RULES`。`Rule`、`SourceFile`、`Violation`、`collectSources` 与 `runRules` 来自 repo-toolchain。

## 心智模型

- 规则检查文本、路径与 TypeScript 语法，不做跨文件的类型分析。一条规则查得出它点名的写法，查不出它「不覆盖」一栏里的写法。
- 被查的包不存在时规则无事可查、静默通过。这不是那个包合规的证据。
- 声明覆盖、实际执行与有效接受是三件事，各自要各自的证据。

## 应然设计

### 扫描与报告

- CLI 在给出的包根上跑包规则（成员脚本 `scan` 给的是 `packages` 与 `apps`），再在被检查的仓库上跑仓库路径规则、验收覆盖声明与提交署名；给 `--hygiene` 时另跑整洁检查。仓库路径规则扫描 `packages/`、`apps/`、`examples/`、`tools/`、`scripts/`、`benchmarks/` 下的执行模块（含 `.tsx`、`.jsx`）及配置别名的解析结果。另有两条不限于执行模块，扫描范围是全部被跟踪的文本文件。一条是 `no-conflict-markers`：里面不许有合并冲突标记行，即行首是七个 `<` 或七个 `>` 后接一个空格的行。一条是 `no-temp-files`：不许有以进程号起名的临时文件，即文件名是 `_tmp_<进程号>_<十六进制>` 的。
- 运行检查器的仓库取 `OMNE_RUNNER_ROOT`，缺省为本工具所在的检出。被检查的仓库取 `OMNE_SUBJECT_ROOT`，缺省同运行检查器的仓库。不在 Git 检出里时，整洁检查与提交署名写明未检查。
- 有违反时逐条写 `<路径>:<行> [<规则>] <说明>`，退出 1。没有违反时写一行汇总，退出 0。
- 仓库收集器先规范化仓库根。配置的 `extends` 写相对路径时按文件读，写包名时按 Node 的规则从该配置所在目录解析，读锁文件钉住的那份安装，解析不到就报错停止。
- 包存在而规则依赖的布局锚点缺席时报出，不静默失效：入口层包的 `src/events.ts` 与 `src/ops/`、账号能力包的 `src/plugin.ts`、注册组合包的 `TERMINAL_OUTCOMES`。按路径写死的位置集中在 `src/layout.ts`。

### 词法视图

`restricted-call-sites` 的扩展与其后各条跑在 repo-toolchain 的 `core/source-text` 词法视图上：注释与字符串、模板、正则字面量的内容不算代码，括号按代码配对。`no-bail-control` 与 `restricted-call-sites` 的前两项逐行扫原文。core 与身份规则用锁定版本的 TypeScript 语法树，不构造类型检查程序。

### 包规则

| 规则                             | 报出                                                                                                                                                                                                                                                                                                                                                            | 不覆盖                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-wall-clock`                  | 生产源码里的 `Date.now`、`performance.now` 与无参 `new Date`，含解码成员、`globalThis` 访问与同文件的 const 或解构别名。测试豁免。非领域取时按下一节标注                                                                                                                                                                                                        | 跨文件、可变赋值、函数传参或动态成员的数据流                                                                                                                         |
| `outbound-effects-registered`    | 服务端源码（`packages/*/*/src` 与 `apps/harness-server/src`，实验装配除外）里的文件用到能对外的运行时原语，而没有登记在 `OUTBOUND_SITES`：非类型导入 `node:child_process`、`http`、`https`、`http2`、`net`、`tls`、`dgram`、`undici`、`ws`，把全局 `fetch` 当值用，`new WebSocket(`。登记了而不再用的也报出。每条登记写明它的效果由哪道闸守着，或为什么不用过闸 | 别的写法（动态导入、经别名或经参数传进来的原语）；登记里写的那道闸是否真的在；自己同步的文件与另一个库                                                               |
| `no-bail-control`                | 调用 `ctx.bail(`；异步控制走 `serial`                                                                                                                                                                                                                                                                                                                           | 无                                                                                                                                                                   |
| `no-testing-import`              | 产品源码导入 testing 子入口：静态、侧效应、字面的动态导入与 require、重导出、类型导入与解码说明符都算                                                                                                                                                                                                                                                           | 非字面说明符、经函数传参的动态装载                                                                                                                                   |
| `restricted-call-sites`          | `accounts.produce(`、`'organization-purge'`、`createPersonal(`、`activate(`、`purge(`、`sweepStaleSelections(` 出现在注册组合包与定义它们的包之外；入口层包里出现即违反                                                                                                                                                                                         | `apps/` 不在扫描根内；经别名或计算成员的调用                                                                                                                         |
| `ops-import-whitelist`           | 入口层包 `src/ops/**` 导入白名单之外的模块，或动态导入的说明符不是字面量。`src/events.ts` 只许导入 `node:*`、`@deepseek-ai/cordis`、`zod`                                                                                                                                                                                                                       | 类型导入与运行时导入不分，都算                                                                                                                                       |
| `ops-event-whitelist`            | `src/ops/**` 里 Cordis 上下文的 `on`、`once` 第一个实参不是从 `src/events.ts` 导入的 `serving`、`stopped`、`defect`，或 `emit`、`parallel`、`serial` 不是 `listening`；字符串字面量与计算出的名字报出                                                                                                                                                           | Node 发射器；经解构、函数返回值或多次转手的上下文                                                                                                                    |
| `single-table-entry`             | 入口层包的查询构造里表名不是 `'governance_center'` 或本包里定义为该字面量的常量；出现 `sql` 模板或 `sql.raw(`。判不出的写法按违反处理                                                                                                                                                                                                                           | `createIndex(...).on(...)`                                                                                                                                           |
| `no-peer-address`                | 入口层包源码出现对端地址字段或转发头                                                                                                                                                                                                                                                                                                                            | 遍历 `rawHeaders` 后以非字面量比对                                                                                                                                   |
| `credentials-parse-only`         | 入口层包源码出现 `.derive(`、`.verify(`、`.checkPolicy(`                                                                                                                                                                                                                                                                                                        | 经别名或计算成员的调用                                                                                                                                               |
| `presentation-only-authn`        | 入口层包源码出现 `.verify(`、`parseLoginStateId`、对 `LoginStateId` 的断言；`accounts` 的方法调用不是 `participate` 或 `resolveActivatedIdentifier`                                                                                                                                                                                                             | 以改名导入的类型做断言；实参来源（类型层）                                                                                                                           |
| `no-network-listen-in-tenancy`   | `tenancy/*/src` 导入 `node:http`、`https`、`net`、`tls` 或调用 `.listen(`；入口层包之内只许 `src/transport/**` 与 `src/ops/**`                                                                                                                                                                                                                                  | `node:http2`、`node:dgram`；非字面量的动态导入                                                                                                                       |
| `no-presentation-in-diagnostics` | 账号能力包的日志、事件、错误与 `defect(` 的实参里出现展示值                                                                                                                                                                                                                                                                                                     | 经别的变量或辅助函数转手                                                                                                                                             |
| `no-random-source-inline`        | 账号能力包出现 `Math.random`；crypto 随机函数在 `src/presentation.ts` 之外；插件体 `random:` 的值不是 `cryptoRandomSource`                                                                                                                                                                                                                                      | 以位置参数接随机源；插件体构造分散到别的模块                                                                                                                         |
| `ai-r8-no-credential-in-write`   | 账号能力包里 `storage.write(` 实参的词法范围内出现凭据服务的调用                                                                                                                                                                                                                                                                                                | 经辅助函数的间接调用、改名的凭据服务变量                                                                                                                             |
| `sc-oe-1`                        | 消费者包里名为 `*Record`、`*Row`、`*Table` 的类型以 `OfferState` 为字段类型                                                                                                                                                                                                                                                                                     | 不按命名约定起名的持久记录类型                                                                                                                                       |
| `sc-oe-2`                        | 名为 `accept` 后接大写字母的接受路径里，对报价状态字面量做相等比较或 `case`，而不是经 `acceptable()`                                                                                                                                                                                                                                                            | 经辅助函数逐值比较；查表式分派                                                                                                                                       |
| `sc-cv-1`                        | `tenancy/*` 除凭据校验包外，对凭据材料值做成员访问、下标、正则或 `JSON.parse`                                                                                                                                                                                                                                                                                   | 经别的变量转手后再解析                                                                                                                                               |
| `terminal-outcome-closed`        | 注册组合包的 `TERMINAL_OUTCOMES` 不恰为四个字面量；`TerminalOutcome` 不由它派生；返回字面量不在常量里；对 `TerminalOutcome` 断言                                                                                                                                                                                                                                | 条件表达式或辅助函数给出的返回值                                                                                                                                     |
| `og-s42-dynamic-resolve`         | `organization-purge` 服务在注册组合包之外被解析                                                                                                                                                                                                                                                                                                                 | 服务名经变量拼出后再解析                                                                                                                                             |
| `no-dialect-bypass`              | `tenancy/*/src` 从 `@omne-harness/storage-sql` 导入方言、驱动或 `openStorage`，或 `new Kysely(`；测试豁免                                                                                                                                                                                                                                                       | 经别的包转手取得连接                                                                                                                                                 |
| `core-pure-imports`              | 登记的纯 core 节点导入其登记的公开依赖之外的模块；类型导入、重导出、动态导入与 require 都查，动态说明符不是字面量即报出                                                                                                                                                                                                                                         | 第三方内部的传递依赖、tsconfig 路径别名、经全局对象的 I/O                                                                                                            |
| `identity-decision-inputs`       | 显式登记或带 JSDoc `@identityDecision` 的准入函数，参数类型里没有登记的物理类型名或品牌                                                                                                                                                                                                                                                                         | 未登记也未标注的函数；跨文件的类型别名与继承                                                                                                                         |
| `identity-account-references`    | 账号身份包的账号记录直接声明第二个 `AccountId` 字段                                                                                                                                                                                                                                                                                                             | 跨文件、继承或联合形式的记录                                                                                                                                         |
| `identity-scope-columns`         | 持久记录的直接对象形状里，组织列与租户列成对可空                                                                                                                                                                                                                                                                                                                | 改名的归属字段；跨文件或复合形式的记录                                                                                                                               |
| `long-wait-comes-off`            | 产品源码里，挂在取消信号上的监听在同一个最外层函数或同一个类里没有 `removeEventListener`；`Promise.race` 的数组里有一项是所在函数之外的承诺（外层的名字，或 `this` 的成员）。函数自己造的 `AbortController` 的信号不算。只等一次的、与被等的同寿的，登记在 `WAITS_THAT_STAY`，写文件、函数与理由；登记了而不再有的也报出。测试、测试入口、测试台与实验装配豁免  | 经变量传入 `Promise.race` 的数组、`Promise.any` 与 `then` 链留在长寿承诺上的续延；`AbortSignal.any` 合成的信号；监听是不是每条路径都摘下；同一个类里另一个监听的摘除 |
| `one-loop`                       | `agent/agent/src/loop/` 下有文件；任何源码里出现现行的环、检查点与求值器的标识符（`AgentCheckpoint`、`AgentEvaluator`、`agentEvaluator`、`agentCheckpointSchema`、`createExecutionCoordinator`、`createResumedCoordinator`）；`POSITIONS` 出现在 agent 与 loop-extension 包组里，或从 `@omne-harness/agent-contract` 导入、重导出                               | 字符串与注释里的旧名；别的领域同名的 `POSITIONS`（例如用量看板的布局）；经别名或动态导入取得的旧符号                                                                 |

### 非领域取时的标注

领域时间由 Clock 提供。直接取时的非领域用途用一行块注释标在取时表达式前，例如 `/* wall-clock: operation-timing -- measure local lock wait */ Date.now()`。

- 类别有四种：`operation-timing`（本机操作的等待耗时或重试间隔）、`internal-name`（内部临时名称中的时间成分）、`clock-source`（Clock 提供者读取其声明的底层时间源）、`observation-time`（只用于显示的本机观察时刻）。
- 注释用固定前缀，含一个类别、`--` 与非空理由，与取时表达式同处一行，中间只有空格或制表符。它只放行紧接着的一个调用或无参构造。放在声明前、括号外或前一行，未知类别、空理由、多行注释与行注释都不生效。`new Date(value)` 是转换，不用标注。
- 规则只验证标注的形状与位置，不证明理由真实。目录名不授予豁免。

### 豁免与登记表

- `no-testing-import` 放过测试路径、包自己声明为 `./testing` 的那一个入口文件，以及 `rulesForRoot(root)` 按扫描根读出的合法具名成员直接 `acceptance/` 目录。成员清单要解析为对象且 `name` 是非空字符串，否则不取得豁免，无法解析的 `package.json` 报出。默认的 `RULES` 没有扫描根事实，只豁免测试路径。
- `core-pure-imports` 允许的精确 Schema 子入口以 `src/rules/core-pure-imports.ts` 的 `PUBLIC_SUBPATHS` 为准，只授予已有依赖的消费者。相邻路径、未知版本与私有源码都拒绝。`immutable` 根入口只在 `core/model-request-runtime/src/model-log-history.ts` 允许。
- 身份清单从 `@omne-harness/identity-values` 公开入口的 `IDENTITY_TYPE_NAMES` 取，没有第二份名单。`IDENTITY_CHECK_INPUTS` 暴露规则输入。消费者用 `createIdentityDecisionInputs({ ...IDENTITY_CHECK_INPUTS, decisionTargets })` 配置明确的模块与函数。默认函数注册表为空，标注本身不构成隔离保证。
- 范围化规则登记在 `src/rules/core-scoped.ts`：`body-projection-inputs`（五个正文包各自的声明函数）、`parameter-judge-cache-owner`（编译器与动态 cache 的分配点必须在调用方工厂内）、`single-tool-argument-parser`（`parseCollectedToolCall` 恰有一个 `readJsonStrict` 调用点，同包其他产品模块不调用它与 `JSON.parse`）。存在的包缺了登记的模块或函数即报出，包缺席是覆盖缺口。名字与次序两个工厂拒绝空消费者配置。
- `evaluation-publication-boundary` 只允许评估输入存储自身、受信的验收启动与测试，以及精确的 `packages/model/model-request-runtime-local/tests/session-selection-fixture.ts` 通过静态公开入口访问发布面。转导出、动态转发与私有发布入口仍拒绝。`packages/agent-loop/loop-extension-runner-local/tests/runner-chain-support.ts` 可以经公开发布入口建立不可变历史，runner 的产品源码只许导入 reader 类型。

### 测试临时目录的物理路径

`test-temp-physical-path` 登记在 `REPOSITORY_RULES`。

- 扫描 `packages/`、`apps/`、`tools/` 下的测试与夹具，文件类型是 `.ts`、`.mts`、`.cts`、`.js`、`.mjs`、`.cjs`。路径含 `/tests/` 的都扫，否则只扫 `*.spec.*` 与 `*.test.*`。
- 报出：`mkdtempSync` 或 `mkdtemp` 的第一个实参来自系统临时目录（`tmpdir()` 或 `process.env.TMPDIR`，可经调用、模板、运算与本文件的局部常量），而建出的目录没有取物理路径。先建目录、下一句再取物理路径的两段式也报出，回调与 `.then(realpath)` 的写法也报出。
- 放过：建目录的调用直接是 `realpathSync`、`realpath` 或 `realpathSync.native` 的第一个实参；实参里的 `tmpdir()` 已先取物理路径；基准目录不来自系统临时目录。
- 不覆盖：`scripts/` 与 `examples/` 下的测试、`.tsx` 与 `.jsx`、跨文件传入的临时目录、重新赋值、`require` 解构时改名。

### 一层选得中自己的用例文件

`tier-keeps-its-file` 登记在 `REPOSITORY_RULES`，守 [test-runner 的规格](../test-runner/SPEC.md#分层与过滤)里静态预解析的一条。

- 扫描全部执行模块里名字是 `*.spec.*` 或 `*.test.*` 的文件，按快慢两层分别看。
- 报出：一层里至少有一条用例带 `skipIf` 或 `runIf`（写在用例上或它外面的组上），而这一层其余的用例也都是静态跳过。点名文件、层与那条用例的行，并给出改法。没有平台例外：在条件成立的平台上它同样选不中。
- 放过：条件写进选项 `{ skip: 条件 }`；整份都写成无条件的 `skip` 或 `todo`；有一个组的用例由别处的函数造出，看不到条数。
- 与 vitest 有一处不同：vitest 把名字以 `test` 开头或 `Test` 结尾的任何调用都当成用例，文件会因此碰巧选中；这里只认带函数体的，所以这样的文件照样报出。
- 不覆盖：给 `describe.skipIf(…)` 起的别名。vitest 认不出别名，把里面的用例当成照常跑。

### 等待不另设短上限

`wait-no-short-limit` 登记在 `REPOSITORY_RULES`。

- 扫描测试路径下的文件：路径含 `/tests/`，或名字是 `*.spec.ts`、`*.test.ts`。
- 报出：`until(条件, '等的是什么', 毫秒)`，第二个实参是字符串或模板，第三个是小于 60000 的数字字面量。60000 是公用等待的缺省上限。
- 不覆盖：`expect.poll` 与 `vi.waitFor` 的 `timeout`、自己写的 `Date.now() + N` 循环、名字不叫 `until` 的等待。这些写法也用来断言「多久之内必须」与「一段时间里没有发生」，从语法上分不出是哪一种。经常量传入的毫秒也不覆盖。

### 资产的入口不写类别名

`asset-category-names` 登记在 `REPOSITORY_RULES`，守资产规格[不变式](../../packages/assets/SPEC.md#不变式)里的 AS-22。

`evaluation-not-product-source` 登记在 `REPOSITORY_RULES`，守评测的两个成员：顶层 `benchmarks/` 的模块只许导入 Node 内建、设施 `@omne-harness/perf-harness`、产品给客户端的 `@omne-harness/sdk`、`@omne-harness/public-contract` 与 `@omne-harness/session-protocol`、vitest 与本目录之内的文件；`tools/perf-harness/` 的模块只许导入 Node 内建、vitest 与本目录之内的文件。别的导入，不论写成包名还是相对路径，都报违例。它替 `lint:deps` 守「评测不导入产品源码」：依赖方向检查的扫描根看不到顶层的 `benchmarks/`。

- 扫描资产的协议契约、接入插件与界面模块三个成员的 `src/`，以及命令行的两条资产命令 `apps/cli/src/asset-command.ts`、`apps/cli/src/setting-command.ts`。测试路径不扫。
- 报出：引号或反引号里恰好是一个类别名的字符串。类别名的清单在规则源码里：本仓库贡献的类别，加上服务端的测试加的两个测试类别。
- 不覆盖：运行时拼出来的类别名；注释里的；清单之外的类别，加一个类别时把它的名字加进清单；命令行里资产命令以外的文件，那里的 `'tool'` 指调用的种类，不是资产类别。

### 归属只有一份规则

`one-handover` 登记在 `REPOSITORY_RULES`，守[共用包组的归属与锁](../../packages/common/SPEC.md#归属与锁)：一样东西归 agent 还是归人怎样变，只写在共用的状态机里。

- 扫描 `packages/execution/` 与 `packages/computer/` 各成员的 `src/`。协议契约、接入插件、界面模块三类成员只是说出归属，不扫；测试、测试支撑也不扫。
- 报出：展开一份归属再改它的 `holder`、`locked` 或 `operating` 的对象字面量；同一个文件里既造归 agent 的归属、又造归人的归属。
- 不覆盖：改了名字的变量、经函数拼出来的归属；另起一套字段名的归属。

### 官方 Plugin 只在一处列出

`official-plugin-named-once` 登记在 `REPOSITORY_RULES`，守[官方 Plugin](../../packages/plugin/docs/specs/official-plugins.md#一份官方-plugin-的定义)里「应用只在一处列出」的一条。

- 有哪几份，从源码里 `officialPlugin` 的定义读出。写着定义的成员叫 `<名字>-plugin`；叫别的名字也报出，因为那样认不出哪些包归它。
- 点名按词认：名字的几个词连着出现就算，末一个词可以带词尾（`goal` 与 `goals`）。整个名字短于四个字母的（`im`）只认整词与复数，免得把 `import`、`image` 也算进来。
- 列出处是服务端应用的 `official-plugins.ts` 与 `official-plugins/`、评测与实验的装配 `eval/` 与 `lab/`、桌面的 `page/assembly.tsx` 与 `shared/protocols.ts`。列出处、测试路径、与它同名的包组和写着它定义的成员不扫。
- 报出：导入这一份的包；应用与桌面的代码里出现它的名字（标识符，或不带空白的字符串；按整词认，`encoding` 不算点了 `coding`）；定义里写明的界面没有列在桌面的装配与协议名单里。
- 不覆盖：注释与整段的说明文字，那里它可以当普通词用；拼出来的名字；生成的 JSON；名字在源码里另有所指的那几份，现在只有 `work`（它也是一种身份的种类），代码里出现这个词分不出指谁，只核导入，其余由发行树上去掉它走一遍的用例守。

### 执行环境里认系统的地方

`one-platform-table` 登记在 `REPOSITORY_RULES`，守执行环境规格[宿主提供者](../../packages/execution/SPEC.md#宿主提供者)的后端一条。

- 扫描三个成员的 `src/`：`execution-environment-contract`、`execution-environment-host-local`、`execution-environment-program`。宿主提供者的平台目录（`linux-*/`、`macos-*/`、`windows-*/`）与测试路径不扫。
- 报出读系统名的写法：`process.platform`（含下标与解构）、`os.platform()`，以及从 `node:os` 导入 `platform` 或 `type`。`host-platform.ts` 是那张表，可以读。
- 报出形状里带系统名的字段：类型的成员、对象字面量的属性、简写与方法，名字以 `linux`、`mac`、`macos`、`darwin`、`win`、`win32`、`windows` 开头。放过两样：`host-platform.ts` 里表的行，`node:child_process` 自己起的选项名。
- 不覆盖：经别的模块转手的系统名、`node:os` 换了别的名字的命名空间导入、写成字符串值的系统名、共用的文件导入平台目录、变量与函数的名字。

### 模型凭据的逐符号守卫

`model-credential-boundary` 登记在 `REPOSITORY_RULES`，只许下列点使用这些能力：

| 符号                            | 允许点                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `createCredentialBindingReader` | 目录 owner；精确 bootstrap 文件中 `createAcceptanceApplication` 的 `start` 构造，交给凭据保管工厂                |
| 返回的 binding reader           | 目录 `cordis.ts` 的 `localCredentialLookupPlugin` 与凭据保管的 `model-replica.ts` 执行；bootstrap 不执行、不返回 |
| `createModelReplicaCustodian`   | 同一应用的 `start` 唯一构造点                                                                                    |
| `storeBoundReplica`             | 应用 `publishCredential` 的真实来源写入路径                                                                      |
| `readBoundReplicaIn`            | 应用 `start` 经 `ReplicaReader` 只借出读方法                                                                     |
| 组件 `close`                    | 应用 `closeResources` 与凭据保管的所有者；借用者不得取得                                                         |

守卫跟踪同文件的词法绑定、赋值别名、具名与命名空间导入、普通解构、字面计算成员与有界聚合别名。已识别的受限值不能经未知参数、构造器、返回或导出、回调结果、对象写入或文本呈现逃逸，非字面成员报错。产品测试路径豁免。它不证明真实来源、共同事务、运行期唯一实例或资源实际关闭。

### 行的内存状态登记

`row-state-registered` 登记在 `REPOSITORY_RULES`，守架构部署正文[多工作进程的协调](../../docs/architecture/deployment/single-machine.md#多工作进程的协调)。

- 扫描 `apps/harness-server/src/rows/*/*.ts`（`work-unit` 目录自身除外）与各行沿静态导入（同目录或 `packages/*/*-(local|host-local|access|sql|sqlite|provider|node|program|tiktoken)/src/`，深度不超过 3）到达的产品源码模块。
- 报出：类字段、模块顶层、`body`/`apply` 行体作用域或被嵌套闭包捕获的 `new Map(...)`、`new Set(...)` 可变集合，其标识符未登记在 `apps/harness-server/src/s0/aa-rows.json`（由 `docs/architecture/runtime/application-assembly.md`「内存状态登记」生成）对应行的状态列表里，或登记的种类不在许可的七种（`视图`、`活体`、`作业`、`信号`、`上限`、`进程自己的`、`固定的`）之内。
- 不覆盖：单次请求函数局部且未被嵌套闭包捕获的集合、`WeakMap`/`WeakSet`、数组或普通对象字面量、动态导入与深度超过 3 层的间接模块。

### 实验项的复核

`experiments-reviewed` 登记在 `REPOSITORY_RULES`，守[实验项](../../packages/assets/docs/specs/experimental-settings.md)的退场。发行版本取 `apps/harness-server/package.json` 的 `version`。

- 报出：`packages/`、`apps/` 的 `src` 里就地写着的 `experiment: { … }`，它的 `review` 不是就地写的 `x.y.z`，或发行版本已经到了、过了它；有实验项而读不出发行版本。
- 不覆盖：实验面整个由别处算出或引用进来的声明；缺省值是不是真的等于没有这一项时的行为。

### 起定时器要经时间源

`no-host-timer` 登记在 `REPOSITORY_RULES`，守时间正文[和各领域的关系](../../docs/architecture/runtime/time.md#和各领域的关系)里「只有系统时间源读宿主的时钟与定时器」的后一半；读时刻由 `no-wall-clock` 守。

- 扫描 `packages/*/*/src/` 与 `apps/harness-server/src/`：时间源由服务端的装配建，别的应用（桌面的主进程与页面、命令行、浏览器的宿主程序）没有。界面模块 `packages/*/*-ui` 与 `packages/frontend` 跑在页面里，同样没有，不扫。系统时间源自己、测试路径与 `src/testing` 入口也不扫。
- 报出：把宿主的 `setTimeout`、`setInterval` 当值用，就地调用与交给别处都算，含 `globalThis` 等全局对象的成员、从它解构出来的、从 `node:timers` 与 `node:timers/promises` 导入后改的名字；以及 `AbortSignal.timeout`。名字按作用域认：某个函数自己的同名形参只在那个函数里算它自己的。
- 已有的逐份记在 `src/rules/no-host-timer.baseline.ts`，写路径与处数，只减不增，只有跑在拿不到时间源的地方的（自己起的子进程或 Worker、客户端）可以加：多出一处报在那一处上，少了要收紧名单，一处不剩或文件不在了要删掉那一条。被查的树里没有系统时间源时，不核名单里有没有多余的条目。
- 不覆盖：`setImmediate` 与动画帧，它们不按时长等；`node:timers/promises` 的 `scheduler.wait`；字符串里的源码；经参数、别的模块、`require` 或动态导入转手的定时器；绕远路取到的（`globalThis.window`、字符串键、赋值式解构）；`switch` 分支里声明的、内层块里用 `var` 声明的同名变量；名单里的哪些拿不到时间源、哪些可以改走时间源，由评审判。

### 占用上限的登记

`held-limits-registered` 登记在 `REPOSITORY_RULES`，守横切概念[上限与占用](../../docs/architecture/cross-cutting-concepts.md#上限与占用)。登记文件 `apps/harness-server/src/local/held-limits.json` 归 harness-server，本成员只读它。

- 扫描发行缺省的三处：`apps/harness-server/src/local/operator-defaults.ts` 里对象字面量的数值属性（字面量、常量与算式都算），`apps/harness-server/src/rows/` 下 zod 的 `.default(...)`，`apps/harness-server/config/serve.distribution.json` 各行配置里的数。字段按所在的声明与属性路径命名，例如 `MODEL_HOST.host.concurrencyLimit`；`['行', {...}]` 这样的一对取行名。
- 名字像占用上限的字段要有一条登记：名字里有 admission、bindings、capacity、claims、concurrency、concurrent、connections、global、lease、leases、observers、pending、processes、queue、queued、records、requests、retained、slots、total、unacknowledged、workers 之一，或有 in flight、max open、per tenant、per login、per instance 这样连着的两个词。以 Ms、Seconds、Minutes 结尾的是时长，不算。
- 报出：这样的字段没有登记；登记缺 `holds`、`taken`、`returned`、`whenFull`、`guard` 中的一项；`taken`、`returned`、`guard` 里没有写成 `` `<路径>#<文件里的原文>` `` 的位置，或点名的文件不在扫描到的执行模块里、文件里没有那段原文；`guard` 点名的不是用例文件；字段由别的名字算出，而 `derivedFrom` 空着或没提到那些名字；登记的字段已不存在，而登记没写卡号；`card` 不是 `#<卡号>`，或写了卡号没写 `onClose`；同一个字段登记两次；登记文件或发行配置读不出。写了 `notHeld` 的登记只核理由不空。
- 不覆盖：名字不像占用上限的占用上限；成员代码里没有进发行配置的常数；点名的位置是不是每条路径都归还、点名的用例是不是真的占满又归还，由那条用例自己证明；带卡号的登记在字段删掉之后照样放过，规则不读卡的状态，卡关闭时按 `onClose` 处理那条登记。

### 存储提交的答复要分开

`commit-answer-told-apart` 登记在 `RULES`，守[存储规格](../../packages/storage/SPEC.md)「拒绝的定性」：没做、再做也一样、不知道做没做，三种不许并成一种。

- 扫描产品源码里 `….storage.commit(…)` 的答复，认到直接写在比较里的与存进局部名字的。
- 报出：只把 `kind` 与 `committed` 比，而同一个函数里没有把答复交给别的函数、没有对它 `switch`、也没有问它是不是 `rejected_before_accept`。已有的记在 `src/rules/commit-answer-told-apart.baseline.ts`，只减不增。
- 不覆盖：答复交给的那个函数分没分开；经别的名字或参数传来的答复；翻译对不对。这些由各成员遍历全部拒绝原因的用例守。

### 用例只有一处读模型请求的地方

`model-request-read-once` 登记在 `REPOSITORY_RULES`，守[实验装配](../../apps/harness-server/docs/specs/lab.md)里测试网关「读一次」的承诺：用例问网关给的对话，不自己拆报文，所以换缺省模型、换接口都不改用例的结论。

- 扫描 `apps/harness-server/tests/`、`apps/harness-server/acceptance/`、`apps/desktop/` 的 `e2e/`、`demo/`、`tests/` 与 `benchmarks/`。
- 报出：代码里出现 `rawBody` 或 `chatRequestOf` 而没有登记的文件；登记了而不再用它们的文件。名单与每份的理由在 `src/rules/model-request-read-once.baseline.ts`，只减不增。
- 不覆盖：注释与字符串里的名字；不经测试网关、自己起服务器收字节的用例；网关自己。登记的理由成不成立由评审判。

### 验收的覆盖声明

`lint:rules` 找出 `acceptanceLock` 配置的成员根下每个 `acceptance/**/*.acceptance.ts`（不进 `node_modules`、`dist`），以规则 `acceptance-covers` 报出：

- 开头注释块里没有、或不止一行 `// covers: …`；写在代码之后的另报要写在开头。
- 某一项不是 `PD-<slug> <场景编号>`、是空的或写了两次。多项用半角或全角逗号隔开。`slug` 以小写字母开头，后面是小写字母或数字，可用单个连字符分段。
- 声明所指的当前产品来源不存在，或它的 `acceptance.md` 缺对应编号、编号重复。
- 文件名不以 `PD-<slug>.` 开头，或这个 topic 不在它声明覆盖的 topic 里。
- 成员有验收文件，`package.json` 里却没有 `acceptance` 脚本。

产品区的位置取 `loop` 配置的 `sensors.topicChurn.productRoot`。只认 `.acceptance.ts` 结尾的文件。声明的场景存在，不等于验收断言了那条场景要的东西。

### 场景状态

`acceptance:scenarios` 从长期产品正文发现当前 PD 与编号场景，复用覆盖声明的格式。

- 每个当前 PD 都进入报告。缺场景正文或没有编号场景的 PD 单列未覆盖，不从能力表猜场景。
- 覆盖声明、执行、接受分别报告。没有运行证据输入时执行为 unknown，没有有权者完整接受证据时接受为 unknown。零任务、无关联卡或声明覆盖都不当作已交付的证据。
- 跨 topic 的声明按实际场景归属核对，找不到来源保持偏离。
- 正常观察退出 0。非法根、元数据、重复身份、目录不符、越界与工具错误退出 2。合法的空根单列未覆盖。命令只接长期产品输入，拒绝 `--config` 与 `--capture`。

### 提交署名的历史审计基线

`lint:rules` 调用 repo-toolchain 的 `commit-attribution` 之后，用 `commit-attribution-baseline.json` 过滤：只跳过清单里确切提交（完整 40 位 SHA）中把 agent 列为共同作者的行。作者、提交者是 agent，或有产出者行，照常报告。清单之外的提交照常检查。清单每条写完整 SHA 与原因，整份清单引用一条具名决定。格式不对时报错退出，不当作空清单。

### 替身清点

`retire` 是整波放行前的只读核对：按放行波次扫描退役表 `retire-doubles.json` 里的替身，报告三类问题，并列出每个成员 `./testing` 入口的清点表。它不在 `lint:rules` 里。

- 表的每项字段是 `id`、`category`（`A`、`B`、`C`、`none`）、`exports`、`exists`、`retireWave`、`dueBy`、`ownerKind`、`note`。`exists` 记这个替身在刷新所用的提交上是否已存在。表头记录来源文件名、来源 SHA256 与刷新导出名所用的提交。`dueBy` 写在表里，命令不重新推导。`dueBy` 为 null 的项永不到期。
- `overdue`：项已到期，导出名在某个 `./testing` 入口里仍有导出，或在非测试源码里仍有顶层声明。
- `retired-referenced`：项已到期，定义文件与重导出它的入口之外仍有文件引用这个名字。一个文件报一条。
- `misassembled`：B、C 类名字出现在 `apps/**/src` 或 `packages/**/src` 的产品源码里，不要求到期。测试文件与测试设施里的使用不报。A 类是装配替身，没有导出名，不查这一类。
- 表过期（`stale`）：未到期的项写的导出名找不到定义，退出 2。未映射（`unmapped`）：B、C 类项 `exists` 为真而 `exports` 为空，缺省只列出，`--strict` 时退出 1。表缺失、JSON 非法、字段缺失、`dueBy` 非法或检出不是 Git 仓库时退出 2，不输出「未发现问题」。
- 清点表列出每个入口导出的值（纯类型不列）与引用它的文件数，测试与产品源码分计。入口解析用 TypeScript 编译器 API，沿重导出走到声明处。
- 引用查找是名字级的 `git grep -n -w`，只看 `packages/`、`apps/` 下已跟踪的脚本文件：同名的无关符号会误报，经别名导入或动态拼出的名字会漏报，未跟踪的文件看不见。命令只运行 `git rev-parse` 与 `git grep` 并读文件，不写仓库。结果只对被扫描的提交成立。

### 整洁检查

`--hygiene` 跑整洁检查，报出的规则是 `hygiene-document-allowlist`、`hygiene-spec-shape`、`hygiene-spec-content`、`hygiene-comment-forms`、`hygiene-size-bands` 与核基线的 `hygiene-baseline-ratchet`。

- `hygiene-baseline.json` 记线（文件行数、函数行数、规格行数、注释）与存量例外：文档、注释、超线文件、超线函数。它只由 `hygiene:baseline` 写，命令从当前树重算并覆盖整份文件。
- 基线只能收窄。基线里多出不再需要的条目也报出，所以删掉一处例外之后要重新生成基线。
- 一个成员随包发布的技能包是运行时交给 agent 读的内容，不是约束后来者的文档。白名单放行包根的 `<成员>/skills/<名字>/SKILL.md` 与它 `references/` 下一层的 Markdown，不放行那个目录里别的 Markdown，不记进基线。
- 一个成员随包发布的 Agent 定义、工作流定义与提示词命令同样是运行时交给 agent 读的内容。白名单放行 `<成员>/agents/<名字>/AGENT.md`、`<成员>/workflows/<名字>/WORKFLOW.md` 与 `<成员>/prompts/<名字>/PROMPT.md`，不放行那些目录里别的 Markdown，不记进基线。
- 一个工具生成给别处用的仓库时，那个仓库的说明与里面给 agent 读的技能同样不约束后来者。白名单放行 `<工具>/resources/README.md` 与 `<工具>/resources/plugins/<名字>/skills/<名字>/SKILL.md`，不放行 `resources/` 里别的 Markdown，不记进基线。
- 一个成员 `examples/loops/` 下的环定义示例是资产正文的数据，不被源码导入，也不约束后来者。白名单放行 `<成员>/examples/loops/<名字>/LOOP.md` 与它下一层子目录里的 `LOOP.md`（一份示例带几个环时），不放行那里别的 Markdown，不记进基线。
- 一份 Skill 的 `examples/` 随 Skill 发给用户照着改，也是资产正文的数据，里面可以有说明文件、样板与别的 Skill。白名单放行 `packages/<组>/<成员>/skills/<名字>/examples/` 下的 Markdown，不记进基线。Skill 目录里别处的 Markdown 照旧只放行 `SKILL.md` 与 `references/` 下的一层。
- 规格的形状：`packages/<组>/SPEC.md`、`apps/<名>/SPEC.md` 与 `tools/<名>/SPEC.md` 各有一个一级标题，二级标题恰为总体架构、领域边界、心智模型、应然设计、原则与约束、不变式六个，次序不变，行数不过线。一份规格放不下时，按范畴把应然设计里的一块拆进同目录 `docs/specs/<名字>.md`（名字只用小写字母、数字与连字符）：拆出的一份有一个一级标题，二级标题不限，行数同样不过线，必须被它所属的那份 `SPEC.md` 链接；没有被链接的报 `hygiene-spec-shape`。规格正文里不许有的写法（日期、提交号、卡号、决定编号、状态词、以「偏离：」开头的行）与标题由 `hygiene-spec-content` 报，名单在 `src/hygiene/spec.ts`；拆出的一份照样核它，也在文档白名单里；`docs/` 下别的 Markdown 不放行。
- 顶层 `benchmarks/` 是一个成员，它的规格 `benchmarks/SPEC.md` 在白名单里；那个目录下别的 Markdown 不放行。
- `.meta_harness/design/architecture/` 与 `.meta_harness/design/basis/` 是给统筹用的留存设计，不约束实现。文档白名单放行这两个目录，不记进基线。别的目录不照这个例子加：要留一份不约束实现的设计，放进这两个目录之一。

## 原则与约束

- 加规则：在 `src/rules/` 写一个 `Rule`，按它要的路径与解析登记进 `RULES` 或 `REPOSITORY_RULES`。补故意违反就失败、合规就通过的两向夹具。来源条款写进 `source` 字段，本规格的规则表同时写「不覆盖」。
- 读真实产品源码做变异核对的用例，锚点是真实源码里的一段文字。产品源码改写后锚点失配时更新锚点，不删核对。变异不修改产品源码。
- 不另建同义规则：一条规则可以同时服务几个来源的同一禁令。
- 夹具通过只证明检查器能检出指定反例，不证明还没有出现的消费者满足契约。
- 改动这些规则与 `commit-attribution-baseline.json` 的 PR 经仓库工具链变更闸门确认。
- 依赖专门 CLI 的回归用例使用构建后的 `dist/`，先构建再跑测试。

## 不变式

- 有任何违反时 `lint:rules` 退出 1。
- 退役表、署名基线或整洁基线读不出时报错，不当作空表。
- 未知不报成功：「未发现问题」只在没有发现、没有过期、没有未映射时输出。
- 替身清点不写仓库。
- 历史审计基线只放过确切提交里的共同作者行。
