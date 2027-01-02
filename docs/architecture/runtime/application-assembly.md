# 应用装配：单机首条租户路径

本页拥有单机首条租户路径的应用装配责任：进程里装哪些成员、每个成员以插件树的哪一行进入、装配入口提供哪些运行时对象、替身与真件在哪里切换，以及只能由应用装配承担的桥接。首条租户路径是：外部调用者创建租户、登录、发出第一次请求，收到第一条 Agent 纯消息回复，再读到历史。

插件树的格式与层叠归 [IC-15](../cordis-integration-conventions.md#ic-15)、[IC-16](../cordis-integration-conventions.md#ic-16)；运行时对象经装配入口提供归 [IC-1](../cordis-integration-conventions.md#ic-1)；共同宿主与配置归 [Cordis 集成](runtime-contract-integration.md#配置与插件树)；采用协调与重装归[定义求值与装配交接](../../domains/assembly-and-handoff/README.md)。

## 进程与装配入口

首条租户路径是一个单机进程，由一个私有应用成员承载，它就是本页所说的应用装配。首条租户路径的应用成员是 `apps/harness-server`。

装配入口按下面的次序启动进程：

1. 读取发行层与运维者层，按行 id 层叠出最终插件树（[IC-16](../cordis-integration-conventions.md#ic-16)）。检查每行 inject 的受信名都在该行的可见集合内（见[受信子树](#受信子树)），不成立时启动失败。运维者层插入的[外部行](../../../packages/assembly/SPEC.md#外部行)在这次检查之前载入并判接纳；被拒的不进插件树，只写进诊断与就绪报告，启动照常。
2. 提供[运行时对象](#运行时对象)：根上下文的对象，以及受信子树各作用域内的对象。运行时对象不进插件树。宿主文件责任域在这一步创建一次，早于任何行装载。
3. 按插件树装载各行插件。受信子树的行装在只为它可见的受信名建立的上下文中，其余行装在根上。插件经 `inject` 取得必需服务，按调用现取的端口不进 `inject`。插件体构造时检查不能由 `inject` 表达的装配条件，不成立时抛出，该行 `FAILED`。
4. 等待全部行就绪。外部行不算在内：它失败或停在 `PENDING`，进程照样就绪，就绪报告另列它的状态。某一行停在 `PENDING` 时，装配入口报告缺哪一项必需服务，进程不开始接收消息；到了启动的期限，进程带着原因退出，原因写明卡在哪一行。某一行 `FAILED` 时立刻启动失败，不等期限，分别诊断（[Cordis 集成](runtime-contract-integration.md#配置与插件树)）。
5. 全部行就绪后，装配入口调用 `server-entry` 登记的开始句柄，服务端接入开始在新地址 `/api/<协议名>/v<主版本>/<操作名>` 上接收调用与观察。
6. 计划停止分三步，每一步有期限（[监督与期限](../../../packages/assembly/SPEC.md#监督与期限)）：先停准入（接入行）；再做排空步，声明了排空的行在它的调用方还活着时把在途的做完；然后其余的行按依赖图倒着停。报告确定之后才通知存储提供者。停业务之后对宿主文件责任域跑最后一次维护，剩余未结清的份数写进关闭报告。

### 进程这一层的装配归谁

进程这一层的装配规则归 [`packages/assembly`](../../../packages/assembly/SPEC.md#应然设计)：官方层与租户层、谁能换官方的行、行的换代与影响、一行坏了之后的监督与各阶段的期限、实现的装载与来源、版本目录、指针与状态目录的戳。进程起来的次序（读指针、拿锁、核戳、装行）也在那里。

本页只留发行里有哪些行：下面的插件树是发行层的清单，每一行支持到哪一档换法写在它自己的声明里。进程的入口、退出码与怎样接上监督者归[应用成员的规格](../../../apps/harness-server/SPEC.md)。

## 插件树

下表是首条租户路径的发行层。行 id 是对运维者的稳定承诺；改名、删一行或换一行的插件属于发行层修订，要写进应用成员的当前说明与发行说明。运维者层按行 id 替换配置、停用或插入行，也可以在部署的配置里点名一个版本目录来换一行的实现（规则见包组规格的[装载与来源](../../../packages/assembly/SPEC.md#装载与来源)），或点名一个版本目录插入一行[外部行](../../../packages/assembly/SPEC.md#外部行)。

| 行 id | 成员与插件 | 提供 | 必需（`inject`） | 按调用现取 | 配置（可序列化） |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `telemetry` | `@omne-harness/telemetry-node` 的 `./cordis` 插件（`node` 实现 `TelemetryNodePlugin`，或禁用实现 `DisabledTelemetryPlugin`），由装配入口按每次运行绑定的工厂行 | `telemetry`：工程遥测的端口（`bind` 一个作用域绑定得到发射器） | 无 | 无 | 只放数据：`implementation`（`node` 或 `disabled`）、`outlet`（`stdout`、`stderr` 或带绝对路径的 `file`）、六项预算 `budgets`（发行层不写数值，运维者层给）。运行时对象（运行时、Cordis 日志桥、记录写函数）不进树。没有阶段：关闭是四个阶段之后、报告确定之前的一个显式步骤。行页见 [发行应用规格](../../../apps/harness-server/SPEC.md#其他各行) |
| `storage` | 存储契约的 SQLite 提供者 | `storage`：按事务域登记的存储服务（只在[受信存储子树](#受信子树)内可见） | `storageHost`、`assemblyLifecycle` | 无 | 存储根目录；[SQLite 提供者配置](../../../packages/storage/SPEC.md#wal-与配置)要求的四项数值（`admissionQueueLimit`、`lockWaitMs`、`maxCommandsPerCommit`、`maxCommandBytes`）；组提交与关闭期限的数值，按 SQL 提供者的配置。读结果上限 `maxReadResultBytes` 取 20971520（20 MiB），`globalReadResultBytes` 随之取 134217728；提供者在构造期拒绝任何 `maxOutputBytes` 超过它的读 handler。JSON 嵌套上限 `maxJsonDepth` 由发行配置给 128：带首条输入的 `create` 约 69 层，提供者初值 64 会拒绝它；A2 的 Tool 意图材料按块保存，只有个位数层；核对用例是 harness-server 的 `tests/rows/storage/release-depth.spec.ts`。带首条输入的 `create` 与派发子会话的 `create` 的字节对 `maxCommandBytes` 与 `maxRequestBytes` 的占比，核对用例是 harness-server 的 `tests/rows/storage/release-bytes.spec.ts` |
| `identity` | 应用成员的一个小插件：装上 `@omne-harness/identity-sql` 的 `./cordis` 插件与 `@omne-harness/identity-access` 的 `./cordis` 提供者 `PrincipalStandingProvider` | `identityOperations`（注册激活、签发登录、识别登录）；`tenantStanding`（受信）；`identityGovernance`（ID-18 治理端口，受信）。三项出自同一个提供者实例、同一份 identity 记录，治理端口的撤销与切换对登录识别生效；`standingReservations`（原资格保留与结算）；`principalStanding`：一个主体此刻是不是一个租户的有效成员，只答三态，契约名 `principalStanding/1`，对外部行公开，规则归[身份的主体资格](../../../packages/identity/SPEC.md#主体的资格)；`outsideAccounts`（受信）：哪个外部账号是谁的本人，与前三项同一份记录，规则归[绑定的外部账号](../../../packages/identity/SPEC.md#绑定的外部账号) | `storage`、`identityClock` | `principalVerifier`（受信；主体资格每次调用现取，取不到答依据不可用） | 登录期限与空闲期限；访问刷新粒度 `accessRefreshGranularity`（必须短于空闲期限，发行层初值 1 小时）；邀请默认时长 `invitationDefaultDuration` 与最长时长 `invitationMaxDuration`（发行层初值 7 天与 30 天）。绑定码的期限 `bindingCodeLife`、连错几次 `bindingTries` 与歇多久 `bindingRest` 可以不写，缺省 5 分钟、5 次、10 分钟。迁移 `identity/002-governance` 与读 handler `identity.governance`（输出上限 1 MiB，不超过 `storage` 行的 `maxReadResultBytes`）随本行材料进入发行目录；已有的发行数据库在本行 `registerCombination` 时执行 002 |
| `authorization` | 应用成员的授权适配插件 | Session 身份桥使用的准入裁定；`agentAccessCheck`、`sessionAccessCheck`（含作用域释放恢复的三项系统请求：`scope-release-receive`、`scope-release-load` 与 `scope-release-query`）；`agentActionAdmission`；`systemActionAuthorization`（系统动作授权，受信，见[系统动作授权](#system-action-authorization)）；`sessionFileReading`（一个会话此刻许不许读文件，照它自己的文件工具读一次那样判，不放卡：要先问人的算不许）；`sessionActionStanding`（同样判，问任一工具的一个命令，另答落在哪道关口） | `tenantStanding`（受信）、`principalVerifier`（受信）、`identityGovernance`（受信，核对会话权限配值的原登录当前有效性）、`identityClock`（维护授予到期的判定时钟，每次判断到期时重新读取） | `toolCatalog`（归一与放行卡的标签按调用取所判的定义）；`toolReleaseDetails`（放行判断答要人决定时取一次放行详情；缺席时卡照发，写明工具没能给出详情）；`actionReviewer`（放行判断答要审时现取；发行带了审查者而此刻不在位，算没审成，绝不当放行） | `actionRules`；`maintenanceGrants`：运维者对随版本内置的维护授予表只能收回某项（`revoked: true`）或设到期（`expiresAt`），不能新增；表外授予项、改用途、主体或范围的配置让本行启动失败。收回与到期对本行的三个访问裁定和 `systemActionAuthorization` 同样生效。发行层写空对象 |
| `session-storage` | 应用成员的会话存储组合插件：在同一插件体内构造租户到事务域的目录与 `@omne-harness/session-storage-sql` 根入口的纯提供者，目录的存储构造能力只经闭包交给后者 | `sessionTransactions`；`sessionDelegatedTransactions`（会话委派事务，受信）；`tenantDomains`（只含部署枚举 `enumerate`）；`tenantDomainLookup`（已发布快照的只读查找，受信）；`sessionPrincipalBindings`（会话归属读口，受信）；`sessionScopeOwners`（作用域归属读口：铸作用域的提交写下的归属，受信）；`tenantDomainRegistration`（确保租户的事务域已登记，受信，适配 governance 行声明的端口）；`tenantRegistrations`（登记成功的通知：运行当中每有租户登记成功就告诉订阅者这个租户，只说这一件事，漏了不补，受信）；`sessionListChanges`（列表变了的通知：一个租户的会话目录里，看得见的一行写成了就告诉订阅者，不说变了什么，漏了不补）；`sessionHistoryLog`（搜历史读日志的口：两个读处理函数，不问资格，受信）；`sessionSearchCursors`（搜历史的游标：用会话的游标签名封装，绑定租户） | `storage`、`sessionAccessCheck`、`assemblyLifecycle` | `sessionPermissionBackend`（受信；权限配值委派提交按调用现取，缺席返回不可用，普通命令不消费）；`sessionCursorSigning`；`systemActionAuthorization`（受信；部署枚举每次调用都经它判断，缺席或答 `unavailable` 时枚举答 `unavailable`，不放行；本行不持有授予表）；`sessionNotifier`（本行在发布服务之前登记在存储上的提交叫醒接口每一批现取它，在时转交同一份载荷）；`sessionInputSources`、`sessionDerivedInputs`（每次提交现取，算这次受理的条款；缺席时要它的受理答 `unavailable`，已受理的照样认回） | 事务域推导规则；组合版本；登记表的文件位置（在存储根目录下）；介质（与 `storage` 行相同的 SQLite）；`pageBytes` 上限；`maxScanPerPage`；`maxRegistrationRetries`；快照重建方式。其余字段取 Session SQL 纯工厂配置的初值。见[租户到事务域的目录](#租户到事务域的目录) |
| `session-input-sources` | `@omne-harness/session-cordis-contract` 的 `./cordis` 插件 `sessionInputSourcesPlugin`：会话输入来源的登记面 `session.input-sources`。各贡献方的插件注入它，登记自己的来源声明，贡献方卸下就撤走。另向 `plugin.guest-forms` 放这个点的写法（Plugin 的来源名以它的名字开头、收成员，不合整份装失败），向 `plugin.ports` 放口 `sessions`：plugin 经它以这次调用者的主体、以受理者类按调用现取 `session`，把一条输入送进这个租户的会话；会话此刻由别的工作进程持有时，经单元口交那个进程的受理面受理（读一条输入的去向同此），读者的主体在这边用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签，两者按调用现取，不在时这一条答依据不可用 | `sessionInputSources`：登记面的服务；`lookup` 按名字查一份声明 | 无 | 无 | 无 |
| `action-reviewer` | `@omne-harness/authorization-cordis-contract` 的 `./cordis` 插件 `actionReviewerPlugin`：动作审查者的登记面 `identity.action-reviewer`（只有部署开得了）。带审查者的官方 Plugin 注入它，放上自己的一个，卸下就撤走 | `actionReviewer`：至多一个审查者；来了两个就当没有 | 无 | 无 | 无 |
| `session-before-intake` | `@omne-harness/session-cordis-contract` 的 `./cordis` 插件 `sessionBeforeIntakePlugin`：会话受理前处理的登记面 `session.before-intake`、解析器的登记面 `session.utterance-resolver`，与[点名来源](../../../packages/session/docs/specs/pointing-at-things.md#点名来源)的登记面 `session.mention-sources`（开，按发问的租户读）。各贡献方的插件注入它们，登记自己的处理件、解析器或点名来源，贡献方卸下就撤走 | `sessionBeforeIntake`：登记面的服务；`current` 按名字的码元序给出当下登记着的处理件。`sessionUtteranceResolver`：至多一个解析器，第二个登记时抛出。`sessionMentionSources`：点名来源的登记面，并按会话的工作主体与它此刻的几个根核一枚；这两样由 `session-ad03` 交来，没交来时答核不了 | 无 | 无 | 无 |
| `session-history-index` | 行体：`@omne-harness/session-search-sqlite` 的 `createSqliteHistoryIndex`。历史索引是工作线日志与会话日志的投影，有自己的目录与两个工作线程，不进存储提供者；丢了能从日志重建。几个工作进程共用这个目录：端口带着「这个租户的索引归不归本进程写」，答案取自租户作业 `history-index`（`locality` 出现时登记），别的进程只读 | `sessionHistoryIndex`：历史索引的端口（状态、候选、覆盖位置、追加、重建、换代、整理） | `storageSync` | 无 | `root`：索引文件的目录，绝对路径；运维者层给 `<状态目录>/history-index` |
| `session-history-meaning` | 行体：`@omne-harness/session-search-sqlite` 的 `createSqliteHistoryMeaning`，搜历史时按意思找的一路，由租户的实验设置 `session/history-search/by-meaning` 打开，缺省关。没有租户打开时不下载模型、不起线程、不写文件；打开后先把模型取到本机并逐个核对摘要，再由自己的一个工作线程分小段读历史索引，向量写在索引旁边它自己的文件里，不写索引。只有持有租户的进程写。关掉就删掉那个租户的向量。这一行可以整行拿掉，搜历史照旧按写下的字找 | `sessionHistoryMeaning`：答一个租户此刻按不按意思找，按的话给出找的端口 | `tenantIndependentSettings` | `sessionHistoryIndex`：没有时没有东西可读，这一路就什么也找不到 | `root`：同 `session-history-index`；`models`：模型文件的目录，运维者层给 `<状态目录>/history-meaning-models`；`model`、`pieces`、`pace` 与各项时限有发行缺省，`model.from` 可以换成更近的地址 |
| `session-search` | `@omne-harness/session-cordis` 的 `./cordis` 插件 `createSessionSearchPlugin`：搜历史的服务与追日志的任务。限制、排序、看多深与追日志的节奏都有发行缺省，配置按名字逐个换，没写的照缺省，名字不认识或越界时这一行不启动。提交叫醒只叫醒追日志的任务，它没有自己的周期，丢了的叫醒由下一次提交或下一次搜索补上；受理、开 Run 与提交这条路不读索引、不写它、不等它。多工作进程时一个租户的搜索都由持有这个租户单元的进程跑，同一个租户同时在跑的搜索数在那里数；别的进程把一页搜索交给它，主体照 `dispatch-tool` 的做法核过、重签（`session-search.held`）。去掉这一行，会话照常对话，只是不能搜 | `sessionSearch`：一页搜索；每一页问当前资格（列会话的资格，与每个命中所在会话读历史的资格） | `sessionAccessCheck`、`sessionHistoryIndex`、`sessionHistoryLog`、`sessionSearchCursors` | 无 | 无（一次搜索的上界与追日志的节奏取 `LOCAL_HISTORY_SEARCH`） |
| `dynamis` | [`dynamis-cordis`](../../../packages/dynamis/SPEC.md#接到-cordis-上dynamis-cordis) 的 `./cordis` 服务 `DynamisService`：这棵树的登记表。在这棵树上开拓展点的行经它声明点、放条目；它不认识任何领域 | `dynamis`：登记表服务（放一批条目是调用方作用域上的效应；读当前的登记表；变化有事件）；`deploymentContributions`：替调用方把条目放在整个部署这一层，契约名 `deploymentContributions/1`，对外部行公开，规则归 [Dynamis 的部署贡献](../../../packages/dynamis/SPEC.md#部署贡献) | 无 | 无 | 无 |
| `asset-categories` | `@omne-harness/assets-cordis-contract` 的 `./cordis` 插件 `assetCategoriesPlugin`：资产类别的拓展点。各领域的贡献插件注入它，把自己的类别（正文契约加名字与一句说明）放进去，贡献方卸下就撤走。类别名另是登记表上点 `assets.categories` 的键，键公开，跟类别的登记同生同灭 | `assetCategories`：拓展点的服务；只读面 `view` 查找与列出类别 | `dynamis` | 无 | 无 |
| `tenant-assets` | 应用成员的租户资产行：每个租户的本机资产只开一份（类别从 `assetCategories` 现取，包目录是 `<包根>/<事务域名的 UTF-8 十六进制>`），按调用里的租户现取；同一租户并发的第一次调用只开一份，开好时先登记资产的存储组合、跑一次包的恢复扫描；行卸载时关闭它开的每一份。闲置上传的清扫按空闲时限的一半定时跑（至少 1 秒），是租户作业 `upload-sweep`（`tenantJobs` 出现时登记）：只扫本进程持有租户单元、并且资产已经在本进程开着的那些租户，不为清扫去开。每个工作进程起来时在包根下每个域里删掉编号超过配置的工作进程数的暂存区（`.staging-<n>`，第一个槽用不带编号的名字），那些槽不再启动，没人往里发布。资产的发布服务按调用现取这个租户的那一份，授权端口用身份的核验器与资格读口适配租户这一层列出时并上点上这个租户范围里一份 plugin 带着的定义（项带 `within`，账本里没有），按账本的次序，游标仍是名字。 | `tenantAssets`（本应用的服务键，见[租户的本机资产](#tenant-assets)）；`assetPublishing`（资产的发布服务，服务键在 `assets-cordis-contract`） | `storage`、`tenantDomainLookup`、`principalVerifier`、`tenantStanding`（受信）；`assetCategories` | 无 | 包根 `packageRoot` |
| `governance`                   | 应用租户治理装配，复用 Governance 本地提供者；把按发行收窄的工具类别贡献给 `assetCategories`；租户这一层的本机资产从 `tenantAssets` 取，不自己开；提供独立设置的贡献口，每个租户按贡献口的当前清单逐组开通独立目标                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `sessionPermissionBackend`、`standingDestinationResolver`（均受信）、`currentToolPermission`、`independentSettings`（独立设置的贡献口，服务键在 `assets-cordis-contract`）、`tenantSettings`（本应用的服务键，见[租户层设置读写面](#tenant-settings)）、`tenantIndependentSettings`（本应用的服务键，见[领域读自己的独立设置](#tenant-independent-settings)）、`tenantAssetSettings`（本应用的服务键，见[行读一份资产的设置](#tenant-asset-settings)）、`tenantActingSettings`（本应用的服务键，见[为租户行事的主体用的设置面](#tenant-acting-settings)）、`officialTools`（官方 Plugin 放自己的工具的地方：放着时这件工具才在发行的工具里，撤下就不在）、`loopExtensionSources`（拓展件的租户来源：这个租户的持有、胜出版本的正文与本机目录、「运行」设置的值、资产的域修订，以及资产与设置提交之后的变化信号；租户的治理没有打开或本机资产不在时答缺席）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `storage`、`tenantDomainLookup`、`tenantDomains` 与 `tenantDomainScannerPrincipal`（启动时列出已经登记的租户，排进后台队列逐个打开）、`principalVerifier`、`identityGovernance`、`tenantStanding`、`standingReservations`、`governanceDirectoryPrincipals`、`governanceInstallationPrincipals`、`toolContributionAuthority`、`assetCategories`、`tenantAssets`、`assetChanges`（一个租户的持有变了，就对这个租户的类别关口声明对一次账）                                                                                                                                                                                                                                                              | `tenantDomainRegistration`（受信；只在租户层设置读写面准入调用者之后按调用现取，缺席时只开启已登记租户）；`tenantRegistrations`（受信；启动时先订阅再列租户，之后登记成功的租户排进同一条后台队列，停下时退订；缺席时只开启动时列出的）；`composition`，行体承载                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `deploymentId`、`logicalServiceId`、`recoveryPagesPerPass`、`closeTimeoutMs`。只开启已登记租户，配置身份不由会话推导。`categoryGates`：类别的关口模板，每个类别至多一份；点了名的类别，租户持有它的一份能力就多一项按模板声明的权限                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `calendar` | 应用成员的日历组合：`@omne-harness/calendar` 的查询、计算服务与供应应用，`@omne-harness/calendar-local` 的系统范围存储、发行种子、随发行的来源材料与本地供应提供者，`@omne-harness/calendar-adapters` 的两个租户级块 | `calendarQuery`、`calendarCalculator`、`calendarSupply` | `storage`、`tenantStanding`、`tenantIndependentSettings` | `supplyRetryMs`（初值 3600000：供应的一遍没做完或还欠着时，隔这么久再做）、`supplyDrainTimeoutMs`（初值 10000）、`sourceTestOrigins`（只许本机回环，测试用）；`composition`，行体承载。行体把日历的独立设置声明装成子插件，经 `independentSettings` 贡献，贡献口不在时只是这一组不在。行体登记 `system.calendar` 组合（日历存储、供应存储与本应用的日历授权参加者），以系统归属导入发行种子一次（幂等，失败只记告警；种子材料随供应存储的答复返回，`storage` 行的单个参加者答复上限 `maxResponseBytes` 要不小于 1048576，本机缺省即此值），再把供应应用交给本地供应提供者：它建运行器，按来源的到期时刻跟进，没有活就歇下（每一遍先问系统单元归不归本进程，不归这一遍不做，过重试间隔再问；几个进程共用系统范围的存储时只有一个在跟），只向日历政策声明的 HTTPS 域名发请求，停机先拒新的再排空。供应授权只放行本应用的系统归属。查询资格是调用方所属租户的成员资格；健康经健康投影端口以系统归属读。行体在租户级登记面 `runtimeContextTenantBlocks` 出现时登记租户级块 `calendar.environment`（值读这个租户的日历独立设置）与 `calendar.supply-risk`（值由供应健康算出），登记面不在时日历照常、生效环境答不可用；生效环境经租户级作用域读，主体由 `tenantScopePrincipals` 按租户签发 | 无 |
| `schedule` | 应用成员的日程组合：每个租户一个 `@omne-harness/schedule-local` 应用，事务域是这个租户的域（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记）；本应用的资格组合（权威端口，核 owner 与作者的当前资格）与守卫参加者 `harness-server.schedule.guards`；向 `work-unit.tenant-jobs` 登记作业 `schedule`：本进程持有某租户单元时才走该租户的调度，持有的那一刻打开它的应用并走一轮；系统范围的那一份只在持有系统单元的进程里走 | `scheduleCommands`、`scheduleQueries`、`scheduleJobs`：按调用上下文的租户转给这个租户的应用，别的租户的存储不被问到；执行历史与 Job 由这个应用的存储读；`schedulePrograms`、`scheduleExecutors`、`scheduleCarriers`、`scheduleAims`：程序工作能点名的程序、按工作路径的执行方、成果与通知的承接者、给工作设目的的一方，别的行登记、只撤自己那一份；发行不预置程序，本行自己登记程序路径的执行方，它在本进程里为全部租户运行登记的程序；接受之前按目的选的承接者逐项查登记，缺一项安排受阻 | `storage`、`tenantDomainLookup`、`tenantStanding`（受信）、`calendarQuery`、`tenantIndependentSettings`、`tenantJobs` | `tenantDomainRegistration`（受信；第一次要某个租户的日程时现取）；`composition`，行体承载。agent 让安排生效许不许，在 agent 发起时由放行判断判过，日程不另记同意；安排记创建者，agent 时带会话与工具调用，经 Runtime Context 取得。守卫参加者核需求与命令重算一致、按 owner 与作者计非终态日程的占额（容量 100），不重读；调度的提交也经它，它盖上决定时刻，安排耗尽时同提交释放占额。每个租户的应用在本进程持有该租户单元的那一刻打开，各带一个调度者，读装配的时间源；接受之前经 `tenantStanding` 核所有者此刻的资格 | `dispatch`：`intervalMs`（有活欠着时每一轮的间隔，初值 15000）、`gapMs`（连续看护的最长间隔，初值 120000；只在看护、没有活欠着时每一轮隔它的一半）、`roundLimit`（每轮处置的上限，初值 20） |
| `notification` | 应用成员的通知组合：`@omne-harness/notification-local` 的 `./cordis` 插件 `createNotificationLocalPlugin`，一个提供者服务全部租户；每个租户的通知存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记通知的存储组合，摘要从存储目录现算。本应用在这一行接上通知留的端口：资格是一张表（owner 只管人的收件箱、只以 `owner.posts` 发送；agent 只管自己的、只以 `agent.posts` 发送）；agent 的订阅许不许，在 agent 发起时由放行判断判过，通知不另记同意；订阅记创建者，agent 时带会话与工具调用，经 Runtime Context 取得；持续事项的读者经租户级作用域读绑到通知的需要上的各个块（持有者不在、没有块绑上来、有一个块读不到，都不答成「没有事项」）。行体登记本应用的来源 `owner.posts`，并向登记面 `runtime-context.tenant-blocks` 贡献通知自己的两个块 `notification.delivery-blocked`、`notification.pull-troubles`（拉取型来源的「信源断了」）与它们到这个需要的绑定。来源点上带拉取的来源由通知按间隔拉，拉取以通知的系统主体 `notificationPrincipal` 开口 | `notificationSending`、`notificationInbox`、`notificationSubscriptions`、`notificationDestinations`、`notificationCatalog`、`notificationSources`、`notificationChannels`、`notificationChanges`、`notificationDemand`、`notificationStanding` | `storage`、`tenantDomainLookup`、`tenantDomains`、`tenantDomainScannerPrincipal`（受信；启动时与定期的到期扫描以部署扫描主体枚举租户）、`notificationPrincipal`（受信；交给每一次拉取） | `tenantDomainRegistration`（受信；第一次要某个租户的通知时现取）；`composition`，行体承载，停止时先停准入、等在途的各有结局，再撤登记，不删事实 | 策略 `policy`：一整份，由运维层给，发行层不写数值；缺失或无效时这一行不启动 |
| `calendar-notification` | 行体：向通知的来源登记面登记 `@omne-harness/calendar-adapters` 的来源 `calendar.supply`（三种持续事项：覆盖到警告线、覆盖到严重线、供应失败），并向租户级登记面贡献一条不经翻译的需要绑定：通知的「一组持续事项」← 块 `calendar.supply-risk`，块本身就是通知的事项形状，不经翻译。两个登记面出现时登记、撤下时随之收回，不是必需：通知的两行不在时这一行照常启动、什么也不登记。去掉这一行，日历照常，通知没有日历的事项 | 无 | 无 | 无（`notificationSources`、`runtimeContextTenantBlocks` 出现时登记） | 无 |
| `schedule-notification` | 行体：向通知的来源登记面登记日程的三个来源 `schedule.jobs`（作业的开始、成功、失败、取消、受阻，与成果政策要求打扰时点名给受众的「成果到了」两类）、`schedule.reminders`（到点提醒，点名所有者）、`schedule.handoffs`（定时交接的报告，点名原 master 会话的 agent），并在 `schedule.carriers` 上放两个承接者。通知的承接者：一条事件交给它时，它以这个来源自己的系统身份、以这份 Job 的所有者为租户发送一次，发送标识是 Job 加事件名，再交一遍是认回；回执未知先按同一标识查回。回传的承接者 `return`：一份带回传的作业了结后，它以 `schedule.handoffs` 发一条报告，点名回传目标那条工作线的 agent，内容是作业与它的会话的引用，发送标识是 Job 加 `return`；认回与查回同上。三个登记面都出现时登记、撤下时随之收回，不是必需：通知或日程不在时这一行照常启动、什么也不登记。去掉这一行，日程照常执行，作业的事件不交给任何人，提醒与带回传的工作缺承接者而受阻。通知在时另把持续事项「归档等确认」发布成租户级的一个块，绑到通知的「一组持续事项」这个需要上：agent 建的安排的归档等所有者确认时各出一件，规则归日程规格；日程读不出时答不知道 | 无 | 无 | 无（`notificationSources`、`notificationSending`、`scheduleCarriers` 都出现时登记） | 无 |
| `dispatch-notification` | 行体：向通知的来源登记面登记派发的来源 `dispatch.reports`（交付了、失败了，与动态工作流内部步骤的同两样），并把事件的端口挂给派发的提供者；通知或这一行不在时派发照常工作，欠账留着。 | 无 | 无 | 无（`notificationSources`、`notificationSending`、`scheduleCarriers` 都出现时登记） | 无 |
| `canvas-notification` | 行体：向通知的来源登记面登记画布的来源 `canvas.piles`（一叠变了），把事件的端口挂给画布的提供者。一个租户待交的事件由持有它的租户单元的那个进程交（租户作业 `canvas-piles`）：持有的那一刻交一次，本进程的画布每次提交之后交一次，别的进程提交了这个租户的域之后（凭存储的提交通告）再交一次；别的进程的端口答「现在交不了」，事件留着。通知或这一行不在时画布照常工作，待交的留着。 | 无 | 无 | 无（`notificationSources`、`notificationSending`、`canvasPileEvents`、`locality` 都出现时登记） | 无 |
| `mcp-notification` | 行体：MCP 的 `EventConsumer`。把每个租户里声明了事件的接入点按租户登记成通知的来源（来源名由持有派生，事件类型取自对端，另带「信源断了」「漏了一段」两类持续事项），一类事件有了第一条不是「不收」的订阅才以自己的系统主体向对端订，最后一条撤掉就退；MCP 交来的事件以对端给的事件标识交给通知；两类持续事项发布成租户级的块 `mcp.event-troubles`，并经 `mcpEventTroubles` 给 MCP 行里 DRB 成员的读法：一个接入点的事件此刻到不到、从什么时候起断着。启动时对每个租户核一遍；通知或 MCP 不在时不动，事件留在 MCP 那里。几个进程共用一份存储时，订与退、收与交只在持有这个租户的租户单元的那个进程里做（租户作业 `mcp-events`；它对 MCP 答 `receives`）：别的进程只登记来源，不列、不订、不退，两类持续事项答不知道。本进程持有一个租户的那一刻、以及这个租户的域在任何进程里提交之后，把它的接入点重读一遍：来源变了按「接入点变了」核，没变按「无事」核（不因此去和对端的裁决争）。 | `mcpEventConsumer`、`mcpEventTroubles` | `mcpNotificationPrincipal`、`tenantDomainScannerPrincipal` | 无（`notificationSources`、`notificationDemand`、`notificationChanges`、`runtimeContextTenantBlocks`、`mcpEndpointStatus`、`locality` 都出现时接上；别的服务每次现取） | 无 |
| `media-storage-sql` | 应用成员的行：把 `@omne-harness/media-storage-sql` 的 `createSqlMediaIndex` 绑成媒体的元数据服务。每个租户的媒体元数据存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记媒体的存储组合，摘要从存储目录现算 | `mediaIndex` | `storage`、`tenantDomainLookup` | `tenantDomainRegistration` | 无 |
| `media-image` | 应用成员的行：把 `@omne-harness/media-image` 的 `createImageCodec` 绑成媒体的图像服务，底下是执行环境的有界图像成员 | `mediaImage` | 无 | 无 | `maxWidth`、`maxHeight`、`maxDecodedBytes`、`concurrency`，都有缺省值 |
| `media` | `@omne-harness/media` 的 `./cordis`：保管服务 `createMediaPlugin`；`@omne-harness/media-cordis-contract` 的 `mediaStoresPlugin`（点 `media.stores`，关）与 `mediaEnginesPlugin`（点 `media.engines`，开，按转换的租户读）。「备好表示」每次现取转换件定义的端口 `mediaConverterDefinitions` 与引擎：端口不在答依据不可用，引擎不在答引擎不可用；时限的计时用装配的时间源。存放按名字每次调用现取：`writeTo` 指的存放不在时，开始上传与存入答依据不可用；多工作进程时一个租户的转换都由持有这个租户单元的进程做，别的进程把「备好表示」与「读表示的现状」交给它（`media.held`），发问者的主体用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签 | `mediaStores`、`mediaEngines`、`media` | `dynamis`、`mediaIndex`、`mediaImage` | 登记表里的存放 | `writeTo`、`maxBytes`（按模态）、`partBytes`、`uploadTtlMs`、`stagingTtlMs`、`variantCacheBytes`、`conversion`（转换的时限、排队上限、文字兜底的行内界线），都有缺省值 |
| `media-storage-local` | 应用成员的行：向 `mediaStores` 登记 `@omne-harness/media-storage-local` 的本机文件存放，名字 `local`；行卸载时登记撤回 | 无公开服务 | `mediaStores`、`storageSync` | 无 | `root`：绝对路径，本机档由运维者层给成状态目录下的 `media` |
| `work-unit` | 租户作业与多进程位置构造的宿主行：声明拓展点 `work-unit.tenant-jobs`，别的行把自己的作业登记上来；每到节拍枚举有事务域的租户，逐租户问治理行本进程是不是该租户的提供者（租户单元由提供者认领），是才启动该租户的作业，放手或租户离开目录就调它的停止函数，一个节拍没跑完不起下一个。作业启动与停止各写一行 `tenant job started`、`tenant job stopped`。另给别的行服务 `locality`（六个构造：`view`、`job`、`systemJob`、`signal`、`body`、`limit`，以及采用点追平 `caughtUp`、单元放手 `dropUnit` 与单元归属查询 `ownsTenant`、`ownsSystem`）：行不直接拿存储通告与对端问答，只按自己的内存状态属于哪一种调对应的构造 | `tenantJobs`、`locality` | `tenantDomains`、`tenantDomainScannerPrincipal`、`dynamis`、`governanceUnits`、`storage` | 无 | `tickMs`，缺省 15 秒 |
| `media-sweep` | 媒体的维护行：向 `work-unit.tenant-jobs` 登记作业 `media-sweep`；本进程持有某租户单元时，对该租户调 `media` 的 `custody.sweep` 一遍（到期的先标记删除，再接着删停在删除中的对象）；之后这个租户只在媒体发出维护的叫醒、别的进程提交了这个租户的域（`locality` 的信号）、或它最早的到期时刻到了时再调，没有会到期的行就不再碰它；放手之后不再调 | 无公开服务 | `media`、`tenantJobs` | `locality` 在时才收别的进程的提交通告 | `intervalMs`、`limit`，都有缺省值；批量 1–1000 |
| `media-intake` | `@omne-harness/media-adapters` 的 `./cordis` 插件 `mediaIntakePlugin`：媒体对 Session 受理的适配。向 `session.before-intake` 登记处理件 `media.references`：对输入里每个带内容引用的块先持有，再补上媒体事实；引用无效就拦下并点名那一块，媒体答不可用就答不可用；来源 `tool.outcomes` 与 `model.results` 的媒体不要求预处理结束，别的来源都要。这一行不在时，带内容引用的输入不被受理。另有一个子插件在 `session.mention-sources` 在场时放上点名来源 `media.delivered` | 无公开服务 | `media`、`sessionBeforeIntake` | 无 | 无 |
| `media-model-source` | `@omne-harness/media-adapters` 的 `./cordis` 插件 `MediaModelSourcePlugin`：媒体对 Model 读媒体端口的适配。发出一次模型请求时，按这次发出的访问身份的租户、请求里的引用与型号的限额向 `media` 要字节：原件在限额内交原件，超过时交限额内的版本；做不出答超限，引用无效或字节读不到答材料不可用，媒体答不可用就答不可用。媒体每次读时现取。这一行不在时，带媒体引用的请求答依据不可用，纯文字的请求照常 | `modelMediaSource` | `media` | 无 | 无 |
| `media-model-store` | `@omne-harness/media-adapters` 的 `./cordis` 插件 `MediaModelStorePlugin`：媒体对 Model 存产出端口的适配。一次生成调用交来产出时，按这次发出的访问身份的租户把字节存进媒体，持有方是受理时冻结的消费者引用，一步完成；媒体按字节判类型，超过上限、不收这种类型或存储额度满答拒绝，媒体不在答暂时不可用。媒体每次存时现取。这一行不在时，产出了东西的生成调用以 `output-unavailable` 失败收场，别的调用照常 | `modelProductStore` | `media` | 无 | 无 |
| `media-tool-store` | `@omne-harness/media-adapters` 的 `./cordis` 插件 `MediaToolStorePlugin`：媒体对 Tool「存产出」端口的适配。工具的一次调用交来媒体类型与字节时，用 `media` 的保管一步存入并持有，持有方是这次调用，租户是这次调用的；工具交来一个已有的内容引用时，为这次调用加持它；引用不属于这个租户、不存在或在删除中，答同一个拒绝。媒体拒绝、不可用或结果不知道各照实答。媒体每次存时现取。这一行不在时，结果带非文字模态的命令在原位不可用（原因 `products-unstorable`），别的命令照常 | `toolMediaStore` | `media` | 无 | 无 |
| `web-search` | 应用成员的行：贡献搜索配置资产类别 `web-search` 与官方 Exa、SearXNG 定义，在租户作用域解析所选持有、设置、秘密引用与 Dynamis 引擎代际 | `webSearchConfigurations`、`webSearchEngines` | `tenantAssets`、`assetCategories`、`dynamis`、`tenantAssetSettings` | 无 | 无 |
| `media-converters` | 应用成员的行：向资产登记类别 `converter`（`@omne-harness/media-adapters` 的 `./cordis` 插件 `converterCategoryPlugin`，数据型、可新建），经带官方定义的入口放上发行版自带的几份，登记媒体的独立设置 `media/converters`（按媒体种类点转换件的名字），并提供转换件定义的端口：先对具体媒体类型、再对模态，这个租户点了名的用点名的那一份，没点名的用官方层的那一份，各按资产的 `collectCandidates` 与 `evaluate` 求值。点名的一份不在、停用、读不到正文、判不过或管的不是这种媒体，与设置读不出，都答依据不可用，不换回官方的。租户的资产与点名每次调用现取 | `mediaConverterDefinitions` | `tenantAssets`、`assetCategories` | `tenantIndependentSettings`（租户点的名） | `decoder`（带不带视频那一份） |
| `media-engine-transcribe` | 应用成员的行：向 `mediaEngines` 登记 `@omne-harness/media-engine-transcribe` 的引擎 `voice.transcribe`（语音转文字，数据去向 OpenRouter）；装配了视频解码器时另登记 `video.transcribe`（取出视频的声音，再走同一种调用）。一次转换是 Model 的一次生成调用，产出是文字：经 `modelGenerationPreparation` 形成请求，经 `modelRuntime` 受理、等收场、读文字、确认，凭据与费用都归 Model；发问的是一个会话的工作时，调用以那个会话的工作主体发出、费用算在那个会话名下；别的发问（人在发送前先备好一段录音）以入口给它的窄主体发出，只算在租户名下，因为登录不能直接发模型调用；行卸载时登记撤回 | 无公开服务 | `mediaEngines`、`modelRuntime`、`modelGenerationPreparation`、`transcriptionPrincipals`（受信） | `media`（取出来的声音经它的上传面暂存；每次转换现取） | `video`：视频解码器的位置，缺省不装 |
| `media-engine-pdf` | 应用成员的行：向 `mediaEngines` 登记 `@omne-harness/media-engine-pdf` 的引擎 `pdf.extract-text`（本机用 `unpdf` 提文字层，部首区的字按 Unicode 换成统一表意字）；行卸载时登记撤回 | 无公开服务 | `mediaEngines` | 无 | 无 |
| `workspace` | 应用成员的工作区组合：`@omne-harness/workspace-local` 的 `./cordis` 插件 `createWorkspaceLocalPlugin`，一个提供者服务全部租户；管理类型放在点 `workspace.types` 上，只收整个部署这一层的；官方的约定 `code` 放在点 `workspace.conventions` 上，开，按发问的租户读。工作区的事实不属于任何一个租户，存在系统作用域的事务域 `system.workspace` 里，隔离靠仓储的每个入口按租户过滤；副本的合入与清理由 `workspace-copies` 行承载；第一次用到时在那里登记工作区的存储组合，摘要从存储目录现算。本应用在这一行接上工作区留的端口：成员资格与动作准入用身份域适配（操作与目标由工作区命名，拥有者 `@omne-harness/workspace`）；身份域的服务不在时答依据不可用。来源面读两个来源根用文件系统成员的读文件端口，版本的摘要取资产的算法（由适配成员 `@omne-harness/workspace-asset-source` 交来）。内容端口接执行环境的文件设施；副本的存放接 `@omne-harness/workspace-copies-git`，私有仓库放在应用的数据目录下。行体向登记面 `workspace.types` 贡献文件系统型与拓展它的 Git 型，往 `plugin.ports` 放口 `workspace-files`，向 Runtime Context 贡献块 `session.workspace-conventions`；这一块由租户的实验项「让 agent 知道目录是什么」打开，缺省不供值。两个子插件各在对方在场时接上：`session.mention-sources` 在时放上工作区带来的点名来源，会话的适配在时交给它改动的读口。备着而没装的约定经 `pluginStock` 的两个口接上：找，用来提议「像一个 Obsidian 库」；装，用来点一次装上并声明 | `workspaceGovernance`、`workspaceInstances`、`workspaceCatalog`、`workspaceSources`、`workspaceTypes`、`workspaceContents`、`workspaceConventions`、`workspaceCopies` | `storage`、`dynamis` | `principalVerifier`、`tenantStanding`（受信；每次调用现取）；`pluginStock` 每次调用现取，不在时只照放着的解读提议，点「装上」答依据不可用；`composition`，行体承载，停止时撤下提供者，不删事实 | 节点名 `node`：由运维层给，发行层不写数值；缺失或为空时这一行不启动。另三样也由运维层给：另存的内容放在哪、留多少（`setAside`，和 `execution-host` 用同一处），合并的临时目录（`mergeDirectory`，每个工作进程各一个，起来时清掉停在半路的），分段正文的上限（`sentParts`） |
| `usage` | 用量的查询服务与来源登记表：`@omne-harness/usage-cordis-contract` 的 `UsageSourcesService`（来源放在点 `usage.sources` 上，关）与 `@omne-harness/usage` 的 `./cordis` 插件 `createUsagePlugin`。上限由本行显式给出：向来源每页至多 200 笔，一次查询至多读 2000 页、至多 1000 个时间桶。去掉这一行，核心照常，用量的查询不在，工具 `Usage` 不可用（它的能力 `usage.read` 对应这一行的查询服务） | `usage`、`usageSources` | `dynamis` | `usageSessionScope`（范围是会话时按查询现取；缺席时答依据不可用，依据是会话范围） | 无 |
| `usage-adapters` | `@omne-harness/usage-adapters` 的 `./cordis` 插件 `createUsageAdaptersPlugin`：装上时向 `usageSources` 登记模型与工具两个来源、提供会话范围，卸下时撤回自己那两份。会话范围读会话日志的 Run 开始与压缩消息，答出 Agent 拥有者下的执行与压缩提供者拥有者下的压缩任务；两个拥有者名由本行显式给出（`@omne-harness/agent`、`@omne-harness/context-compaction`） | `usageSessionScope` | `usageSources` | `modelDispatchFacts`、`toolAccounts`、`session`（以 `reader` 调用方）。取不到时那一个来源或会话范围答依据不可用 | 无 |
| `session-provider` | `@omne-harness/session-cordis` 的插件 | `session`（四个面）；协调器与调度器，含推进触发调度器 S1 | `sessionAccessCheck`、`sessionDelegatedTransactions`（受信）、`sessionPrincipals`、`sessionWorkPrincipals`（受信）、`assemblyLifecycle`、`telemetry`（行体在它上面构造 Session 遥测 facade，把 `measure` 与 `diagnose` 交给插件；记录按访问的租户作用域）、`tenantDomains`、`tenantDomainScannerPrincipal`（受信；行体以部署扫描主体调用 `tenantDomains.enumerate`，在只对插件可见的子作用域里提供 `sessionTenants`，插件在有序启动时据此给每个租户绑定扫描者）；`principalVerifier`、`principalIssuer`（受信，按调用现取）：子会话此刻由别的工作进程持有时，行体给实例的级联转交口把对子会话的控制交那个进程的 `session` 维护者面受理，主体在这边核过、只送描述，到那边重签 | `sessionIdentity`、`sessionEvidence`、`sessionContextInput`、`sessionIdleInput`、`sessionAgentDrive`、`sessionScopeRelease`、`sessionClock`、`sessionTransactions`（只服务 `pending`、`references`、`releasedScopes` 三项目录读取）；`sessionBeforeIntake`、`sessionInputSources`（每次受理现取：处理件按当下登记着的运行；登记着处理件时，来源声明定这条输入过不过处理；要用到而缺席时这条输入答 `unavailable`，已受理的照样认回） | `admission`：省略；写 `'none'` 表示本部署声明没有处理件，这时不取登记面 |
| `session-ad02` | AD-02 Agent 同日志解释（session-adapters 的 `createSessionJournalInterpretationPlugin`） | 无 | `session`（`'coordinator'`）、`sessionTransactions`（`commitLog` 所在的端口，日志解释的写口，与 AD-05 同构）；`agentJournal`（会话收完一个执行之后向它确认）、`sessionExecutionStatus`（同一提供者，读执行的修订与事件位置，两种执行记录都答）；`storage`、`tenantDomainLookup`（受信，只读该 execution 的执行记录分区）；`sessionWorkPrincipals`（受信，取协调者主体） | 协调者主体来源（经受信 `sessionWorkPrincipals` 的 `forSession` 构造） | 无：插件不取配置 |
| `session-ad03` | AD-03 持有者、回放、事实及按租户装配的模式生产者。注册成功后刷新；提交事件仅唤醒原来源重读。另装配会话工作目录的步前动作：它只在一步开始之前被叫到，核验所选实例并读「工作区之外的文件」算出文件范围；所选的是 DRB 时按调用现取 `drb`，问它此刻的根与范围（`drb-session` 行目录下的 `targets.ts`），得到的值和块里的不同时把一条步提交写进工作线日志；同一个动作再用这组实例发布约定与副本两块；提交事件不刷新它。又声明点 `session.context-blocks`，把发行自己的三块与工作线的两块（来历、没结束的后台调用）放上去，按租户装这个点上每一块的生产者，每一步之前现问各块的值，给新的一块写登记、给撤下的写移除；撤没撤下按调用现取 `pluginServer` 与应用报的「外部行都起来了没有」，说不准就按读不到 | `runtimeContextReaderEligibility`、`sessionReplayFacts`、`sessionScopeLookup`、`sessionModesInstallation`、`sessionWorkingDirectory`、`sessionContextBlocks` | `dynamis`、`runtimeContext`、`session`、`sessionWorkPrincipals`、`sessionModesPrincipals`、`principalVerifier`、`storage`、`tenantDomainLookup`、`definitionMappings` | 协调者主体及模式租户主体；共享精确采用定义表；`sessionModesInstallation` 是应用装配口，不授予权限 | `scopeIndexEntries`、`pageBytes`、`defaultDirectory`（没有附着工作区的会话的工作目录；运维者层给服务端工作区设置的真实路径） |
| `session-ad04` | AD-04 历史源（session-adapters 的 `createSessionHistorySource`） | `contextHolderSources`（K-RQ 持有者部件） | `session`（`'reader'`；下界子插件 `'coordinator'`） | 历史头解码 `historySessionOf`；`sessionAdoptedRequests`（会话自己记录的固定请求事实，`agent-journal` 行的提供者给出），窄采用来源 `adopted` 每次读取时现取，缺席时答不可用。`sessionModelHistoryReadiness` 由 `agent-journal` 提供。读取模型历史时现取，核对工作区来源资格并取得已补齐正文的历史基准。服务缺席时返回不可用 | `scopeIndexEntries`、`pageBytes`，由运维者层给 |
| `session-ad05` | AD-05 Model 日志消费适配（session-adapters 的 `createSessionModelLogConsumptionPlugin`） | 无 | `session`（`'coordinator'`）；`agentJournal`、`sessionExecutionStatus`、`agentJournalEntries`（条目端口）、`agentMaterials`（同一 Journal 提供者）；`sessionTransactions`（`commitEntries` 所在的端口）；`sessionWorkPrincipals`（受信，取协调者主体） | 协调者主体来源 | 无：插件不取配置 |
| `session-ad06` | AD-06 Tool 日志消费适配 | 无 | `session`（`'coordinator'`）；同一 Journal 提供者的 results、条目与材料视图（`agentJournal`、`sessionExecutionStatus`、`agentJournalEntries`、`agentMaterials`）；`sessionTransactions`（`commitEntries` 所在的端口，后果、进度与答案的同批提交只经它）；`sessionWorkPrincipals`（受信，取协调者主体） | 协调者主体来源；Agent 自有交付材料解码 | 超时与重试退避 |
| `session-ad09` | AD-09 身份桥 | `sessionIdentity` | `principalVerifier`（受信） | 无 | 无 |
| `session-ad10` | AD-10 证据桥 | `sessionEvidence` | 装配采用来源的服务（键见[运行时对象](#运行时对象)） | 无 | 无 |
| `session-ad11` | AD-11 空闲输入 | `sessionIdleInput` | `modelRuntime`、`toolRuntime`、`session`（`'maintainer'`） | 无 | 无 |
| `session-ad12` | AD-12 Context 输入 | `sessionContextInput` | `runtimeContext` | `sessionWorkPrincipals`（受信，取协调者主体） | 无 |
| `session-ad14` | AD-14 `AgentDrivePort`（session-adapters 的 `createSessionAgentDrivePlugin`） | `sessionAgentDrive` | `agentInstances`、`agentInstanceProvision`、`agentExecutionRecovery`、`agentExecutionControl`、`session`（`'coordinator'`） | `sessionWorkPrincipals`（受信，取协调者主体） | 无 |
| `session-call-control` | session-adapters 的 `createSessionCallControlPlugin`：停或撤回一次转了后台的 Tool 调用时，Session 凭调用引用直交 Tool；列出后台调用时，Session 凭调用引用向 Tool 现问它的状态 | `sessionCallControl`、`sessionCallStates`；`sessionDerivedInputs`（后台结局与停止提醒这两种派生输入的受理依据）。子插件在 `sessionInputSources` 在场时登记来源 `session.background-outcome` 与 `session.background-stop` | 无 | `toolRuntime`；`sessionWorkPrincipals`（受信，取协调者主体）。任一缺席时这次控制答 `unavailable`，Session 按控制重放规则再送。`sessionInputSources` 缺席时两个来源没有登记，派生输入的受理答 `unavailable` | 无 |
| `session-ad15` | AD-15 作用域释放，含重新释放子插件 | `sessionScopeRelease` | 无；子插件 `inject` `session`（`'maintainer'`） | `executionEnvironment`（`caller: 'maintainer'`），每次释放时取，不在时这一次答不可用、任务留着；构造时交入恢复授权 | 超时、重试退避与重新释放页大小 |
| `session-handoff` | session-adapters 的 J06 消息准入插件（`createSessionMessageHandoffPlugin`） | `agentMessageHandoff` | `session`（`'coordinator'`）、`agentAccessCheck`；`storage`、`tenantDomainLookup`（受信存储子树；只对已登记租户查找事务域，不触发登记）；`sessionWorkPrincipals`（受信，取协调者主体） | 协调者主体来源；调用者稳定身份文本；本提供者的采用身份 | `combinationVersion`、`manifestDigest`：与 `agent-journal` 行相同的会话日志组合。准入记录落 `execution-record` 参加者的 `er_preadmission` 表，见[租户到事务域的目录](#租户到事务域的目录) |
| `session-conditions` | session-adapters 的 J06 当前条件插件（`createSessionConditionsPlugin`）。以原 Authority 经执行索引定位会话，Run 持有该 execution 且 Journal 记录的 attempt 为当前 attempt 才读；`configuration` 取 Run 采用，`progression` 在两种协作模式下都是 `evaluate-completion`：未达目标不能正常完成，由目标在终态前位置上的受信系统扩展保证，不由进展指令保证，`model` 取已保存路由的采用依据，`context` 取未结束的 Runtime Context 作用域，`bindings` 取常驻工具；缺任何来源答 `unavailable`，不补默认。子插件 `session-run-cancels`（`createSessionRunCancelsPlugin`）提供 `agentRunCancels`：拓展件把一轮停作取消时，Agent 经它以协调方身份请会话取消这次 execution 推进的那一轮，同样经执行索引定位会话，那一轮已经结束或不再由这次 execution 推进时答已结束。 | `agentConditions`、`agentRunCancels` | `session`（`'coordinator'`，调用方 Access 只经此面核访问）；子插件 `session-conditions-selection` 另 `inject` `session`（`'maintainer'`），只读保存的模型选择，因为 `readModelSelection` 只接受 `intake` 与 `maintainer`，每个插件只用一个调用方类（session-adapters AD-00 第 1 条）；`storage`、`tenantDomainLookup`（受信存储子树；执行索引与 Journal 的 attempt 记录）；`definitionMappings`（受信；解出 `tenant-default` 模式的值，映射条目的模式采用须与创建所记来源逐字相等） | 租户默认模式解析器（基于受信 `definitionMappings` 构造） | 无 |
| `agent-journal` | session-adapters 的会话日志 Journal 提供者 | `agentJournal`；`agentLoopJournal`（执行记录：打开、只增的追加与读回）；`sessionExecutionStatus`（Session 自己的读口：执行的修订与事件位置，没有执行记录的旧执行也答）；同一提供者兑现 `AgentJournalEntries` 与 `AgentMaterials`，并兑现 AD-01 Agent 同日志提交参加者（不另装 `session-ad01` 行）；`agentReceivedCommits`、`agentModelReceptionTargets`（Model 结果接收方的两个面：接收共同提交与稳定目标查询，`agent-host` 注入）；`agentToolReceptionTargets`（Tool 结果接收方的稳定目标查询，`agent-host` 的 Tool 接收子插件注入）；`agentReceivedRecords`（同一份接收记录的只读面，受信，只对本行与 `model-records` 可见；Agent consumer owner 的证据适配器经它核验 Model 的 ACK）；`agentCompactionInputs`（压缩输入的读取与冻结，`agent-host` 与 `context-compaction` 注入）；`sessionAdoptedRequests`（会话日志里 M0 记下的固定请求事实，`session-ad04` 取最新的一条，`session-diagnostics-access` 按模型调用的引用取那一次的，都按调用现取；根上的名字，不在受信表里）；`sessionExecutionLog`（执行日志按租户打开租户域：`openTenant` 只做本写者代际第一次打开时的清扫与唤醒，不读写任何执行；本行在服务就绪时调用）、`sessionModelHistoryReadiness`（供 `session-ad04` 按次核实模型历史就绪及工作区来源资格）；`sessionKeptValues`（会话的记录引用的值：按租户与摘要读执行记录共用的块，`session-access` 读一条调用记录时按调用现取；根上的名字，不在受信表里） | `sessionAccessCheck`（派生的 Session 参加按 Session 操作裁定）；`storage`、`tenantDomainLookup`（受信存储子树；只对已登记租户查找事务域，不触发登记）；`tenantDomains`、`tenantDomainScannerPrincipal`（受信；服务就绪后以部署扫描主体枚举已登记租户，逐个经 `openTenant` 打开执行日志的租户域，同时至多 4 个，枚举失败与单个失败只记告警）；`runtimeContext`（以 `'model'` 读者注入）与 `runtimeContextReaderEligibility`（`session-ad03` 的持有者交出模型的读取资格）：一步开始之前把模型能读的块写成提醒，单独提交在这一步之前，读不到时这一步失败；与 `session-storage` 共用会话日志提交状态 | 无 | 组合版本与清单摘要，取自会话存储组合的声明（提交请求要带它们）；模型能读的供给块的描述（发行装配给出 `session.modes`） |
| `agent-adoptions` | 应用成员的采用适配插件 | `agentAdoptions`；`definitionMappings`（受信，与 `agentAdoptions` 出自同一处构造；另答部署的缺省定义名）；`agentDefinitionCatalog`（定义的目录读口：按租户列出当时可见的定义，每项只有名字、类型与给模型看的说明，按当时官方层与租户层里放着的定义答） | `assetCategories`（按调用现取：官方层里的定义与能力） | `servedDefinitions`（受信入口对象；缺席时这一行起不来） | `runtime`（任何定义的会话怎样跑：执行类型、入口契约、三轴模式的缺省）；`defaultDefinition`（不给定义名时用它，建会话与日程都读这一处）；`initialModelSelection`（建会话的人与定义都没点模型时用它）。见[定义名映射](#桥接责任) |
| `agent-loops` | 应用成员的行：登记资产的类别 `LoopDefinition`（目录型，`loops/<名字>/` 下 `LOOP.md` 与环图的数据文件 `loop.json`），读法与判断由 `@omne-harness/agent-contract` 的 `loopBodyContract` 给出，放在点 `agent.loops` 上，发行内置的环经带官方定义的入口放在它的官方层；并实现 Agent 的两个环端口：「选环」从 execution 经执行索引找到会话，读会话快照里当前选中的环；「环定义」按名字在租户自己的层里解析到精确版本与正文，正文在解码时过环图的完整核对。环由 Agent 里的环图引擎推进，不经程序设施。见 [Agent 的规格](../../../packages/agent/SPEC.md#可替换的环) | `agentLoopSelection`、`agentLoopDefinitions` | 无 | `assetCategories`（登记类别）；`tenantAssets`（读租户自己的环定义层）；`storage`、`tenantDomainLookup`（受信存储子树；读执行索引）；`session`（`caller: 'maintainer'` 读会话快照） | 无 |
| `adoption-sources` | 应用采用来源。新 create 核部署定义、原常驻工具及应用固定的上下文块注册（会话模式、会话工作目录）；同值重传从 Session 原初始化事实认回，不重新要求当前映射或生产者准备。原准备记录与初始 SE07 同批保存 | `sessionAdoptionSource` | `definitionMappings`、`sessionWorkPrincipals` | `toolBindings`、`toolGenerations`；`sessionModesInstallation` 按调用准备；`session` 的 coordinator 只读原初始化，不形成启动注入环 | 无 |
| `agent-model-selection` | 应用成员的模型选择适配插件，实现 Agent 的 `ModelSelection`。从 execution 经执行索引找到会话，核对活动 Run 持有该 execution，再读回它的工作线保存的选择；找不到答 `unavailable`，Run 已结束答 `terminal`，Run 不符答 `denied` | `agentModelSelection` | `modelProfiles` | `storage`、`tenantDomainLookup`（受信存储子树；读执行索引与工作线保存的选择） | 无 |
| `agent-cards` | 应用成员的 Agent 卡片提供者，实现 Agent 的 `DecisionCards`。Agent 循环要人决定时，一轮卡片登记成一个 HITL 请求；回查按原操作身份与原输入认回；读卡时接手已决定的卡；作废使这一轮的等待失效。它与 Tool 的 Ask 等待共用同一个 HITL 宿主、受众与登记主体（由 `tool-records` 行与入口对象 `toolClock` 填入按根保存的 holder）；这三样缺席时各操作答 `unavailable` | `agentDecisionCards` | `session` | 无。`session` 以调用方类 `coordinator` 读会话快照，取调用方执行所在的 Run | 无 |
| `agent-host`                 | `@omne-harness/agent-host-local` 的宿主插件（`createAgentHostLocalPlugin`）                                                                                                                                                                                                                                                                                                                                                                           | Agent 宿主、`agentPublicationAuthority`、`agentExecutionRecovery`、`agentExecutionControl`、`agentNestedActions`、`agentInstanceProvision`、`agentCacheWarmth`；另提供 Tool 声明的嵌套动作准入端口 `toolProgramAdmission`，把程序调用的放行问题交给 `agentNestedActions`；会话此刻由别的工作进程持有时，交那个进程的 `agentNestedActions`，读者的主体在这边用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签，两者按调用现取；程序不再等时告诉那边撤回这一问                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `agentJournal`、`agentJournalEntries`、`agentMaterials`、`agentReceivedCommits`、`agentModelReceptionTargets`、`agentAccessCheck`、`agentAdoptions`、`agentConditions`、`agentRequests`、`agentCompaction`、`agentCompactionInputs`、`agentModelSelection`、`agentMessageHandoff`、`modelRuntime`、`agentClock`、`agentLoopJournal`、`agentLoopSelection`、`agentLoopDefinitions`（每个 execution 都由引擎照它采用的环图推进）、`agentRunCancels`、`agentHostPrincipal`、`assemblyLifecycle`、`telemetry`（行体在它上面构造 Agent 遥测 facade，作为每个运行时的 `measure`；记录按执行的租户作用域）                   | `toolRuntime`，在工具阶段取得；Tool 请求来源在 Ask 的命令处按调用读 `session`（coordinator）、`runtimeContext`、`runtimeContextReaderEligibility` 与受信名 `sessionModesInstallation`，取会话的人机交互投影，缺席答 unavailable；「租户启用的拓展件」端口在扩展位置上按调用经 `runtimeContextTenantScope` 读租户级作用域里的 `loop-extension.enabled` 这一块（读的身份取自受信名 `tenantScopePrincipals`，调用方须是这个租户的会话工作主体），再用拓展件领域的纯函数筛出这个位置的成员并排序，读不到答 unavailable，不答空链；Tool 接收子插件静态注入 `toolRuntime` 与 `agentToolReceptionTargets`，二者缺席时只有子插件停在 `PENDING`；`toolStartFence`，要使启动失效时先预检，再在子 fiber 取得；其余局部依赖见[宿主的 Cordis 页](../../../packages/agent/SPEC.md#宿主)            | `jointCommits`：与 Journal 提供者支持的共同提交种类一致，必须含 `message`，行 schema 在装载时核对；`coordination`：与 Journal 绑定声明的协调能力相等。这两项由发行层写出，运维者层整行替换时必须重抄。`instanceIdleMs`：实例空闲回收时长；Agent [工厂配置](../../../packages/agent/SPEC.md#领域边界)的其余项由运维者层给                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `agent-instances` | `@omne-harness/agent-cordis-contract` 的 `agentInstancesPlugin` | `agentInstances` | `agentPublicationAuthority`、`agentAccessCheck` | 无 | 无 |
| `model-host` | `@omne-harness/model-host-local` 的 `ModelRuntimeLocalPlugin` | `modelRuntime`、`modelInstanceHost`、`modelStreamReferences`、`modelStreamObservation`（模型的公共流：按调用引用取当前的流、订阅它；不是受信名。多工作进程时一次调用的流在执行它的槽里：取当前的流按槽找，订阅在有这条流的槽上开，读者的主体用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签，两者按调用现取） | `modelCommands`、`modelClock`、`modelHostAuthority`；`tenantDomains`、`tenantDomainScannerPrincipal`（受信；启动扫描以部署扫描主体枚举租户，每个租户换一个只许读恢复记录的扫描主体） | 发送、重试与目录由局部阶段子插件取得，发送阶段取 `model-records` 行提供的 `modelSendBoundary`；推送阶段按 `ConsumerRef.owner` 读本插件的接收登记表 | 并发上限、扫描批次与再驱动的间隔表，按[Model 装配规则](../../../packages/model/SPEC.md#资源寿命与装配)；`ModelConfiguration` 的 7 个数与结果推送限额 `ResultPushLimits` 的 4 个数与费用补查时刻表，行体自校验；`retry` 是重试策略的采用与数值（最多发出几次、总时长上限、各次间隔与抖动），缺了或非法时这一行加载失败；发行层不写数值，全部由运维者层给。不进配置的对象：`qualifyObservation` 复用应用 Model 模块权威的 `observe`（先核验观察者）；重试策略是行体按 `retry` 配置构造的默认策略（`@omne-harness/model` 的 `createDefaultRetryPolicy`），请求采用的策略不是这一份时答 `unavailable`，调用以 `policy-unavailable` 收场；`executionChannel` 与 `releaseExecution` 取自入口运行级组合；`observation` 是同次 `model-records` 激活的观察配对，也取自入口运行级组合，其确认源套着应用 Model 模块的准入点（每次取流、每段订阅期间按观察的检查间隔核观察者当前资格）。行体承载 `business` 阶段：业务停止 dispose 宿主子 fiber。接线见[Model 生产接线](../../../apps/harness-server/SPEC.md#model-的宿主权威) |
| `model-instances` | `@omne-harness/model-host-local` 的 `ModelInstancesLocalPlugin` | `modelInstances` | `modelPublicationAuthority` | 无 | 无；失去目录只影响路由取得 |
| `model-tokenizers` | 应用持有一个有界本地分词执行器，固定加载本发行的词表；服务定义来自 `tokenizer-tiktoken/cordis` | `modelTokenizers` | 无 | 无 | 线程数、租约数、任务/队列/输入/缓存上限、作业截止与故障替换限额均由运维者给出。各家族装配点借同一服务，不各建池；Qwen 与 OpenAI 两个家族用同一份 o200k 代理词表，只加载一次。`composition` 阶段关闭并等待真实worker退出；准备行撤除不关闭池 |
| `model-profiles` | Model 档案读取提供者，继承 `ModelProfilesService`；按租户的偏好把关掉的官方档案判为被配置排除 | `modelProfiles` | `modelPreferences`：偏好不在时这一行不启动，档案读取答依据不可用，不当成全开 | 无 | 无 |
| `model-request-preparation` | `@omne-harness/model-host-local` 的准备插件，继承 `ModelRequestPreparationService`；同一行另供决策请求的准备（`ModelDecisionPreparationService`）：按型号名解析一份 `decisions` 类型的档案，给出它的供应商与这个租户的凭据层；同一行另供 live 请求的准备（`ModelLivePreparationService`），解析一份 `live` 类型的档案；同一行另供生成请求的准备（`ModelGenerationPreparationService`），解析一份 `generation` 类型的档案，按档案核生成参数，记下上游作业的期限（从请求发出起算的时长），并按 `modelClock` 现读的时刻加配置的时长算出最晚发出的时刻 | `modelRequestPreparation`、`modelDecisionPreparation`、`modelLivePreparation`、`modelGenerationPreparation` | `modelCommands`、`modelTokenizers` | `modelCredential`：补全供应商的凭据引用。租户有自己的绑定时给租户引用，没有时给 factory 引用。读不出绑定是否存在时准备失败，不退回 factory | `maxCitedCalls`（一条世系最多指名的调用数）；`generationDeadlineMs`（上游作业从请求发出起最长多久，过了以失败收场）；`generationSendWithinMs`（准备好的生成请求在宿主里最多等多久，过了就不发出，以没有发出收场）；[发行装配的每个家族](../../../apps/harness-server/SPEC.md#model-的宿主权威)各有 `limits`（工具参数 JSON 的四项结构上限：深度、项数、成员数、数字长度）与 `margin`（输入估计的百分比余量 `percent` 及其采用来源 `source`）。每项都由运维者给出，没有初值；不依赖 `modelRuntime` 或供应商网络。同一组配置在 `model-records` 行的发送子插件里也用，装载器逐家族断言两处相等。推理文字、工具参数的字节与字符串长度的上限不是配置，由每次请求的回复缓冲预算推出。本装配的回复容量（字节）也不是运维者的配置：装配在装载之前从沿途的上限算出、核过，交给这一行的请求准备，见[一次模型回复的上限](../../../apps/harness-server/SPEC.md#一次模型回复的上限) |
| `model-credential` | `@omne-harness/model-host-local` 的 Model 凭据端口（`createSecretCredentialPort`），由 `serveModelCredential` 提供；在受信 `settingsSecretCustody` 的读面与使用面上，按发行模型供应商的绑定键读其秘密设置项（OpenRouter 的 `apiKey`）；并把 `modelProviderCategoryPlugin` 装成子插件，把模型供应商这一类贡献给 `assetCategories`：子插件自己注入它，拓展点不在时这一类不在，凭据照常；另由 `serveModelPreferences` 提供租户对发行供应商的偏好（模型启用与缺省推理强度）：每次调用现取 `tenantAssetSettings`，读这个租户在供应商上的两项普通设置，与正文的目录合成；租户还没持有这家供应商的设置时答不可用 | `modelCredential`、`modelPreferences` | `settingsSecretCustody`（受信） | 无 | 无。供应商、凭据项与绑定键来自发行供应商正文，见[模型凭据](../../../apps/harness-server/SPEC.md#model-的宿主权威) |
| `secret-custody` | 应用成员的秘密保管行：settings-local `./secrets` 的秘密保管库作为受信服务（`secretCustodyRow`），`model-credential` 行经本行读同一个保管库文件。本机单用户档由 `setup` 建库，测试树由测试支撑在开树前建库，本行在装载时打开它 | `settingsSecretCustody`（受信，本应用的服务键，见[秘密保管](#settings-secret-custody)）：Settings 的管理面与使用面在一个服务上 | 无 | 无 | `path`（保管库文件的绝对路径，本机单用户档从位置解析填 `<状态目录>/model-vault.json`）；`keys`（保管的主密钥从哪来：`platform` 是这个平台的系统凭据保管，`none` 是没有；本机单用户档填 `platform`。保护程度与对不上时的答复见[资产规格](../../../packages/assets/SPEC.md#秘密设置项与秘密保管)）；`lockWaitMs`（写入等文件锁的上限，初值 2000）。发行层写空对象。行页见[发行应用规格](../../../apps/harness-server/SPEC.md#设置秘密与-web-凭据) |
| `settings` | 应用成员的设置行（`settingsRow`）：官方持有的设置定义登记表（`createSettingsRegistry`）、Settings 的秘密项入口（`createSettingsSecretItems`）与受准入的设置管理。登记跟随发行：`tool-host` 行装好一个作者后，该作者的定义（含设置声明）为本进程所知，本行在下一次读登记表时把它写成资产正文，经类别契约的 `settings` 钩子与 `projectAssetSettings` 推出并登记；持有是（具体资产引用 `official/<类别>/<名字>`，定义号），本行不认识类别 | `settingsSecretItems`（受信，本应用的服务键，见[秘密设置项](#settings-secret-items)）：本应用的 `SecretSettings`，`assets-access` 行按调用读取 | `settingsSecretCustody`（受信） | `principalVerifier`、`tenantStanding`（受信，设置管理的准入；缺席时管理答 `basis-unavailable`，行不停在 `PENDING`）；`toolContributionAuthority`（运行时对象，读受信发行快照与已装作者的定义） | 无。登记表容量是发行清单的条目数。行页见[发行应用规格](../../../apps/harness-server/SPEC.md#设置秘密与-web-凭据) |
| `model-records` | 应用成员的 Model 耐久记录仓插件：`ModelCommands` 的 SQL 实现与迁移片段由 Model 线交付，插件接线由应用成员交付。行体以子 fiber 装 `ModelSendStagePlugin`，`coordinator` 只经闭包交给它；发送子 fiber 另注入 `modelTokenizers`；凭据或分词服务缺席只让子 fiber 停在 `PENDING`，不卸 `modelCommands`。同一插件体再装 model-storage-sql 的 `createSqlModelDiagnosticsPlugin`，提供 `modelDiagnostics` | `modelCommands`、`modelSendBoundary`、`modelDiagnostics`、`modelDispatchFacts`。四键读同一租户域的同一份记录，由同一插件体提供，属同提供者组 `model-records` | `storage`、`tenantDomainLookup`（受信存储子树；只对已登记租户查找事务域，不触发登记）、`modelClock`、`principalVerifier`（受信）、`tenantStanding`（受信）、`storageSync`；`principalIssuer`（受信）按调用现取：别的工作进程问本槽的记录时，来问的主体在那边核过、打包，到这边用它重签，不在时那样的问答依据不可用 | `agentReceivedRecords`（受信，`agent-journal` 行提供）：Agent consumer owner 的证据适配器按调用现取，按耐久接收记录核验 ACK 的 retained 证据；缺席或读不到时 ACK 答 `unavailable`。`modelMediaSource`（`media-model-source` 行提供）：发送子插件在物化时按引用读媒体，每次读时现取；缺席时带媒体引用的请求答依据不可用 | 行配置只放数据：成员部分 `owners`（`work` 取 `exempt`）、`limits`、`combinationVersion`（与 `session-storage` 行相等）、`send` 的镜像上限、`observation`（模型公共流确认源的十二个上限；成员视它为可选，发行要求它在，正式装配总是发布模型的公共流）；应用部分 `initial`（首次执行记录的上限）与 `sendStage`（发送子插件的上限、工厂凭据查询 id、官方档案输入、准备与 OpenAI 家族配置、网络、路由、传输上限；单个流帧的字节上限不在其中，由每次请求的回复缓冲预算推出）；诊断部分 `diagnostics`（`diagnosticsRead` 只取 `tenant-self`，`retention` 是保留采用；缺 `retention` 时 `modelDiagnostics.list` 一律答 `unavailable`）。全部由运维者层给，发行层不写数值。`authority`、`evidence`、`send.sources`、`initialRun` 由应用成员的 Model 应用模块（`src/model/`）以对象构造，不进配置。`evidence` 的接收证明问发送子插件的接收记录读口（`installReceive` 交出；子插件没装上时答 `unavailable`，首内容保持不确定）；重试决定的依据按 `@omne-harness/model` 的 `verifyRetryDecision` 核验。装载时核跨行相等：`limits.resultPageTargetBytes`、`readIdleMs` 与 `model-host.runtime` 同名值，`readIdleMs` 另不短于 `storage` 行允许的一次提交加一次读，`combinationVersion` 与 `session-storage`，`sendStage.preparation` 与 `model-request-preparation`，`sendStage.profiles` 与 `model-profiles`，`sendStage.profiles.retryPolicy` 与 `model-host.retry.adoption`。与会话日志同一事务域，见[租户到事务域的目录](#租户到事务域的目录)；接线见[Model 生产接线](../../../apps/harness-server/SPEC.md#model-的宿主权威) |
| `tool-records` | 耐久 Tool 记录仓插件：一个插件体、一个记录仓、一个启动协调器；成员是 `@omne-harness/tool-storage-sql`。装 `createLocalToolRuntimePlugins` 一次调用所建 bundle 的 records 插件，Tool 五行共用这个 bundle（见 [发行应用规格](../../../apps/harness-server/SPEC.md#tool-的运行时组与发行内置工具)） | `toolCommands`、`toolReads`、`toolAccounts`、`toolStartAuthority`、`toolStartFence`。后两键是同一启动协调器的两个视图，属同提供者组 `tool-start` | `storage`、`tenantDomainLookup`（受信存储子树；只对已登记租户查找事务域，不触发登记）、`telemetry`；`tenantDomains`、`tenantDomainScannerPrincipal`（跨租户的待办扫描以这个扫描者主体枚举已登记租户） | `settingsSecretCustody`（受信，本行托管的 Tool 等待桥按调用存、取、删表单卡的加密值；保管缺席时带加密值的表单提交与取用答不可用，别的答复照常）；`principalVerifier`、`principalIssuer`（受信）：本槽的工具账答别的工作进程的读，来问的主体在那边核过、打包，到这边重签，不在时那样的问答依据不可用；`toolFileComparers`（每次交付一份文件时现取，不在位时照常交付，回执写明没有比成） | 整组 Tool 运行时的运维者配置都在本行：`combinationVersion`（与 `session-storage` 行相同）；`configuration`（`ToolConfiguration` 的全部字段）；账本的参数上限不由运维者给，装配在装载之前设成在册型号里最大的回复缓冲预算并核过，见[一次模型回复的上限](../../../apps/harness-server/SPEC.md#一次模型回复的上限)；`capacity` 与观察者的三项上限（`observersPerCall`、`observerQueueFrames`、`observerResidenceMs`）；`comparedFiles`：哪几种扩展名交付前要比，同时比几份，等名额与比一份各多久。发行层写空对象，缺任何一项装载失败。与会话日志同一事务域，`tool` 参加者并入会话存储组合，见[租户到事务域的目录](#租户到事务域的目录) |
| `tool-body-sweep` | Tool 正文到期清扫的调度行；清扫由 Tool 运行时执行（`createToolSweep`），本行只调度：启动清一遍，之后在最早的到期时刻醒，两遍之间至少隔 `intervalMs`，没有到期就歇下；business 关闭阶段 | 无公开服务 | `storage`、`tenantDomainLookup`、`tenantDomains`、`tenantDomainScannerPrincipal`、`telemetry` | 枚举租户用扫描者主体；清扫本身不带主体 | `combinationVersion`、`ledgerCommitAttempts`、`intervalMs`、`limit`；同存储组合，批量 1–1000，定时器为有限正数 |
| `tool-entry-sources`           | `@omne-harness/tool-cordis-contract` 的 `./cordis` 插件 `toolEntrySourcesPlugin`：工具条目来源的拓展点 `tool.entry-sources`。别的领域的插件注入它，放进自己的条目来源，键是来源独占的名字前缀；贡献方卸下时先不接新的调用，在途的调用收场之后才撤走。同一行装 `toolFileComparersPlugin`：交付前比法的拓展点 `tool.file-comparers`，关，键是扩展名                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `toolEntrySources`：拓展点的服务；`sources` 给出当下在位的来源，同一个前缀有两项时两项都不在位；`toolFileComparers`：借出一个扩展名的比法，两份相撞时都不借，撤下之后等借出的还回来                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `dynamis`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 无                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 无                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `slash-command` | 应用成员的命令行：`@omne-harness/slash-command-cordis-contract` 的入口来源拓展点 `slash-command.entry-sources`，与用 `@omne-harness/slash-command` 合成的清单；这一行不登记任何来源，系统命令由各自操作的拥有者登记（会话的几条由 `session-access` 行登记）。清单每次读都向在位的来源现问，不存；一个来源答不出、超时或越出自己的名字空间，只有它记进 `missing`；装配声明应当在而不在位的来源也记进 `missing`。取用一项时按名字空间找它的来源，取用在途时来源不撤走 | `commandEntrySources`；`commandCatalog` | `dynamis`；`sessionUtteranceResolver`（往里登记命令领域的解析器：一段人打的字按当下的清单认、比对所见、取用并在人的话后面追加带来路标记的块） | 无 | `declaredSources`（初值 `["session-commands", "skill", "prompt"]`）；`timeoutMs`（初值 5000） |
| `mcp-storage-sql` | 应用成员的行：把 `@omne-harness/mcp-storage-sql` 的 `createSqlCatalogStore`、`createSqlContinuationRecords`、`createSqlTaskRecords`、`createSqlAuthorizationRecords`、`createSqlEventRecords` 与 `createSqlHoldingRows` 绑成 MCP 的目录仓储（动作清单、事件类型与技能各一份，同一张表按种类分开）、接续记录、任务表、OAuth 授权的记录（令牌不在这里）、事件订阅与收到的事件，与按持有列出、删掉这些行的端口。每个租户的事实存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记 MCP 的存储组合，摘要从存储目录现算 | `mcpCatalogStore`、`mcpEventCatalogStore`、`mcpContinuationRecords`、`mcpTaskRecords`、`mcpAuthorizationRecords`、`mcpEventRecords`、`mcpHoldingRows`、`mcpSkillCatalogStore` | `storage`、`tenantDomainLookup` | `tenantDomainRegistration` | 无 |
| `mcp`                          | 应用成员的 MCP 行，应用成员导出 `mcpRow`。四件事：把 MCP 这一类连同它的关口模板贡献给 `assetCategories`（接入点正文的契约取自 `@omne-harness/mcp-contract`，关口模板与 `governance` 行配置里点名的那一份相同）；把 `@omne-harness/mcp-host-local` 的 `./cordis` 插件 `createMcpPlugin` 装成子插件，它提供 MCP 的清单、调用、状态三个服务；回答 MCP 提出的三个需求端口：这个租户采用了哪些接入点（它持有的，启用与否都算，带地址、凭据、连接超时三项配值，凭据有没有问受信的 `settingsSecretCustody`），这个主体能不能用（同租户的登录或会话工作主体准许，持有被禁用答挡下），这份持有的凭据（从 `settingsSecretCustody` 按这个租户、这个接入点的凭据项取一次，包成只给出站请求加授权头的句柄）；把 `@omne-harness/mcp-bridge` 的条目来源放到 `toolEntrySources` 上，前缀 `mcp__`；`skillEntrySources` 在位时，再把桥接的技能条目来源放到它上面，前缀同样是 `mcp__`，名字是 `mcp__<接入点>__<技能>`；为桥接的等待契约「等对端的任务」挂决定桥，任务看守告诉某次调用的任务到了就经 `toolInstanceHost` 唤醒它，启动时经 `tenantDomains` 列出租户、把看守还在跟的调用各唤醒一次，让桥接把主体再交给看守；装 OAuth 授权（`@omne-harness/mcp-authorization`）：给核的连接器、回环地址上的回跳接收，令牌与续期材料作为受信的凭据保管方写进 `settingsSecretCustody`，回跳在重启之后经 `tenantDomains` 逐个租户去取；读一个租户采用了哪些接入点时，本进程第一次读和所持有的变了时，先列出存着行的持有、再读采用，删掉已不持有的那些的行与授权 | `mcpActionDiscovery`、`mcpActionInvoker`、`mcpEndpointStatus`、`mcpTaskWatch`、`mcpEndpointConnect`、`mcpEventSubscriptions`、`mcpPeerSkills`（由子插件注册）；`mcpAdoptionView`、`mcpUseEligibility`、`mcpGrantConnector`、`mcpCallbackReceiver`；`residentEndpoints`（应用内部：采用点按名字只列一个接入点，转到桥接）；`mcpMemberLook`（应用内部：DRB 的 `mcp.endpoint` 一种按名字问一个接入点：持有、清单、事件类型、程序调用的设置；事件在不在看着取自租户持有者上的 `mcpEventTroubles`，本进程没看过这个租户时经 `mcp.troubles` 问持有者）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `tenantAssets`；`assetCategories`；`toolEntrySources`；`tenantDomainScannerPrincipal`（启动时列租户的系统主体）、`storageSync` | `tenantAssetSettings`（读接入点的配值，不在位时采用答未知；采用的答复按接入点留着，这个租户的资产变了或经它写过设置才重读，并在变化时就先读好）；`assetChanges`（资产变化的信号）；MCP 的三个服务与 `mcpPeerSkills`（桥接每次调用现取，不在位时答未知）；`skillEntrySources`（不在位时不放技能条目来源，别的照常）；`mcpCatalogStore`、`mcpEventCatalogStore`、`mcpEventRecords`、`mcpSkillCatalogStore`（子插件每次读写现取，不在位时答不可用）；`mcpContinuationRecords`（桥接每次接续现取，不在位时不发接续）；`mcpTaskRecords`（子插件每次现取，不在位时答不可用，对端答任务的调用因此请对端取消、答效果未知）；`mcpAuthorizationRecords`（授权每次现取，不在位时答不可用）；`mcpHoldingRows`（清理每次现取，不在位时这一次不清）；`toolCommands`（决定桥读调用的恢复事实）；`mcpTaskWatch`、`toolInstanceHost`、`tenantDomains` 三样都在位时才接上唤醒与启动时的恢复；桥接问人时用人工介入的等人契约 `hitlDecisionWait`，卡与答复走 `tool-hitl` 行为这份契约登记的决定桥                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `core`：清单页数、动作数、对端说明字节数三个上限与客户端名，任务看守去看的最短间隔与退避上界，事件订阅每条留的条数与时长、拉的最短间隔与断线重开的退避上界；`oauth`：回跳接收的回环端口、待完成的连接等多久、令牌到期前多久先续、一次请求的上界、操作者发布的客户端元数据文档地址（可以为空）；`bridge`：第一次取清单的等待上限、一次结果的字节上限、接入点没配连接超时时连接的上界、一次调用对端最多回来要几轮输入 另向 `plugin.ports` 放口 `mcp`：一份 Plugin 的代码经它查自己带的接入点，规则归 [MCP 的规格](../../../packages/mcp/SPEC.md#借给-plugin-的口)；同一个问题多久才再发一次按进程算 |
| `tool-bindings`                | 绑定登记表与 Catalog 的插件：tool-host-local 的 `createLocalToolBindingsPlugin`，应用成员导出 `toolBindingsRow`。一个插件、一个 fiber 提供四个服务：类静态提供 `toolBindings`，构造时注册 `toolCatalog`、`toolReleaseDetails` 与 `authorQuestions`（向实现方要一次调用的放行详情的只读路径，用自己的结构校验实例，插件卸载时关掉）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `toolBindings`、`toolCatalog`、`toolReleaseDetails`、`authorQuestions`（不经工具调用问拓展：答的人就是两个工具的处理函数；`plugin-access` 与 `assets-access` 行按调用读取，不受信）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `toolContributionAuthority`（运行时对象）、`dynamis`（绑定行放在点 `tool.bindings` 上，关）、`storageSync` | `principalVerifier`（受信，可用性核验主体）；`toolStartAuthority`（启动权威的窄代理）；`settingsSecretCustody`（受信，Web 搜索按调用使用所选配置持有的秘密；保管缺席时，依赖秘密的搜索答不可用）；`skillCatalog`、`skillAccess`（Skills 附着按调用现取；缺席时答 `unavailable`）；`skillEntrySources`（Skills 每次搜索与读取现取当下在位的技能条目来源，列出最多等 5 秒；缺席时只有资产里的技能）；`calendarCalculator`、`scheduleCommands`、`scheduleQueries`（受信，Calendar 与 Schedules 附着按调用现取，并按调用核租户；缺席时这两个工具不可用，别的工具照常）；`notificationSending`、`notificationInbox`、`notificationSubscriptions`、`notificationCatalog`（Notifications 附着按调用现取，并按调用核租户；缺席时这个工具不可用，别的工具照常）；`session`（以 `reader` 调用方）、`sessionSearch`（Sessions 附着按调用现取，并按调用核会话工作主体与租户；缺席时这个工具不可用，别的工具照常）；`dispatching`、`agentDefinitionCatalog`、`session`（以 `reader` 调用方）（Agents 附着按调用现取，并按调用核会话工作主体与租户；`dispatching` 缺席时这个工具的每个命令答依据不可用，别的工具照常）；`toolEntrySources`（每次搜索、检视、选定现取当下在位的条目来源；缺席时目录里只有登记表的工具） | `sources`：给了才把条目来源的条目并进目录，含一次调用结果的字节上限 `resultMaxBytes` 与问来源列出的时限 `listTimeoutMs`。与 `tool-records` 分行，Catalog 不与持久 Commands/Reads 共用一个会连带卸载的 fiber                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `skills` | 应用成员的 Skill 行：每个租户一套 Skill 的目录与读取服务，这个租户的本机资产从 `tenantAssets` 取，不自己开；活体按租户缓存，同一租户并发的第一次调用只建一套。并把 `skillCategoryPlugin` 装成子插件，把 Skill 这一类贡献给 `assetCategories`；把 `skillEntrySourcesPlugin` 装成子插件，在 Dynamis 上声明拓展点 `skill.entry-sources`。应用成员导出 `skillsRow`候选带 `within` 时（一份 plugin 带着的技能），正文用技能的正文契约在那个子目录上读出，读口只看得见那个子目录。 | `skillCatalog`、`skillAccess`（按调用里的租户选那一套；租户域没有登记或查不到、行已卸载时答 `unknown`）；`sessionSkills`（应用内部：采用点按租户问这个租户的会话的工作此刻看到的简介项，资格规则与 `skillCatalog` 同一条）；`skillEntrySources`（按问的人所为之行事的租户读拓展点上当下在位的技能条目来源，同一前缀两项时都不给） | `tenantAssets`；`assetCategories`；`dynamis` | 无 | 检索参数 `ranking.k1`、`ranking.b` |
| `skill-command-source` | 应用成员的行：用 `@omne-harness/skill-command-source` 把 Skill 的目录交成一个入口来源（名字与名字空间都是 `skill`）。问的是哪个会话，就以这个会话的工作主体、这一轮的作用域读目录与正文，与这个会话里 agent 经 `Skills` 读到的同一份；资产的变化转成「可能变了」 | 无公开服务 | `commandEntrySources` | `skillCatalog`、`skillAccess`、`assetChanges`；`sessionWorkPrincipals`（受信）；`session`（`caller: 'coordinator'` 读工作快照）。任一项缺席时这个来源答取不到 | 无 |
| `prompt-command-source` | 应用成员的行：登记资产的类别 `prompt`（目录型，`prompts/<名字>/PROMPT.md`），并用 `@omne-harness/prompt-command-source` 把这个会话的工作持有的提示词命令交成一个入口来源（名字与名字空间都是 `prompt`）。哪一份生效照资产的层：工作区的盖租户的；工作区那一层只在这个会话的一轮里有。资产的变化转成「可能变了」 | 无公开服务 | `commandEntrySources` | `assetCategories`（登记类别）、`tenantAssets`、`workspaceSources`、`assetChanges`；`sessionWorkPrincipals`（受信）；`session`（`caller: 'coordinator'` 读工作快照）。任一项缺席时这个来源答取不到 | 无 |
| `tool-runtime` | `@omne-harness/tool-host-local` 的门面插件（同一 bundle）；不带关闭阶段，门面不持有在途工作 | `toolRuntime` | `toolCommands`、`toolReads` | `toolCatalog`、`toolInstances` 的稳定窄代理逐次现取 | 按[宿主阶段装配](../../../packages/tool/SPEC.md#装载登记与换代) |
| `tool-executor` | tool-host-local 的实例宿主与长期执行宿主（同一 bundle）：实例宿主装在行 fiber，执行宿主装在子 fiber；行体承载 `business` 阶段，业务停止时关闭 bundle | `toolInstanceHost`；Tool 的独立执行驱动 | `toolCommands`、`toolClock`（子 fiber 另 `inject` `toolInstanceHost`） | 准备、环境、等待与输出能力在各自阶段取得 | 有界调度策略，见[宿主规格](../../../packages/tool/SPEC.md#总体架构) |
| `tool-host` | tool-host-local 的换代协调者插件 `createLocalToolHostPlugin`，应用成员导出 `toolHostRow`；作者来源只取发行内置的 Shell、Files、Tools、TodoItems、Web，见[发行内置 Tool](../../../apps/harness-server/SPEC.md#tool-的运行时组与发行内置工具)。另提供运维者给发行工具所声明设置的值，请求来源在受理前按调用现取 | `toolGenerations`、`toolOperatorSettings` | `toolBindings`、`toolContributionAuthority`、`toolResidencyReader` | `toolReleaseRegistrant`（作者闭包的登记者） | 运维者层的 `construction`：Shell 的 `resultMaxBytes`、`executable`、`argsPrefix`、`env`，Files 的 `resultMaxBytes`（两者的构造值里都没有目录：工作目录随每次调用的固定请求给出），Tools 的 `resultMaxBytes`、`outputModalities`，TodoItems 的 `resultMaxBytes`，Web 的 `resultMaxBytes`、`maxSearchResults`。发行层不写默认值，缺值的作者装载时答 `unavailable`。可选的 `settings`：按工具名与设置项给值，例如 Shell 的 `backgroundAfterMs`、`foregroundMs`；不给时用定义里的缺省值。冻结不由换代协调者判定 |
| `tool-residency` | 应用成员的常驻引用桥接插件 | `toolResidencyReader`（键与形状归 [tool-cordis-contract](../../../packages/tool/SPEC.md#装载登记与换代)） | `session`（`caller: 'maintainer'`）、`toolResidencyPrincipal`（常驻引用读取主体，装配入口提供的运行时对象，见[运行时对象](#运行时对象)） | 无 | 每页读取上限，交给 `references` 的 `limit` |
| `tool-instances` | Tool 实例目录提供者，构造定义入口的 `ToolInstancesService`（同一 bundle） | `toolInstances` | `toolPublicationAuthority` | 无 | 无 |
| `tool-environments` | 工具宿主侧的执行环境适配插件（同一 bundle）；本行建执行域的 schema-provider，行撤除时关闭 | `toolEnvironments` | `executionEnvironment`（`caller: 'integrator'`） | 原获取与释放记录按 Tool P03 保存与认回 | 环境目标按调用的固定采用进入，不写共享租户覆盖表 |
| `execution-environment` | `@omne-harness/execution-environment-host-local` 的 `ExecutionEnvironmentRegistry`；提供者与设施放在点 `execution.providers`、`execution.facilities` 上，关 | `executionEnvironment` | `dynamis` | `executionEnvironmentAuthority`、`executionScopeBinding`、`executionRecoveryAuthority`，从提供者装载上下文现取；可信作用域绑定的 Scope 归属经受信 `sessionScopeLookup` 读出，它没答出时读受信 `sessionScopeOwners`，再经受信 `sessionPrincipalBindings` 核对 | 空配置 |
| `execution-files` | 同成员的 `filesFacilityPlugin` | `files` 设施声明，不另提供服务键 | `executionEnvironment`（`caller: 'provider'`） | 无 | 空配置 |
| `execution-command` | 同成员 `./cordis` 的 `command` 设施声明插件，加 Shell 要的持久终端设施声明、Screen 要的屏幕设施声明与 Browser 要的浏览器设施声明（插件树没有单独的终端行、屏幕行与浏览器行，四个声明同生同灭） | `command`、`terminal`、`screen` 与 `browser` 设施声明，不另提供服务键 | `executionEnvironment`（`caller: 'provider'`） | 无 | 空配置 |
| `execution-program` | 受限执行域：同成员 `./cordis` 的 `program` 设施声明插件，加 `@omne-harness/execution-environment-program` 的提供者（声明与提供者同生同灭）。这一行不在时，声明了能力 `program.run` 的发行工具 `Code` 是已知不可用，别的工具照常 | `program` 设施声明，与 `stateless_sandbox` 层的 `program` 提供者（隔离断言 `restricted-js`、`network-none`）。不另提供服务键 | `executionEnvironment`（`caller: 'provider'`） | 无 | 空配置 |
| `execution-sandbox` | 跑命令的沙箱：装载时在后台自检一次，全拦住了才登记沙箱提供者，拦不住、这个系统没有关法或没有列这一行，都是这台机器没有沙箱，命令照旧归「在宿主机上执行」。提供者包着一个只归它用的宿主提供者，出网代理是它起的一个子进程；卸载时先撤登记、退役提供者，再停代理、删临时目录 | 不提供服务键；向 `executionEnvironment` 登记 `stateless_sandbox` 层的 `command` 与 `terminal`（隔离断言 `process`、`files-confined`、`egress-decided`） | `executionEnvironment`（`caller: 'provider'`） | 无 | 状态目录的几处位置由部署给；沙箱数、代理口、挂住的时限、连接数、连接记录留几天有缺省 |
| `execution-host` | 同成员的宿主提供者插件工厂（现名 `createHostFilesPlugin(domain)`，加入 `command` 后以交付的导出名为准）所产插件。这是工厂行，见[工厂行](#hostfile-factory-row) | `host_machine` 的 `files`、`command` 与 `terminal` 提供者；所在的系统有屏幕后端、屏幕清单自洽时另提供 `screen`（装载时先选后端，所以这一行的装载是异步的；配置 `screen: false` 时不找后端）；配置了宿主程序、所在的系统有浏览器后端、宿主程序用得上时另提供 `browser`（找元素的候选太多或对不上时，经 `@omne-harness/browser-decisions` 以标签所属工作线的工作发一次决策调用重排：作用域经作用域归属换成工作线，主体是它当前会话的工作主体，由 Model 行发出，`modelDecisionPreparation` 与 `modelRuntime` 每次现取，不在、作用域无主或过了期限时这一步不重排）：一个租户的浏览器实例只在持有这个租户单元的工作进程上，每一次设施操作都经 `locality` 的活体 `execution.browser` 问持有者，发问的进程恰好是持有者时就地答；整机同时在跑的浏览器进程在系统单元的持有者上每占一次记一行，起浏览器之前经 `locality` 的活体 `execution.browser.processes` 去占、确认结束之后去还（还的那一问不等答复）；满了先问表里各行的租户单元持有者，持有者倒下或说没有这一行的就去掉，问不清的留着。配置了桌面助手时另提供 `desktop`：整台机器一个持有者，跟着系统单元走，每一次设施操作都经 `locality` 的活体 `computer.desktop` 问它；持有者换人时旧的收起助手，新的另起。不另提供服务键 | `executionEnvironment`（`caller: 'provider'`） | `locality` 在时浏览器的座位口才答得了，不在时设施答不可用；撤下时座位口随作用域撤，实例的表随本行。`settingsSecretCustody`（受信，按调用现取）：记住的账号经秘密引用填进页面时从这里取值，租户共用的登录状态在这里存、取与清除；取不到时那一步填写答拒绝（原因 `no-secret`），共用的登录状态答不可用。`tenantDomains` 与 `tenantDomainScannerPrincipal`（受信）：配置没写桌面归哪个租户时，据此认出唯一的那个租户；取不到时桌面谁也不归 | `drainBoundMs`；`browser`：`executable` 是宿主程序的绝对路径，`processes` 是整机同时在跑的浏览器进程数（缺省 2），没有这一项时不提供 `browser`；`computer`：`helper` 是桌面助手的绝对路径，`tenant` 是桌面归的租户，`exclusions` 是应用禁用名单，没有这一项时不提供 `desktop`；`stateDirectory`（宿主的文件范围不是本行的配置：它随每次获取的落点给出，不声称隔离）；`listPageLimit`；三项搜索预算；`startBoundMs`、`graceMs`、`stopBoundMs`、`probeRetryMs`；`command` 的缓冲上限、单块上限与等待上界。字段的精确含义归 execution-environment-host-local 的 SPEC，代码里的数值只是初值；责任域是工厂参数，不进配置 |
| `request-context`            | `@omne-harness/request-context-cordis` 的插件（行体以子 fiber 装 `RequestContextProvider`）                                                                                                                                                                                                                                                                                                                                                           | `requestContext`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `requestContextTrust`（受信）                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 无                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 可选 `selection`（两个策略的选择，缺省为成员初值）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `agent-context`              | Context 一侧的 Agent 适配集成包（[适配方案](../../../packages/context/SPEC.md#适配)）                                                                                                                                                                                                                                                                                                                                                                 | `agentRequests`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `requestContext`、`contextHolderSources`（K-RQ，`session-ad04`）、`modelRequestPreparation`、`modelPreparationResources`（X-3，同一行提供）、`agentAdoptions`（读所采用定义的 `instructions` 作系统提示词首批段）                                                                                                                                                                                                                                                                   | `toolCatalog`（工具侧这一组按 conditions 的 bindings 经 `inspect` 取完整定义）、`toolContributionAuthority`（读受信发行快照里确认的文本消费者）；两者都不是受信名，缺席时工具侧这一组整组失败。定义里有命令声明了调用条件的工具，另按调用读会话发布的模式块里的值守事实（`session`、`runtimeContext`、`runtimeContextReaderEligibility`，受信的 `sessionModesInstallation`），按它裁给模型的命令表；读不到时这个工具答不可用，不当成条件成立                                                                                                                                                                                                                                                                                           | `owner`（采用身份），由运维者层给                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `context-compaction` | Context 的独立压缩提供者。默认实现采用零模型调用的分层折叠编码与在线退化传感 | `agentCompaction`、`compactionModelEvidence`（受信的模型结果处理证明）、`compactionParameters`（部署定下的折叠参数，`agent-context` 准备通话开场时用同一份） | `storage`、`agentAccessCheck`、`agentReceivedRecords`、`agentCompactionInputs`（按任务引用读冻结的历史）、`principalIssuer`、`modelPreparationResources` | 无 | 提供者采用在 Agent 宿主配置中固定。任务状态与交接回执耐久保存。四个消费操作分别授权，默认实现用代租户工作主体借用 Model 准备计量资源，不发起摘要模型调用 |
| `loop-extension` | `@omne-harness/loop-extension-host-local` 的 `./cordis` 插件 `loopExtensionPlugin`，加 `loop-extension-cordis-contract` 的 `loopExtensionBuiltinsPlugin`（内建实现放在点 `loop-extension.builtins` 上，开，按发问的租户读），加应用成员的运行位置适配（`EntryRunLocations`），并装上拓展件类别的贡献插件 `loopExtensionCategoryPlugin`（它注入 `assetCategories`，把拓展件的正文契约与名字放进类别拓展点，随本行卸下而撤走）。它是[拓展件](../../domains/loop-extensions/architecture.md)的本机宿主：租户启用的拓展件这份视图、内建实现的登记表、按精确版本取实现、命令型经执行环境运行。它把「租户启用的拓展件」这一块贡献给租户级作用域的登记面：块不存值，每次读取问 `loopExtensionViews`，它缺席时这一块读成不可用 | `loopExtensionViews`、`loopExtensionBuiltins`、`loopExtensionRunLocations`、`agentExtensions` | `runtimeContextTenantBlocks`、`dynamis`、`storageSync` | `loopExtensionSources`（`governance` 行提供，缺席时视图与取实现答不可用）；`executionEnvironment`（`caller: 'integrator'`，缺席时命令型答不可用，内建实现照常）；`session`（`'coordinator'`）与 `executionScopeBinding`（运行位置：会话取自会话工作主体，作用域取自它的工作线并核对租户归属，取不到答不可用） | `commands`（可不给，不给时只运行内建实现）：解释器表 `interpreters`（名字到绝对路径，表里没有的名字不可用）、子进程的环境变量 `env`（子进程只得到这张表，不继承服务进程的环境）、账本目录 `stateDirectory`、工作目录 `workspace`；`slotBase`（装配给第二个起的工作进程，是第一个槽的账本目录）。编号超过配置的工作进程数的账本目录（`<slotBase>-<n>`）由持有系统单元的进程起来时结清，只有一个进程时由它结清 |
| `runtime-context` | `@omne-harness/runtime-context-cordis` 的插件 | `runtimeContext` | `runtimeContextTrust`（受信） | 无 | `retention`（初值 64）；`replayCapacity`（初值 10000）；`supplyBoundMs`（初值 30000）；`settleBoundMs`（初值 1000）；`readCacheEntries`（初值 256，0 表示不缓存）；`diagnostics`（诊断级别）。初值由装配给 |
| `runtime-context-tenant-scope` | 一个行内插件，加载 `@omne-harness/runtime-context-cordis-contract` 的 `runtimeContextTenantBlocksPlugin` 与 `@omne-harness/static-scope-holder` 的 `./cordis` 插件 `tenantScopePlugin`：租户级作用域的登记面与持有者。登记面在 Runtime Context 不在时也在；持有者随 Runtime Context 来去 | `runtimeContextTenantBlocks`：登记面 `runtime-context.tenant-blocks`，拥有块的行贡献块声明与供值函数，要读的行贡献需要绑定，贡献方卸下就撤走；`runtimeContextTenantScope`：持有者，确保一个租户的作用域、签发读者、读；`listedWork`：应用自己定义的窄读口，答一个会话的工作在不在供给某项需要的清单里，读的人交会话与需要的名字，拿不到这个作用域的主体 | `runtimeContext` | 无 | 无 |
| `session-intake-budget` | 行体：加载 `@omne-harness/session-adapters` 的 `sessionIntakeSettingsPlugin`（会话自己带的一项按租户的设置「待处理输入的上限」），并向登记面贡献块 `session.intake-budget`，供值时经 `tenantIndependentSettings` 读这个租户此刻的值，读不到答依据不可用 | 无 | `runtimeContextTenantBlocks`、`tenantIndependentSettings` | 无 | 无 |
| `session-handoffs` | 行体：加载 `@omne-harness/session-adapters` 的 `sessionHandoffSettingsPlugin`（会话自己带的实验项「不限交接次数」，可配租户与一段对话两层），并答一条工作线至多交接几次（配置 `limit`），与此刻对它放没放开：经 `tenantIndependentSettings` 读租户那几层与它们的锁，不提交，再加上工作线日志里这段对话自己的那一层；读不出答不知道，取用的一方既不交接也不判失败。`session-ad04`、`agent-journal` 与 `session-ad03` 按调用现取 | `sessionHandoffLimit` | `tenantIndependentSettings` | 无 | 无 |
| `workspace-outside-files` | 行体：「工作区之外的文件」这项设置经 Runtime Context 供给的两头。向登记面贡献块 `workspace.outside-files`（工作区声明的独立设置在这个租户此刻的档），供值时经 `tenantIndependentSettings` 读，读不到答依据不可用；并提供读这一块的服务：以协调者类读者经租户这一层的作用域读，读不到时答原因，不答成任何一档。会话一步开始之前的动作（行 `session-ad03` 的工作区目标端口）算文件范围时问这个服务，不认识治理的设置服务 | `workspaceOutsideFiles` | `runtimeContextTenantBlocks`、`tenantIndependentSettings` | 无 | 无 |
| `session-observation` | `@omne-harness/session-observation` 的 `./cordis` 插件 `createSessionObservationPlugin` | `sessionObservation`：会话观察的领域面，登录的人以自己的主体对一条工作线建立观察，得到状态帧、快照与增量 | `session`（`caller: 'reader'`，只用日志读取面的 `begin`、`next`、`since`）、`modelStreamReferences`、`modelStreamObservation` | 无 | `policy`（刷新策略 `ObservationRefreshPolicy` 的部分字段）与 `locatePages`，都可省，省掉的取成员的默认初值（间隔 1000 ms、退避 1.5、次数 60、累计等待 30 分钟、取流等待 5 s、待流间隔 200 ms、待流窗口 30 s、翻页 4）；发行层不写。唤醒定位的种类集合是 `call.bound`、`run.started`、`run.terminal`，会话站位的 `session.model-selected`、`session.mode-changed`、`session.workspace-changed`、`session.archived`、`session.unarchived`，加本部署读历史的种类（运维者层 `LOCAL_HISTORY_KINDS`，与读历史同一个来源）；刷新策略取成员的默认初值。插件在树上只挂一个 `session-cordis-contract/committed` 监听者，按租户与工作线分发给各次观察。见[会话观察的 Cordis 页](../../../packages/session/SPEC.md#会话观察) |
| `dispatch` | 应用成员的派发组合：`@omne-harness/dispatch-local` 的 `./cordis` 插件 `createDispatchLocalPlugin`，一个提供者服务全部租户；每个租户的派发登记存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记派发的存储组合。本应用在这一行接上派发留的端口：资格（调用方是不是它所说的那个会话核验过的工作主体；派发的系统主体只许读）、Agent 定义的类型（读 `agentDefinitionCatalog`）、隔离副本（`workspace` 行的副本面）、挂着的工作区（`drb` 行）与许可预核（身份与授权）；会话端口与报告等待端口由 `dispatch-session`、`dispatch-tool` 两行挂上来，每次调用现取，没挂着时读答依据不可用、写不发生 | `dispatching`、`dispatchReconciling` | `storage`、`tenantDomainLookup`、`tenantDomains`、`tenantDomainScannerPrincipal`（受信；启动时与按间隔的对账以部署扫描主体枚举租户）、`dispatchPrincipal`（受信） | `tenantDomainRegistration`（受信；第一次要某个租户的派发时现取）；`agentDefinitionCatalog`；`composition`，行体承载，停止时先不接新的、等在途的各有结局，再停对账，不取消任何派发 | 策略 `policy`：同时开着的派发数上限与对账间隔，由运维层给，发行层不写数值；缺失或无效时这一行不启动 |
| `dispatch-session` | 行体：`@omne-harness/dispatch-session` 的 `createDispatchSessions`，派发认识会话的那一侧。向 `sessionInputSources` 登记三个来源（`dispatch.instruction`、`dispatch.report`、`dispatch.message`），把会话端口挂给 `dispatch` 行。建会话、读子会话起始输入的去向以派发的系统主体经调用方类 `intake` 调；报告与消息送给工作线，派发方此刻怎样也问它；读一个会话的工作快照与当前模式、取消一轮、读一轮的最终回复，以装配签发的该会话的工作主体经调用方类 `maintainer` 与 `reader` 调。建会话时照定义映射补齐定义固定的部分，并带上初始上下文的登记 | 无公开服务 | `session`、`sessionInputSources`、`definitionMappings`（受信）、`sessionModesInstallation`（受信）、`dispatchPrincipal`（受信） | 会话工作主体的签发口（经 Tool 共享状态的逐次读法）；`composition`，行体承载，停止时撤下会话端口与三个来源 | 无 |
| `dispatch-tool` | 行体：`@omne-harness/dispatch-tool` 的 `createReportBridge` 与 `createReportWaits`，派发认识 Tool 的那一侧。把报告等待的契约与桥登记到 Tool 的决定桥表上，把「交到了没有」的读挂给 `dispatch` 行。桥读派发登记用派发的系统主体；读一次调用的等待记录用该会话的工作主体。多工作进程时派发的那次调用在执行它的槽里：读它的等待与催它往下走都问每个槽，有这次调用的那个槽答；每个槽都说没有才算等待已关，有一个槽问不到答读不出，不当成已关；派发的系统主体用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签 | 无公开服务 | `dispatchPrincipal`（受信） | `toolCommands`、`toolInstanceHost`、`dispatching`、`dispatchReconciling`；会话工作主体的签发口；`composition`，行体承载，停止时撤下桥与读 | 无 |
| `schedule-session` | 行体：`@omne-harness/schedule-session` 的 `createNewSessionExecutor` 与 `createExistingSessionExecutor`，日程认识会话的那一侧。把两种执行方登记到 `scheduleExecutors` 的 `agent.new` 与 `agent.existing` 上，把承接者 `publication:session` 登记到 `scheduleCarriers` 上（交给 agent 的工作的交付物在作业会话的目标里，读 Job 详情读得到：作业成功时这一项发布成立，否则答没有最终成果可发布），这一行停了就撤下。带回传的作业建的会话是回传目标那条工作线的子会话（会话的带来源的创建），无人值守。它另给日程的两个入口挂上「新会话省略时取什么」的读：工具取调用所在会话的定义、此刻的模式与工作区，人的入口取发行缺省定义的模式；这一行没装着时两个入口都答依据不可用。建会话以日程的系统主体经调用方类 `intake` 调；看作业此刻怎样、请它停下，都问它的工作线；设、查、停一份工作的目的经 `scheduleAims` 上的那一项，以日程的系统主体，每次现取；没有它时分清部署没列与列了没起来 | 无公开服务 | `session`、`definitionMappings`、`scheduleExecutors`、`scheduleCarriers`、`sessionModesInstallation`（受信）、`schedulePrincipal`（受信） | 开始时登记，停止时撤下；在途的 Job 由日程照「不知道」认回 | 无 |
| `notification-session` | 行体：`@omne-harness/notification-session` 的 `sessionInputChannel`，通知认识会话的那一侧。向 `sessionInputSources` 登记来源 `notification.delivery`（收系统主体、受理即叫醒），往 `notification.channels` 放渠道「会话输入」（`session-input`，带锁）：一个投递单元成为它所属工作线的一条系统提醒输入，提交标识取单元的标识，所以一个单元在一条工作线上至多一条输入；输入的出处记着单元与它叫醒的一轮是第几层。送输入以通知的系统主体经 `session` 送给工作线。渠道另答「这个去处此刻忙不忙」：工作线有在跑的一轮、或「接着做」的那一轮还没开，就是忙，读不到答不知道；会话的提交事件里有一轮结束时，叫 `notificationChannels` 再看这个租户。两个强单元之间的最小间隔是这一行的配置。它不要求别的行：会话的输入来源点与通知的渠道点在时才登记，不在时闲着 | 无公开服务 | `notificationPrincipal`（受信）、`sessionWorkPrincipals`（受信） | `sessionInputSources`、`notificationChannels` 与 `dynamis` 在时登记，撤下时自己撤回；`session` 每次投递现取，取不到这次投递记未知。在途的投递各有结局后渠道才撤完，没送出的单元留在通知的存储里，回来后接着投 | `minIntervalMs` |
| `model-tools` | 行体：`@omne-harness/model-tools`，Model 认识 Tool 的那一侧。把工具 `Models` 交给工具的发行清单；把等待契约 `call-wait` 与它的桥登记到 Tool 的决定桥表上；经 `modelRuntime` 的接收登记，把结果接收方登记到 `model-tools` 的 consumer owner 下，登记随这一行撤除；这个 owner 声明为工作免守，已保存的证据由调用与结果版本派生，交给 Model 的证据核对；桥收到等待失效时，以由工具调用派生的操作取消这次 Model 调用。一次调用所在的会话取核过的会话工作主体所属的会话，不取模型给的值。读一次调用的等待记录用该会话的工作主体 | 无公开服务 | `modelRuntime`、`modelProfiles`、`modelRequestPreparation`、`modelDecisionPreparation`、`toolCommands`、`toolInstanceHost` | `modelResultSessions`；会话工作主体的签发口；`composition`，行体承载，停止时先撤接收方，再撤桥 | 无 |
| `model-tools-session` | 行体：`model-tools` 认识会话的那一侧，在应用装配里，不在 Model 组。向 `sessionInputSources` 登记来源 `model.results`（系统主体，按请求叫醒，过受理前处理），实现 `ModelResultSessions`：以 `model-tools` 的系统主体把输入送给发起调用的工作线，身份由来源、请求号与工作线派生，同一个请求号再送认回；会话说内容不合而拒收时，去掉媒体再送，仍拒收就只说它结束了，给过的内容都没收下就答内容被拒，并留一条警告写明是谁拦的；工作线已归档或当前会话已冻结答拒绝。行体装上 `model-tools` 的维护授予（只有送输入一项），停下时撤销 | 无公开服务 | `modelToolsPrincipal`（受信） | `session`、`sessionInputSources`（出现时登记）；`composition`，行体承载，停止时撤下来源与端口 | 无 |
| `tool-outcomes-session` | 行体：`tool-runtime` 送出迟到结局时认识会话的那一侧。向 `sessionInputSources` 登记来源 `tool.outcomes`（系统主体，按请求叫醒），实现 `TellLateOutcome`：经 `Tools` 转发的调用在父调用答了「还没结束」之后才收场时，以 `tool-outcomes` 的系统主体把结局送给那条工作线，同一个请求号再送认回；会话说内容不合而拒收时，去掉媒体再送，仍拒收就只说它结束了，每次都写明怎样读回原结果；工作线已归档或当前会话已冻结时没有人要告诉，结果照常存着。行体装上 `tool-outcomes` 的维护授予（只有送输入一项），停下时撤销；这一行不在时父调用不承诺结局会自己回来 | 无公开服务 | `toolOutcomesPrincipal`（受信） | `session`、`sessionInputSources`（出现时登记）；`composition`，行体承载，停止时撤下来源与端口 | 无 |
| `system-extensions` | 应用成员的行：受信系统扩展的登记点，配置里写这个发行声明了哪几份贡献。Agent 宿主每次经过开始时来读成员：声明了却不在的贡献算依据不可用，不当作没有成员；同一个位置上的几份，先问配置里声明的，再问官方 Plugin 带来的，最后问配置里写明放最后的，「收尾之前」是先告诉它文件被别人改了，再由目标判做没做完，末了再看一眼有没有别人的改动；没有这一行的装配没有系统来源。成员的实现也从这里解析，按记录里的声明与精确采用找回它的贡献 | `harnessSystemExtensions` | 无 | 无 | 无 |
| `session-others-changed` | 应用成员的行：会话知道别人改了它碰过的文件的那一侧。Agent 宿主在每一步取输入之前问它，它向工作区问别人改了什么，有就受理成会话的一条提醒；另把「收尾之前」的两次询问（最先一次、最后一次）登记到 `harnessSystemExtensions`。先核会话此刻挂着的实例与读的范围，再照它自己的文件工具那样问读的关口；最多等「每一步之前看一眼工作区」那项设置写的几秒 | `sessionOthersChanged` | `harnessSystemExtensions` | 会话、工作区的改动记录、`sessionWorkingDirectory`（受信）、`sessionFileReading` 与设置：每次询问现取，不在时答没问到，这一步照常往下 | 无；没有生命周期，随插件的作用域登记与撤下 |
| `workspace-copies` | 应用成员的行：会话与派发认识副本的那一侧。把「收尾之前」的合入登记到 `harnessSystemExtensions`（`workspace-landing`，排在官方目标查验之前）；Agent 宿主每起一步之前问它，把还没等到结局的合入叫走；向 `sessionInputSources` 登记来源 `workspace.landing`，向 `session.context-blocks` 登记块 `session.workspace-copy`；把隔离副本与许可预核两个端口挂给 `dispatch` 行，把副本的在用与许可两问挂给 `workspace` 行；承载系统作业 `workspace-landing`，只有持有系统单元的进程做合入与清理。会话的工作快照与工作目录以装配签发的该会话的工作主体读 | `sessionCopies` | `workspaceCopies`、`harnessSystemExtensions`、`workspacePrincipal`（受信） | 会话、`sessionInputSources`、`session.context-blocks`、`sessionWorkingDirectory`（受信）、`sessionActionStanding`、`workspaceInstances`、`workspaceContents`、`telemetry` 与 locality：每次现取，不在时答没问到，合入照旧等着；`composition`，行体承载，停止时撤下各端口与作业 | 无 |
| `canvas` | 应用成员的画布组合：`@omne-harness/canvas-local` 的 `./cordis` 插件 `createCanvasLocalPlugin`，一个提供者服务全部租户；每个租户的画布存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记画布的存储组合，摘要从存储目录现算。提供者的服务声明服务端的点 `canvas.kinds`，`kinds` 每次从登记表现读。本应用在这一行接上画布留的两个端口：权威对为这个租户行事的主体一律放行（主体已由接入行或工具绑定核过）；是谁做的，没有工具调用的是人，有工具调用的是那次调用所在会话的 agent，经在途调用登记表取得，取不到答取不到。行体往 `canvas.kinds` 放画布自己的种类 `canvas.app`，不带 `admit`。每次改了摆法的提交之后，提供者经 `canvasChanges` 告诉这个租户的观察者 | `canvas`、`canvasChanges`、`canvasPileEvents` | `storage`、`dynamis`、`tenantDomainLookup`（受信） | `tenantDomainRegistration`（受信；第一次要某个租户的画布时现取）；`composition`，行体承载，停止时撤下服务与种类，不删事实 | 策略 `policy`：纸的宽、高与网格的步长，摆着的、拿走了的与一批的上限，大小的上下限，缺省占地，`admit` 的时限；由运维层给，发行层不写数值；缺失或无效时这一行不启动 |
| `session-canvas` | 应用成员的一行：往画布的 `canvas.kinds` 上放种类 `session.session` 的声明（叫法、一句这一类是什么、一句「标识就是工作线的标识」），不带 `admit`：会话没有要先持有的东西，读不读得到由画法在画的时候问。声明是放在本行作用域上的效应，本行卸下就撤下，已经摆着的会话不动。去掉这一行，画布照常，纸上不能再摆会话 | 无 | `dynamis`、`canvas` | 无 | 无 |
| `media-canvas` | 应用成员的一行：往画布的 `canvas.kinds` 上放种类 `media.object` 的声明（叫法、一句这一类是什么、一句标识怎样写：内容引用经 `@omne-harness/media-protocol` 的 `referenceText` 写成的规范 JSON），带 `admit`。`admit` 用 `readReferenceText` 读回标识，以画布交来的持有方引用（持有方 `{ owner: 'canvas', work: 画布给的持有方文本, position: 标识, purpose: 'placement' }`）为行事的租户经媒体的 `custody.hold` 持有这个对象，持有了答接受。标识读不懂、对象不存在、不是这个租户的、删除中都答同一个拒绝；`media` 取不到答依据不可用；持有的结果不知道答不知道；持有抛出时原样抛出，画布答依据不可用。同一个持有方再问一次由媒体认回。从纸上拿走不解除持有。声明是放在本行作用域上的效应，本行卸下时先不接新的 `place`，在途的 `admit` 各有结局后才撤下，已经摆着的媒体项不动。去掉这一行，画布照常，纸上不能再摆媒体对象 | 无 | `dynamis`、`canvas` | `media`（每次 `admit` 现取） | 无 |
| `drb` | 应用成员的 DRB 组合：`@omne-harness/drb-local` 的 `./cordis` 插件 `createDrbLocalPlugin`，一个提供者服务全部租户；每个租户的 DRB 存在这个租户自己的事务域里（`tenantDomainLookup` 查，未登记时经 `tenantDomainRegistration` 先登记），第一次问到时在那里登记 DRB 的存储组合，组合版本是 `harness-drb/` 加清单摘要的前 16 位，摘要从存储目录现算。提供者的服务声明服务端的点 `drb.resources`，按发问的租户在租户层读；四个端口由别的行 `attach`，每次用到时现取，没接上时用到它的操作答依据不可用。时钟取运行的时钟。它重跑才换：`drbChanges` 持有订阅者。它自己维护 DRB，一个租户只有一份：经 `locality` 登记租户作业 `drb-maintenance`，本进程持有某租户单元时对该租户做一遍闲置检查与收尾重试；之后这个租户只在 `drbChanges`、`drb-cordis-contract/users-changed`、别的进程提交了这个租户的域（`locality` 的信号）或上一遍答的时刻把它叫起时再做，放手之后不再做。不持有的租户只做一件：本进程里它的一个使用者忙起来，隔一个间隔做一遍闲置表。谁用哪份 DRB 的对账与一个租户的订阅、退订也只在持有者上做：别的进程把它们连同主体交给持有者，主体用受信 `principalVerifier` 核过、到那边用受信 `principalIssuer` 重签（`drb.held`） | `drb`、`drbResources`、`drbPorts`、`drbChanges` | `storage`、`dynamis`、`tenantDomainLookup`（受信） | `tenantDomainRegistration`（受信；第一次要某个租户的 DRB 时现取）；`locality` 在时才起维护的循环，撤下时随作用域停掉；`composition`，行体承载，停止时先不接新的、等在途的各有结局，再撤下服务，不删事实 | `kindTimeoutMs`：一次问资源种类的上界，由运维层给，发行层不写数值；缺失或无效时这一行不启动。`retryMs`：维护的一遍留下东西时隔多久再来，缺省 5 分钟 |
| `drb-session` | 行体：DRB 认识会话的那一侧。在 `drbPorts` 在时接上使用者端口：以 DRB 的系统主体经调用方类 `reader` 列这个租户没归档的工作线，再以每条工作线当前会话的协调者主体经调用方类 `coordinator` 读它的工作快照，答此刻选了这份 DRB 的工作线与各自从什么时候起闲着（有在跑的一轮或待受理的输入时不闲，否则取最近一次活动的时刻）；代价按这个租户没归档的工作线数线性。`selected` 读一条工作线此刻选着什么；`select` 按请求键与预期的选择请一条工作线换选，对不上就答选择已经变了；读此刻的选择与换选都交给持有这条工作线的进程做，换选落了盘才答成了。工作线此刻带着哪几枚只读标记，也由那个进程按步前动作的同一算法现算（`sessionWorkingDirectory`，受信）。`drbChanges` 在时订阅它：一份 DRB 的成员变了，就给选着它或它外层的每条工作线记一条「挂着的变了」；漏了的由 `session-ad03` 在下一步开始之前补上。会话的 DRB 目标端口由本行目录下的 `targets.ts` 给出，`session-access` 与 `session-ad03` 每次调用经它现取 `drb`：核验答这份 DRB 属于这个租户而且在用、不存在或别的租户的、已释放；步前答成员按次序给的根与合起来的文件范围，没答出的成员写明是哪一样、为什么，只少它；整份 DRB 读不出才答依据不可用。`scheduleCarriers` 在时在 `schedule.carriers` 放归档承接者 `archive:drb`：经 `scheduleJobs` 读 Job 详情得到正式成果，以安排作者（人）的名义经 `drb` 的 `do` 把一期成果写进目标成员，调用走与人的直接操作同一条租户内顶层调用的路；作者是 agent 时受阻 | 无公开服务 | `drbPrincipal`（受信） | `drbPorts` 在时接上，撤下时自己撤回；`scheduleCarriers` 在时放归档承接者，撤下时随之收回；`session`、`sessionWorkPrincipals`（受信）每次读现取，取不到答依据不可用 | 无 |
| `drb-resources` | 行体：DRB 的七种资源种类，各在它要问的服务在时往 `drb.resources` 放一项，那个服务走了就撤回。`workspace`（`@omne-harness/workspace-drb`）：核验经 `workspaceInstances`，文件范围按「工作区之外的文件」现算；成员的子目录的真实路径不在实例目录的真实路径之下（例如指到外面的符号链接）时，这样成员答读不到并写明原因，不给会话越出实例的根。`asset`（`@omne-harness/assets-drb`）：描述经 `assetManagement`。`canvas.pile`（`@omne-harness/canvas-drb`）：看一叠经 `canvas`，变化来源是 `canvas-notification` 的 `canvas.piles`。`mcp.endpoint`（`@omne-harness/mcp-drb`）：一个接入点经 `mcpMemberLook` 现问，工具条目是 `mcp__<名字>`，变化来源是 `mcp-notification` 给这个接入点的来源；事件到不到读 `mcpEventTroubles`（不在时不说观察的状态）；清单是没有连接时取的，就答此刻够不着并带清单取得的时刻；发问者不是会话的 agent 时不看「程序调用」设置；醒来时以发问者的名义把清单再取一遍。`dispatch.agent`（`@omne-harness/dispatch-drb`）：看得到哪些定义经 `agentDefinitionCatalog` 不带一轮现问。`schedule`（`@omne-harness/schedule-drb`）：一份安排经 `scheduleQueries` 以发问者的名义现读，会话的 agent 按它的工作主体认，否则按代租户行事的人认。`media.object`（`@omne-harness/media-drb`）：一份媒体对象经 `media` 的保管按发问者的租户现读。能订的三种（画布的一叠、派发、日程）把各自来源的事件类型名交给种类，名字取自各来源的声明 | 无公开服务 | 无 | `dynamis` 与 `workspaceInstances`、`assetManagement`、`canvas`、`mcpMemberLook`、`agentDefinitionCatalog`、`scheduleQueries`、`media` 各自在时登记；`workspaceOutsideFiles` 每次现取 | 无 |
| `drb-notification` | 行体：DRB 作为通知的来源 `drb.drbs`。登记三类事件：经它做的操作、成员的生命周期变了、已释放（关闭类，缺省强）；范围是一份 DRB，准入读它此刻的生命周期（醒着、睡着答开着，已释放、已删除、找不到答关了，读不出答依据不可用）。接上 DRB 的订阅端口：工作线为自己的 agent 订一份 DRB 或退订，来源撤一条工作线在几份上的订阅，读一份的订阅者。发件箱的待办由持有这个租户的租户单元的那个进程取（租户作业 `drb-outbox`）：它持有这个租户的那一刻取一次，本进程的 DRB 每次提交之后取一次，别的进程提交了这个租户的域之后（凭存储的提交通告，一阵提交只取一次）再取一次；别的进程不取。取到的待办里，「来源已关」交通知关闭这个范围，成员的生命周期与经它的操作交发送，通知接下了才标已交，没接下的留到下次。通知或 DRB 不在时 DRB 照常工作，待办留着。 | 无 | 无 | 无（`notificationSources`、`notificationSending`、`notificationSubscriptions`、`drb`、`drbPorts`、`drbChanges`、`locality` 都出现时登记） | 无 |
| `live` | 行体：一台设备对一通通话的接入。`@omne-harness/live` 的接听登记（`LegRegistry`），期限与留存取本行配置；`@omne-harness/live-adapters` 的两个提供者把它接到 Cordis：`liveLegs` 是设备这一侧（交 offer、认回、离开、订阅一份接听），`modelLiveHandshake` 是 Model 声明的握手端口，本进程找不到这份接听时，经单元之间的问答问所接会话的持有者，问不到答依据不可用。`sessionInputSources` 在时登记通话两边转话的六个来源。交 offer 成立之后，本行以交 offer 的那次登录（`createAccessIdentity` 的 `resume`，再经 `session-access` 的 `principalFacts` 得出成员）核这个人与这个会话能不能通话：以 `session-access` 的同一个读选环（`loops.ts` 的 `loopSelections`）取会话的 Agent 定义，以同一个判定（`loopTargets`）核 `live`；不合与判不出时怎样归 [Live 的规格](../../../packages/live/SPEC.md#建前台)。合了就以 Live 的系统主体经调用方类 `intake` 建前台，标识由接听号派生。本行另给 `agent-host` 行「所接的一方」与「开场视图」（服务 `liveFront`），在 `session.context-blocks` 上放块 `live.call`，通话接上时跟读所接的会话。本行另声明拓展点 `live.intake-sources`（按租户的作用域读）：一通通话接上时现取这个租户的输入来源，按交 offer 的选择或各项的缺省启动，接听结束时停下；每一项拿到按下通话的成员与他在这个租户里的主体（以交 offer 的那次登录，同上换出），租户 Plugin 的来源以这个主体被调、口按它打开，换不出时这一项不启动；条目以 Live 的系统主体经调用方类 `intake` 交成来源 `live.intake` 的输入（经受理前的处理，持有原件），一项停下的说明交成来源 `live.note` 的输入（对人可见、对模型不可见，不叫醒）；`liveLegs` 另给读来源清单与通话中开关一项。行体装上 Live 的维护授予（送输入、建前台两项），停下时撤销。停止时未结束的接听各以活体丢失结束，它们的来源随之停下 | `liveLegs`、`modelLiveHandshake`、`liveFront` | `principalIssuer`、`principalVerifier`、`livePrincipal`、`definitionMappings`、`sessionModesInstallation`、`sessionWorkingDirectory`（受信）；`dynamis`、`locality` | `session`、`sessionInputSources`（出现时登记六个来源）每次现取；`agentAdoptions`、`modelProfiles`、资产的读经上面两个判定现取；`composition`，行体承载，换实现时重跑 | `expiryMs`：备好的接听等调用来取的期限，缺省 `LEG_EXPIRY_MS`（30000）；`endedRetentionMs`：结束的接听留多久，缺省 `ENDED_LEG_RETENTION_MS`（30000）；`intakeStartMs`：一项来源启动的时限，缺省 `INTAKE_START_MS`（10000）；`intakeIntervalMs`：一项来源两条条目之间至少隔多久，缺省 `INTAKE_INTERVAL_MS`（2000），超过的丢弃并计数；四项都可缺，发行层不写数值 |
| `server-entry` | `@omne-harness/server-entry` 的插件入口拿到「租户的范围」（资产的 `scopeOfLayer`）：整个部署这一层没挂、调用者为一个租户签发了主体时，在这个租户的范围里再问一次。 | 入口：监听、管道、登记表与观察中枢，不认识任何领域；`accessRegistry`（成员 `./cordis` 的 `AccessRegistryProvider`，装在本行作用域里：领域的接入插件经它挂协议，入口用同一个登记表；各 `*-access` 行 `inject` 它）；`protocolCalls`（成员 `./cordis` 的 `ProtocolCallsProvider`）：把口的调用者封成调用者凭条，凭凭条在进程内做一次协议操作，契约名 `protocolCalls/2`，对外部行公开，规则归[接入层的凭据调用](../../../packages/access/SPEC.md#凭据调用)；封与拆是身份的 `createCallerTokens`，用受信 `principalVerifier` 核主体，钥匙是 `callerTokenKeyFile` 指的文件。一份协议是 `dynamis` 行的登记表上点 `access.protocols` 的一个条目，接入插件就绪时出现、离开时先撤下再取走。新地址的身份端口是身份的 `createAccessIdentity`，本行用按调用读的 `identityOperations`、`identityGovernance` 与受信 `principalIssuer` 构造 | `principalIssuer`（受信）、`principalVerifier`（受信，封调用者凭条前核主体）、`telemetry`（管道诊断经它发出，`system` 作用域）、`dynamis`、`storageSync` | `identityOperations`；`identityGovernance`（受信，新地址身份端口的认出、复核与成功业务访问的报告；服务缺席时答 `basis-unavailable`，不抛出）。两项与 `identity` 行同一份记录 | `listenPort`（初值 8787）；`maxBodyBytes.small`（初值 16384）；`maxBodyBytes.input`（初值 1048576）；`maxInFlightRequests`（初值 64）；`heartbeatIntervalMs`（初值 15000）；`jsonBudgets`；`observation.perLogin`、`observation.perInstance`；`callerTokenKeyFile`（绝对路径，可选；不给时调用者凭条答依据不可用） |
| `identity-access` | `@omne-harness/identity-access` 的 `./cordis` 插件 `identityAccessPlugin` | 无服务；把 `identity/v1` 挂上 `accessRegistry`，新地址由此开放身份的六个操作（装这一行就是开放这个协议，卸下这一行协议随之撤下） | `accessRegistry` | `identityOperations`；`identityGovernance`（受信）。两项每次调用现取，缺席时调用答 `basis-unavailable`，协议不撤 | 无 |
| `session-access` | `@omne-harness/session-access` 的 `./cordis` 插件 `createSessionAccessPlugin`：`session/v2` 的接入插件。装上这一行，新地址才开放 `session/v2` | 无。插件把 `session/v2` 的贡献（它的全部操作与观察 `observe-session`、`observe-sessions`）挂上 `accessRegistry`；子插件在 `sessionInputSources` 在场时登记来源 `session.member`；另一个子插件在 `commandEntrySources` 在场时登记会话的命令来源 `session-commands`（`session-adapters` 的 `createSessionCommandSource`，官方），命令经 `accessCalls` 用发话人的登录去做会话协议的原操作 | `accessRegistry`；`principalIssuer`（受信，本行用它与按调用读的 `identityOperations`、`tenantStanding`（受信）构造身份的 `createAccessIdentity` 与 `createMemberActing`，为目标租户换主体只经后者；资格读口缺席时换不出，调用答 `basis-unavailable`）、`storageSync` | `session`（`caller: 'intake'` 取管理与工作面，`'reader'` 取历史面）；`sessionObservation`；`sessionSearch`（搜历史；缺席时 `search-history` 答 `basis-unavailable`；租户打开了读一遍再排时，前若干条的片段以工作主体交给模型行排序，答不出就照原次序）；`definitionMappings`（受信；不给定义名的「建会话」用它答的缺省定义，没有时这样的调用答 `invalid`）；读与改权限处理模式按调用读 `sessionModesInstallation`（受信），当前值与权限修订按 `session.modes` 发布物的同一算法现算。选 DRB 时按调用现取 `drb` 核验（`drb-session` 行目录下的 `targets.ts`；不在时答 `basis-unavailable`）。读一条调用记录时按调用现取 `sessionKeptValues`（`agent-journal` 行交出）读记录引用的两块，不在时答 `basis-unavailable`。读工作区选择按调用以 `caller: 'coordinator'` 读工作快照（`intake` 不能读工作），目录与状态按调用读 `sessionWorkingDirectory`（受信），按步前动作的同一算法现算。换型号时按调用读 `modelProfiles` 与 `sessionWorkPrincipals`（受信）：这次调用的登录已核过可以对这个会话行事，本行再以这个会话的协调者主体读它的模型视图，算出这段历史的原生要求交给档案求值，型号盖不住时把挡路的块带回；模型视图读不到时答 `basis-unavailable`，不当成空历史放行。任一项缺席时，需要它的调用答 `basis-unavailable`，协议不撤下 | `maxPageBytes`（初值 1048576）；`historyKinds`（初值运维者层 `LOCAL_HISTORY_KINDS`） |
| `assets-access` | `@omne-harness/assets-access` 的 `./cordis` 插件 `createAssetsAccessPlugin`：`assets/v1` 的接入插件。装上这一行，新地址才开放 `assets/v1` | 无。插件把 `assets/v1` 的贡献（设置的 4 个操作与列出类别）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，本行用它与按调用读的 `identityOperations`、`tenantStanding`（受信）构造身份的 `createAccessIdentity` 与 `createMemberActing`，为目标租户换主体只经后者；资格读口缺席时换不出，调用答 `basis-unavailable`） | `settingsSecretItems`（受信，[秘密设置项](#settings-secret-items)）与 `tenantSettings`（[租户层设置读写面](#tenant-settings)），本行并成一个设置端口。需要问到的那一个缺席时调用答 `basis-unavailable`，协议不撤下；`assetCategories`，列出类别时取它的只读面，缺席时答 `basis-unavailable` | 无 |
| `human-intervention-access` | `@omne-harness/human-intervention-access` 的 `./cordis` 插件 `createHitlAccessPlugin`：`human-intervention/v3` 的接入插件。装上这一行，新地址才开放 `human-intervention/v3` | 无。插件把 `human-intervention/v3` 的贡献（列卡、读卡、提交答复、认回提交、提交表单、认回表单提交 6 个操作与观察 `observe-cards`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，本行用它与按调用读的 `identityOperations`、`tenantStanding`（受信）构造身份的 `createAccessIdentity` 与 `createMemberActing`，只经后者核对登录可为目标租户行事；资格读口缺席时核不出，调用与建立观察答 `basis-unavailable`；入口主体经 `createHitlEntryPrincipals` 签发） | HITL 入口面（读、提交答复、提交表单三个面）与卡有变化的信号（都取自工具人工介入宿主的 `holder`）。取不到时调用与建立观察答 `basis-unavailable`，协议不撤下 | `locationRef`：HITL 位置引用，缺省为 HITL 宿主的位置 |
| `session-diagnostics-access` | `@omne-harness/session-diagnostics-access` 的 `./cordis` 插件 `createSessionDiagnosticsAccessPlugin`：`session-diagnostics/v4` 的接入插件。装上这一行，新地址才开放 `session-diagnostics/v4` | 无。插件把 `session-diagnostics/v4` 的贡献（读会话诊断页 1 个操作）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，本行用它与按调用读的 `identityOperations`、`tenantStanding`（受信）构造身份的 `createAccessIdentity` 与 `createMemberActing`，把登录换成为目标租户行事的主体只经后者；资格读口缺席时换不出，调用答 `basis-unavailable`） | 会话的读者面（`session`，调用者 `reader`，Run 的收尾也从这里读）；`modelRuntime`、`modelDiagnostics`、`modelDispatchFacts`（每次派发的推理强度）、`toolRuntime`、`sessionAdoptedRequests` 五个只读来源。取不到时调用答 `basis-unavailable`，协议不撤下 | `maxPageBytes`：一页的字节上限，缺省 1048576；`diagnosticsKinds`、`maxRuns`、`maxCallsPerRun`：投影的范围，三项一起给或都不给 |
| `slash-command-access` | `@omne-harness/slash-command-access` 的 `./cordis` 插件 `createSlashCommandAccessPlugin`：`slash-command/1` 的接入插件。读清单只答公开的一半；观察只说「可能变了」 | 无。插件把 `slash-command/1` 的贡献（操作 `read-catalog` 与观察 `observe-catalog`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，与 `tenantStanding`（受信）构造 `createMemberActing`） | `commandCatalog`、`commandEntrySources`；`session`（`caller: 'intake'`，以登录换出的主体读这个会话的待处理一条，会话拒绝就答 `denied`）。任一项缺席时答 `basis-unavailable` | 无 |
| `mcp-access` | `@omne-harness/mcp-access` 的 `./cordis` 插件 `createMcpAccessPlugin`：`mcp/v1` 的接入插件。装上这一行，新地址才开放 `mcp/v1` | 无。插件把 `mcp/v1` 的贡献（列接入点、读一个接入点、刷新动作清单、连接与断开、列事件类型、订阅、退订与读收到的事件 9 个操作，与观察 `observe-endpoints`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `session-diagnostics-access`：经 `createMemberActing` 把登录换成为目标租户行事的主体） | `mcpAdoptionView`、`mcpEndpointStatus`、`mcpActionDiscovery`、`mcpEndpointConnect`、`mcpEventSubscriptions`，按调用读。取不到时调用答 `basis-unavailable`，协议不撤下；多工作进程时每个进程有自己的连接，读一个接入点的连接状态问每个进程，取最差的那个（丢失、降级、准备中、就绪、没有，依次变好），有一个进程问不到就答不知道，读者的主体用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签；订阅者是登录为之行事的那个人，按 MCP 的主体键取名 | `refresh.connectBoundMs`：刷新时等连接的毫秒数，发行配置写 10000 |
| `calendar-access` | `@omne-harness/calendar-access` 的 `./cordis` 插件 `createCalendarAccessPlugin`：`calendar/v1` 的接入插件。装上这一行，新地址才开放 `calendar/v1` | 无。插件把 `calendar/v1` 的贡献（列日历、读生效环境、读供应健康、答日期问题 4 个操作）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `session-diagnostics-access`：经 `createMemberActing` 把登录换成为目标租户行事的主体） | `calendarQuery`、`calendarCalculator`。取不到时调用答 `basis-unavailable`，协议不撤下 | 无 |
| `schedule-access` | `@omne-harness/schedule-access` 的 `./cordis` 插件 `createScheduleAccessPlugin`：`schedule/v3` 的接入插件。装上这一行，新地址才开放 `schedule/v3` | 无。插件把 `schedule/v3` 的贡献（列、读、修订历史、视图、预览、建与认回、管理与认回 9 个操作）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `scheduleCommands`、`scheduleQueries`；`definitionMappings`（受信；只读新会话的缺省定义名）。取不到时调用答 `basis-unavailable`，协议不撤下 | 无 |
| `notification-access` | `@omne-harness/notification-access` 的 `./cordis` 插件 `createNotificationAccessPlugin`：`notification/v2` 的接入插件。装上这一行，新地址才开放 `notification/v2`。登录能为租户行事时，行事者是这个租户的 owner | 无。插件把 `notification/v2` 的贡献（以一个来源发送与查一次发送，收件、订阅与节拍、去处、目录共 21 个操作，一条观察）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | 通知的五个服务面与 `notificationChanges`。服务面取不到时调用答 `basis-unavailable`，协议不撤下；变化源取不到时观察以不可用结束 | 无 |
| `drb-access` | `@omne-harness/drb-access` 的 `./cordis` 插件 `createDrbAccessPlugin`：`drbs/v2` 的接入插件。装上这一行，新地址才开放 `drbs/v2`。登录能为租户行事时，DRB 以这个主体发问，经手记录写这个租户的账号 | 无。插件把 `drbs/v2` 的贡献挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `drb` 与 `drbChanges` 每次现取，不在时调用答 `basis-unavailable` | 无 |
| `live-access` | `@omne-harness/live-access` 的 `./cordis` 插件 `createLiveAccessPlugin`：`live/v1` 的接入插件。装上这一行，新地址才开放 `live/v1`：设备交 offer、认回、离开、看一份接听。登录能为租户行事时，Live 拿 `session-access` 的 `principalFacts` 从这个主体读出的登录比较是不是同一次登录。撤下时，经它开出、还没结束的接听各以活体丢失结束 | 无。插件把 `live/v1` 的贡献挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `liveLegs` 每次现取，不在时调用答 `basis-unavailable`，观察不建立 | 无 |
| `media-access` | `@omne-harness/media-access` 的 `./cordis` 插件 `createMediaAccessPlugin`：`media/v1` 的接入插件。装上这一行，新地址才开放 `media/v1` | 无。插件把 `media/v1` 的贡献（开始上传、追加分片、提交上传、认回上传、分页读字节、描述一份媒体（带预处理的现状）、触发预处理共 7 个操作；观察一份媒体的预处理，帧只说变了）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `media`。不在时每个操作答依据不可用，协议不撤下 | 无 |
| `workspace-access` | `@omne-harness/workspace-access` 的 `./cordis` 插件 `createWorkspaceAccessPlugin`：`workspace/v1` 的接入插件。装上这一行，新地址才开放 `workspace/v1`。登录能为租户行事时，行事的主体是这个租户的成员主体 | 无。插件把 `workspace/v1` 的贡献（登记与查一次登记，列出，查看；内容操作；约定的声明与归属；隔离副本的操作；一条「可能变了」的观察）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | 工作区的治理面、目录面、内容面、约定面与副本面。服务面取不到时调用答 `basis-unavailable`，协议不撤下 | 无 |
| `tool-access` | `@omne-harness/tool-access` 的 `./cordis` 插件 `createToolAccessPlugin`：`tool/v1` 的接入插件。装上这一行，新地址才开放 `tool/v1` | 无。插件把 `tool/v1` 的贡献（按调用引用读一次调用与读结果 2 个操作、观察 `observe-call`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，本行用它与按调用读的 `identityOperations`、`tenantStanding`（受信）构造身份的 `createMemberActing`，把登录换成为目标租户行事的主体；资格读口缺席时换不出，调用答 `basis-unavailable`） | `toolRuntime` 的查询、实例与观察。取不到时调用答 `basis-unavailable`，协议不撤下。多工作进程时一次调用的记录与实时流在执行它的槽里：读调用、读结果与输出、列子调用按槽找（一个槽拒绝或答没受理就问下一个，每个槽都这样答才照本槽的答复），观察在有这条流的槽上开；读者的主体用受信 `principalVerifier` 核过、只送描述，到那边用受信 `principalIssuer` 重签 | 无 |
| `model-access` | `@omne-harness/model-access` 的 `./cordis` 插件 `createModelAccessPlugin`：`model/v1` 的接入插件。装上这一行，新地址才开放 `model/v1` | 无。插件把 `model/v1` 的贡献（列出模型 1 个操作）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `session-diagnostics-access`：经 `createMemberActing` 把登录换成为目标租户行事的主体） | `modelProfiles`。取不到时调用答 `basis-unavailable`，协议不撤下。列模型带会话时按调用读 `session`（`caller: 'reader'` 取历史面）与 `sessionWorkPrincipals`（受信）：这次调用的登录已核过可以为目标租户行事，本行以这个会话的协调者主体读它的模型视图，用 `session-access` 换型号的同一个要求判可不可选并带回挡路的块；模型视图读不到时答 `basis-unavailable`，不当成空历史放行 | 无 |
| `usage-access` | `@omne-harness/usage-access` 的 `./cordis` 插件 `createUsageAccessPlugin`：`usage/v1` 的接入插件。装上这一行，新地址才开放 `usage/v1` | 无。插件把 `usage/v1` 的贡献（统计、逐笔记录、上下文占比 3 个读操作）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `session-diagnostics-access`：经 `createMemberActing` 把登录换成为目标租户行事的主体） | `usage`。取不到时调用答 `basis-unavailable`，协议不撤下 | 无 |
| `canvas-access` | `@omne-harness/canvas-access` 的 `./cordis` 插件 `createCanvasAccessPlugin`：`canvas/v1` 的接入插件。装上这一行，新地址才开放 `canvas/v1`。登录能为租户行事时，行事的是这个租户的人，上下文不带工具调用 | 无。插件把 `canvas/v1` 的贡献（读画布、读拿走了的、读种类 3 个读操作，摆上、一批改动、拿走、叠成一叠、散开、锁上与解开 6 个写操作，一条观察 `observe-changes`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `canvas` 与 `canvasChanges`。`canvas` 取不到时调用答 `basis-unavailable`，协议不撤下；变化源取不到时观察答 `basis-unavailable`，源撤下时观察以不可用结束 | 无 |
| `browser-access` | `@omne-harness/browser-access` 的 `./cordis` 插件 `createBrowserAccessPlugin`：`browser/v2` 的接入插件。装上这一行，新地址才开放 `browser/v2`。登录能为租户行事时，行事的是这个租户的人。本行另装上插队与送输入两项用途的授予，在 `sessionInputSources` 在时登记来源 `browser.person`（浏览器的系统主体，按请求叫醒），并把「没人动到时交回」的收场交给 `execution-host` 的浏览器：有卡时以协调者主体停下那次等人的调用，没卡时送一条系统消息 | 无。插件把 `browser/v2` 的贡献（标签的列出与读一个、打开、关掉、接管、锁住、解锁、交还、一批输入、交文件与作答，记住的账号与登录状态的读写，观察 `observe-browser` 与 `observe-tab`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`）；`browserPrincipal`（受信） | `execution-host` 的浏览器座位口、按租户的变化与一页的画面；`session` 的工作快照（取工作线此刻的作用域与正在跑的一轮）与目录（分出哪些页是派出去的会话开的）；按调用方类 `intake` 送输入与插队、`coordinator` 停一次调用，都在持有那个会话的进程做；`accessCalls`（交还时以按下的人的登录答那张卡）；受信 `sessionWorkPrincipals`；租户的浏览器设置；受信 `settingsSecretCustody`（记住的账号，部署没有浏览器时清除共用的登录状态）。座位口或保管取不到时调用答 `basis-unavailable`，协议不撤下；变化取不到时观察答 `basis-unavailable` | 无 |
| `computer-access` | `@omne-harness/computer-access` 的 `./cordis` 插件 `createComputerAccessPlugin`：`computer/v1` 的接入插件。装上这一行，新地址才开放 `computer/v1`。登录能为租户行事时，行事的是这个租户的人。本行另装上插队与送输入两项用途的授予，在 `sessionInputSources` 在时登记来源 `computer.person`（桌面的系统主体，按请求叫醒），并把两个口交给 `execution-host` 的桌面持有者：把人做了什么告诉会话，满时限没人动时关掉那张卡 | 无。插件把 `computer/v1` 的贡献（读不许碰的应用的名单从哪来、能加哪些；一个会话的窗口的列出、接管、交还、锁住与解锁，锁住与解锁一个应用；观察 `observe-desktop` 与 `observe-window`）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`）；`computerPrincipal`（受信） | `execution-host` 的桌面持有者口，每次现取；`session` 的工作快照与目录（分出哪些窗口是这个会话的、哪些是派出去的会话的）；按调用方类 `intake` 送输入与插队、`coordinator` 停一次调用；`accessCalls`（交还时以按下的人的登录答那张卡）；受信 `sessionWorkPrincipals`；租户给工具 `Computer` 的设置。没有配置桌面助手、持有者不答时答 `basis-unavailable`，协议不撤下；桌面归别的租户、锁着屏、名单或禁止读不出时答 `conflict`，写明是哪一种 | 无 |
| `agent-access` | `@omne-harness/agent-access` 的 `./cordis` 插件 `createAgentAccessPlugin`：`agent/v1` 的接入插件。装上这一行，新地址才开放 `agent/v1`。读的是登录核过能为之行事的那个租户眼中胜出的定义；出处、运行时与摘要由本行的适配从定义映射表拼出，插件不认识它。一个会话的环由本行拼出：从会话的工作快照找到开着的执行，读执行记录的头得到钉住的环图与最近挂上的实例，再以这次登录换来的主体连接那个实例、读它的站位流 | 无。插件把 `agent/v1` 的贡献（读一份定义、读一个会话的环 2 个读操作；观察一个会话的环 `observe-session-loop`，帧是站位或「依据变了」）挂上 `accessRegistry` | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | `definitionMappings`（受信），按调用读它的 `named`，只看官方层与租户层。取不到时调用答 `basis-unavailable`，协议不撤下。会话的环按调用读 `session`（`caller: 'coordinator'` 读工作快照，`caller: 'reader'` 读终结条目里的终局站位）、`agentLoopJournal`、`agentLoopDefinitions`、`agentLoopGraphs`、`agentAdoptions`、`agentInstances`，并听会话的提交通知；连接实例与观察站位各过一次 Agent 的访问核对。其中一样取不到时这两样答 `basis-unavailable` | 无 |
| `interface-access` | `@omne-harness/interface-access` 的 `./cordis` 插件 `createInterfaceAccessPlugin`：`interface/v1` 的接入插件与在途请求的账。装上这一行，新地址才开放 `interface/v1`。登录能为租户行事时，行事的是这个租户的人 | `interfaceInspections`：工具 `AppView` 经它问这个租户的一个客户端一页长什么样 | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`） | 无。账在内存里，进程重启后在途的请求都没了 | `dueMs`：一次请求从发给客户端起等多久；`perTenant`：每个租户同一刻在途的请求至多几个 |
| `plugin-access` | `@omne-harness/plugin-access` 的 `./cordis` 插件 `createPluginAccessPlugin`：`plugin/v1` 的接入插件。装上这一行，新地址才开放 `plugin/v1`另向 `plugin.guest-forms` 放 `access.protocols` 的客人写法：plugin 写的协议翻成一份贡献，再用入口的 `protocolItem` 做成那个点的一项。 | `pluginReports`：每个租户连着的客户端最后报的样子，给 agent 的工具读客户端那棵树用；不受信，`tool-bindings` 行按调用读取。插件把 `plugin/v1` 的贡献（列出一侧要装的、分页读一份的文件 2 个读操作，报告装成了没有 1 个提交操作；观察要装的，帧只说可能变了）挂上 `accessRegistry`。要装的来自两个来源：这个租户持有的 plugin（按调用现取 `tenantAssets` 与 `assetChanges`，不在时答取不到）与本行的开发目录；回报记在本进程里，客户端只向持有它租户的进程报；多工作进程时别的进程读回报经 `plugin.reports` 问持有者，没人持有读本进程的，问不到答读不出 | `accessRegistry`；`principalIssuer`（受信，同 `calendar-access`）；按调用读取 `tenantAssets`、`assetChanges` | 无 | `devDirectory`：可选的绝对路径，开发目录，下面每个子目录是一份 plugin，对所有租户给出同一组；缺省时要装的是空表，观察照常开着 |
| `plugin-host` | `@omne-harness/plugin-host-local` 的 `./cordis` 插件 `pluginCategory(端口)`：把 Plugin 与皮肤两类贡献给 `assetCategories`，连同它们的点 `plugin.plugins`、`plugin.skins`。皮肤的正文契约是 Plugin 的再收窄。它的正文契约在判一份包时现问别的类别：清单里指向一个类别的点的成员，交给那个类别的正文契约判 | 无 | `assetCategories` | 无 | 无 |
| `plugin-notification` | 行体：向通知的来源登记面登记来源 `extensions.changes`（一种持续事项：这个租户在持并启用的一份拓展，有客户端装不上它或把它停掉了），并向租户级登记面贡献块 `plugin.load-failures` 与一条不经翻译的需要绑定：通知的「一组持续事项」← 这个块。块按调用现读：在持的 plugin 读自 `tenantAssets`，客户端的回报读自 `pluginReports`，只认在持那一版的回报；任一边读不到答不知道，不答成没有。两个登记面出现时登记、撤下时随之收回，不是必需：通知的行不在时这一行照常启动、什么也不登记。去掉这一行，plugin 照常，通知没有拓展的事项 |另向 `plugin.ports` 放口 `notifications`：plugin 经它发一条通知，进的是通知自己的发送入口，以这次调用者的名义，上下文的租户是持有这份 plugin 的租户；`identity.source` 是这份 plugin 在这个租户放的来源时，行事的一方是这个来源，否则是 owner。另在所有行起来之后记下此刻服务端声明的点与登记的类别；之后登记表一变，多出来的点与类别作为一次性事件（`point-added`、`category-added`）以来源 `extensions.changes` 自己的身份发给每个已登记的租户（列租户用 `tenantDomainScannerPrincipal`），事件标识就是那个点或类别，再发一遍是认回。发之前问 `locality` 这个租户归不归本进程，不归就不发（`locality` 不在时照发）；基线是本进程起来时的登记表，所以持有者重启的那一段里到达的不发。
| `plugin-outbound` | 行体：向 `plugin.ports` 放口 `outbound`，plugin 的代码只经它向外发 HTTP 请求。主机与凭据的声明每次调用现读这个租户此刻在持、启用的那一版清单的 `server.outbound`（读自 `tenantAssets`）；主机不在声明里答拒绝，不发任何连接；只有本机回环走 http，别的走 https；不跟随重定向。凭据按名字取这个租户经设置入口写下的秘密（键照资产设置持有的算法，读自 `tenantAssetSettings` 与 `settingsSecretCustody` 的使用面），按声明的写法放进声明的头；值不进日志、错误与答复，答复的头去掉 `set-cookie` 与含着这个秘密的。发之前先过外发关；超时答 `unknown`，不重发。`dynamis` 出现时放上，撤下随作用域收回。去掉这一行，plugin 的代码没有网络 | 无 | `storageSync` | `dynamis`（出现时放口）；`tenantAssets`、`tenantAssetSettings`、`settingsSecretCustody` 每次现取 | `timeoutMs`：一次请求的总时限，发行层 10000，须小于 `plugin-server` 的 `guestCallMs`；`maxBodyBytes`：请求与答复正文的上限，发行层 1048576 |
| `plugin-server` | 应用成员的服务端装载行：每个已登记的租户在持并启用的 plugin，清单里 `server` 一段的成员装在服务端。一份 plugin 是这一行下的一个 fiber，名字是 `plugin:<名字>`，换一版是它的新一代，撤下 fiber 就撤下它放的全部条目。租户层的 plugin 代码在执行环境的长驻客人模块里跑，部署层的照旧装入进程。数据成员作为条目放上登记表，作用域由这一行打上（这个租户的范围），清单里写不出作用域；代码成员只放在给了客人写法的点上，文件先核摘要，再从这一版在本机的包目录导入，导出的函数只拿到口。plugin 的 fiber 造在把 `tenantDomainScannerPrincipal` 也隔离掉的上下文里，那里取不到任何受信名。服务端的底：每个租户一个标记文件，连着两次在装载中倒下，下一次起来不装那几份，诊断写明，有了新版本或被禁用再启用就放开；租户层的一份调用连着失败到上限也被底停掉并记下原因，持有它的租户收到写明原因的持续事项，放开的办法相同；有序的停止不算倒下。起来之后列出已登记的租户逐个跟上，登记表变了再列一次以跟上新的租户；一个租户的资产变了，重算它要装的；读不到时不改已装的。它声明 `plugin.ports` 与 `plugin.guest-forms`；判一个成员落的点按这个租户读目录，装上的一份站着的点对这个租户不再声明时卸下它、记成等着，点回来再装；装一份之前在它的作用域里钉住 `needs` 写的口，每次调用用调用者的主体打开、返回时关上。一个类别的点上的目录成员放成那个类别的 `HeldItem`：资产引用与版本是这份 plugin 在持的那一版，`within` 是成员写的目录。它另声明点 `plugin.stock`（关，理由 `grants-itself`），起来时照发行清单读[备着的](../../../packages/plugin/SPEC.md#备着的)三份，核过摘要再放上去；对不上的那一份不放，诊断写明。 | `pluginServer`：每个租户的每份 plugin 在服务端的状态，给 Plugin 类别答「生效了没有」；多工作进程时经 `plugin.server-states` 问每个工作进程，有一个停了或装不上这一版就答不在用，有一个问不到答读不出；另答一个租户此刻要装的 plugin 里有没有一份往某个点的某个键放成员，没读到答不知道；不受信。`pluginStock`：找与装备着的 plugin，按问的人所为之行事的租户答，装经 `assetPublishing`；不受信，`workspace`、`plugin-access`、`tool-bindings` 三行按调用读取 | `dynamis`、`tenantAssets`、`assetChanges`、`tenantDomains`、`tenantDomainScannerPrincipal` | `assetCategories` | `floorDirectory`：标记文件的目录，运维者层给绝对路径（本机缺省 `<状态目录>/plugin-floor`）；`guestCallMs`：租户层一次客人调用的时限，缺省 30000 毫秒；`guestFailureLimit`：租户层一份调用连着失败到停掉的上限，缺省 10；`stock`：备着的各份的名字、版本、摘要与包目录，由发行层照发行清单写，没写就是一份都没有 |
| `plugin-storage` | 行体：把 `plugin-storage-sql` 的仓储接上，在 `plugin.ports` 上放口 `storage` 与 `points`；在 `plugin.guest-forms` 上放 `dynamis.points` 的写法（Plugin 声明的点：名字以它的名字开头，宿主名不是整个部署这一层的目录里用着的，规矩交数据，规矩照目录自己的判法核）、`session.context-blocks` 的写法（数据成员 `{ from }`，值取自这份 Plugin 的数据里 `<from>/<工作线>`），与 `runtime-context.tenant-blocks` 的写法：Plugin 的数据成员 `{ summary, from }` 做成一个必需的块，每次读取现读这份 Plugin 存在 `from` 的值，代码交回的项原样交给持有者核；口的规则归 [plugin 的规格](../../../packages/plugin/SPEC.md#plugin-的数据) | `pluginData`：每份 Plugin 在一个租户存了多少、删掉它存的全部，给 `plugin/v1` 的 `describe-data`、`clear-data` 与 `OmneExtensions` 按调用现取；不受信 | `dynamis`、`storage`、`tenantDomainLookup` | `tenantDomainRegistration` | 无 |
| `page-bundle-access` | `@omne-harness/page-bundle-access` 的 `./cordis` 插件 `createPageBundleAccessPlugin`：`page-bundles/v1` 的接入插件。装上这一行，新地址才开放 `page-bundles/v1`。只要登录，不为哪个租户行事 | 无。插件把 `page-bundles/v1` 的贡献（`list`、`read-file` 2 个读操作）挂上 `accessRegistry` | `accessRegistry` | 发行公钥（运行在根上给出的 `harness-server.publisherKeys`，来自 `config/publisher-keys.json`）；供给的目录每次调用现读，核过的结果按清单与签名的字节记住。目录读不出时答 `basis-unavailable` | `pageBundleDirectories`：运维者点名的目录，绝对路径的数组，缺省为空。发行带的 `page-bundles/` 不用配 |

官方 Plugin 不在上表里逐条列出：发行层写 `officialPlugins: true` 时，`apps/harness-server/src/official-plugins.ts` 列出的每一份各成一行，排在上表各行之后，行名就是 Plugin 的名字，换它的办法是照重跑。它对别的行不声明提供什么，只把清单里的成员一起放上、一起取走；里面有自己的活的，停机时排在它需要的行之前收场。它要的系统主体、受信服务与放行规则，都写在同一处它那一条里：授予只认它声明了、那里也写了的用途，声明了没写的，这一行起不来并写明缺哪一项，见[官方 Plugin](../../../packages/plugin/docs/specs/official-plugins.md#装上与撤下)。运维者用 `disable` 去掉一份，其余各行照常。

每行装一个插件（[IC-16](../cordis-integration-conventions.md#ic-16)）；插件自己的子插件随父插件装载。`session-ad*` 各行的 `inject` 以 [session-adapters 的 Cordis 页](../../../packages/session/SPEC.md#领域边界)为准，运维者可以按行 id 单独替换其中一行。

`sessionAccessCheck` 由 `authorization` 行提供，`session-provider` 把它列为必需 `inject`，缺席时停在 `PENDING`。Session 的十二个依赖键以 [session-cordis-contract 的端口服务键](../../../packages/session/SPEC.md#装配)为唯一表，本页各行只引用它。每次公开读写在实际执行处调用一次检查，事务 `commit` 显式携带本次 `SessionAccess`，规则见[访问检查](../../../packages/session/SPEC.md#访问裁定)。

`agentActionAdmission` 也由 `authorization` 行提供。它与 `agentAccessCheck`、`sessionAccessCheck` 读同一份角色映射与同一组 identity 读口，失败语义相同。`agent-host` 的阶段适配器以局部依赖取得它。它没有默认放行：规则来源缺席或读不到时答 `unavailable`。许可解释器与决定卡解释器不在时，`permissions` 非空或带 `decision` 答 `unavailable`。有效禁止不改代码即可配置，被禁止的动作答 `deny`。

`agent-host` 在实例之外持有结果接收方，经 `inject` 取得同一会话日志提供者的 Journal、entries、materials、接收共同提交 `agentReceivedCommits`、稳定目标查询 `agentModelReceptionTargets`，构造时交给它。这两个键是同一 Journal 提供者给结果接收方的两个面，不是结果接收方本身的服务键：结果接收方仍不另设服务键。`agent-host` 在插件体内经 `modelRuntime` 的接收登记，把接收方登记到它的 consumer owner 下。登记落在 `agent-host` 的 fiber，撤除时随之撤除（[IC-13](../cordis-integration-conventions.md#ic-13)）。`model-host` 的推送阶段按受理时冻结的 `ConsumerRef.owner` 在本进程登记表中解析接收方；没有登记时不推送，交付保持待推并出具名诊断，登记出现后重推。同一 owner 出现新登记时，旧登记属于已撤除或正在撤除的 fiber，新登记直接替换它；两个都还存活的 fiber 争同一 owner 是装配错误，后登记者 `FAILED`。接收登记是装配给的保证：登记表只在本进程，拆成多个进程时推送目标的到达协议本版不定义。任何 `inject` 了 `modelRuntime` 的插件都能为尚无登记的 owner 登记，这一点不靠可见性约束，由装配测试核对登记者只有两行：`agent-host` 为 Agent 的 owner 登记，`model-tools` 为它自己的 owner 登记。Model 经登记的接收方推送，`received`、完整材料、消费绑定与 `saved` 同次提交可见，Agent loop 只从 Journal 采用结果；Agent 对 Model 只发 `admit`、`cancel`，`inspect` 仅用于恢复对账。Model 在 `saved` 之后自己取得 ACK，Agent 不代发 ACK，见[接收边界](../../../packages/agent/SPEC.md#结果接收)。Tool 结果同样经结果接收方推送进入这份日志，接收方只返回 `saved`，Tool 宿主收到 `saved` 后自己解除交付责任。Tool 一侧的登记在 `agent-host` 插件体挂的子插件里：它注入 `toolRuntime` 与稳定目标查询 `agentToolReceptionTargets`（同一 Journal 提供者的面），经 `toolRuntime` 的接收登记把 Tool 结果接收方登记到同一 consumer owner 下，登记随子插件 fiber 撤除，有序停止时与 Model 登记一起先撤。`tool-runtime` 的推送阶段没有登记时不推送，交付保持待推，出具名 warn，按退避重试。Session 的 AD-05 与 AD-06 只读这份日志，不注入 Model 或 Tool。`agent-host` 把 Agent 公开接口列为必需的十项，加压缩的两项 `agentCompaction`（`context-compaction` 行提供）与 `agentCompactionInputs`（`agent-journal` 行提供），加生产者接收面所需的 `agentJournalEntries`、`agentMaterials`，以及宿主维护主体 `agentHostPrincipal`，全部放进 `inject`。`toolStartFence` 是局部依赖，与 `toolRuntime` 同类：缺席时按 `invalidate` 返回 `unavailable` 处置，不写 `start-fence` 条目，不声称新的发起已被阻止，保留任务，之后用原 operation 与原守卫重试。`tool-records` 缺席时 `agent-host` 照常就绪。本部署按 `inject` 裁定：缺任一项时 Agent 宿主停在 `PENDING`，不在首次使用时才失败。`agentJournal`、`agentJournalEntries`、`agentMaterials` 必须由同一行提供，否则启动失败（[生产者接收面的服务](../../../packages/agent/SPEC.md#结果接收)）。

工具与执行环境各行按上表装载。`toolRuntime` 由 `tool-runtime` 提供，Agent 在工具阶段取得它，AD-11 静态注入它，AD-06 只读会话日志而不注入它；`toolEnvironments` 由工具宿主侧适配器提供，Tool 准备与安全恢复阶段取得它；适配器以 `integrator` 调用 `executionEnvironment`，取得落点、租约与设施。工具执行者只拿设施，不接管租约。三个键的定义分别归 Tool 与执行环境的定义入口；[获取、认回与释放映射](../../../packages/execution/SPEC.md#领域边界)及[执行环境寿命对应](../../domains/sessions-and-work/architecture.md#执行环境的寿命对应)约束其组合。Agent 退出或重装配不释放 Tool 的环境。`files` 的读、写与编辑组合沿[执行环境契约](../../../packages/execution/SPEC.md#设施协议)。`command` 设施由 `execution-command` 行声明，由 `execution-host` 行的同一宿主提供者兑现；声明的生灭不随宿主提供者。`terminal` 设施若需要新行，按 `execution-*` 前缀命名，由 Reduce 在 L-TOOL 交付后写进插件树；行装上之前，需要终端的工具在落点解析时得到 `missingFacility`。`toolCommands`、`toolReads` 与两个启动键由 `tool-records` 行提供，`toolBindings`、`toolCatalog`、`toolReleaseDetails` 由 `tool-bindings` 行提供。`toolAccounts`（按范围列账，读用量事实）也由 `tool-records` 行提供。`toolDecisions`、`toolResourceResponses`、`toolChildren`、`toolOffloader` 缺席时，阶段适配器答 `unavailable` 并保留任务。

`tool-host` 与 `tool-residency` 同装载，不装 `tool-host` 时也不装桥接行。桥接以 `toolResidencyPrincipal` 出示装配入口签发的常驻引用读取主体，调用 Session 的公开 `SessionReconciliation.references`，把每个引用投影为 `{ holder, tenant, shape }`。`tenant` 原样取自每条 `ResidentReference`，不按会话标识经目录反查。调用输入显式带系统作用域与登记键，只读持有者引用，不读取业务正文，不授普通租户装载、冻结或执行权（[IC-18](../cordis-integration-conventions.md#ic-18)）。桥接缺席或未就绪时换代协调者停在 `PENDING`，不提供 `toolGenerations`、不撤贡献；读取失败交为 `unavailable`，协调者 `reopen(key)` 并返回 `retained`。桥接撤除路径把尚未返回的读取结算为 `unavailable`，后续重跑与保留规则见[持有者引用桥接](tool-runtime.md#持有者引用由应用装配桥接)。

AD-06、AD-11、AD-15 按表装载，AD-13 不装载，由 `tool-residency` 承接 Reader；插件树中没有驻留动作端口。桥接读到的每个常驻引用都自带 tenant，桥接不按会话反查租户，也不按租户换用别的调用方类。会话历史源由 `session-ad04` 提供，常驻引用桥不提供历史。模型选择不属于 Session 组：`agent-model-selection` 行的应用侧适配器实现 Agent 的[模型选择](../../../packages/agent/SPEC.md#请求准备与压缩)，工作线只保存选择及其来源。本部署 `admission: 'none'`。AD-16 与 AD-17 对应的两个出站端口已被替代，不装载，见 [被替代的协议](../../../packages/session/SPEC.md#等待与结果交接)。启动围栏是 Agent 日志的 `start-fence` 条目。交付责任解除不经 Session 的出站端口：生产者收到 `saved` 后自己解除，结果接收方只返回 `saved`。

`sessionIdleInput` 或 `sessionScopeRelease` 缺席时，按 [Session 的端口表](../../../packages/session/SPEC.md#领域边界)返回 `unavailable` 或保留任务，不把缺席当空闲或释放完成。本部署不提供 `sessionNotifier`：会话存储行登记的提交叫醒接口照常派发 `session-cordis-contract/committed`，只是不转交；它的缺席或失败不影响提交，它也不是观察通道的事实源。

| 通道 | 组合与边界 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 观察通道 | `session-access` 行（经 `sessionObservation`）从 Session 公开日志读面取得稳定 `ModelInvocationRef`，携带观察者自己的 `Access` 查询 Model `current`，再向目标生产者先取快照、后观察增量。各边界分别核权，Agent 不在重附着链路；接入拥有有界刷新、迟到响应隔离与本地观察资源清理。脱离、取消或撤权停止观察，不控制、不重发 Model 或 Tool，不推进 Session。完整约束见[观察脱离与重附着](runtime-contract-handoff.md#观察脱离与重附着)。显示只接公共观察端口，观察流不作控制、结果保管或交付责任解除的输入 |

```mermaid
flowchart LR
  storage --> identity
  storage --> session-storage
  storage --> governance
  dynamis -->|dynamis| asset-categories
  dynamis -->|dynamis| tool-entry-sources
  dynamis -->|dynamis| session-ad03
  tool-entry-sources -. toolEntrySources .-> tool-bindings
  tool-entry-sources -. toolFileComparers .-> tool-records
  tool-entry-sources -->|toolEntrySources| mcp
  storage --> mcp-storage-sql
  session-storage -->|tenantDomainLookup| mcp-storage-sql
  mcp-storage-sql -->|mcpCatalogStore、mcpEventCatalogStore、mcpContinuationRecords、mcpTaskRecords、mcpAuthorizationRecords、mcpEventRecords、mcpHoldingRows| mcp
  dynamis -->|dynamis| slash-command
  slash-command -->|commandEntrySources| skill-command-source
  slash-command -->|commandEntrySources| prompt-command-source
  session-before-intake -->|sessionUtteranceResolver| slash-command
  tenant-assets -->|tenantAssets| mcp
  asset-categories -->|assetCategories| mcp
  asset-categories -->|assetCategories| tenant-assets
  asset-categories -->|assetCategories| governance
  asset-categories -->|assetCategories| skills
  storage --> tenant-assets
  tenant-assets -->|tenantAssets| governance
  tenant-assets -->|tenantAssets| skills
  identity -->|standingReservations 与 tenantStanding| governance
  session-storage -->|tenantDomainLookup| governance
  governance -. sessionPermissionBackend .-> session-storage
  session-storage -. tenantDomainRegistration .-> governance
  session-storage -. tenantRegistrations .-> governance
  governance -. standingDestinationResolver .-> identity
  storage --> calendar
  identity -->|tenantStanding| calendar
  governance -->|tenantIndependentSettings| calendar
  governance -->|independentSettings| calendar
  storage --> schedule
  session-storage -->|tenantDomainLookup| schedule
  calendar -->|calendarQuery| schedule
  governance -->|tenantIndependentSettings| schedule
  governance -->|independentSettings| schedule
  storage --> notification
  storage --> dispatch
  session-storage -->|tenantDomainLookup| dispatch
  session-storage -->|tenantDomains| dispatch
  agent-adoptions -.-> dispatch
  session-provider --> dispatch-session
  session-input-sources --> dispatch-session
  agent-adoptions -->|definitionMappings| dispatch-session
  session-ad03 -->|sessionModesInstallation| dispatch-session
  dispatch-session -.-> dispatch
  dispatch-tool -.-> dispatch
  session-provider --> schedule-session
  agent-adoptions -->|definitionMappings| schedule-session
  schedule -->|scheduleExecutors| schedule-session
  session-provider -.-> notification-session
  session-input-sources -.-> notification-session
  notification -.->|notificationChannels| notification-session
  model-host --> model-tools
  model-request-preparation --> model-tools
  tool-host --> model-tools
  model-tools-session -. modelResultSessions .-> model-tools
  tool-outcomes-session -. tellLateOutcome .-> tool-runtime
  system-extensions --> session-others-changed
  workspace -.-> session-others-changed
  session-others-changed -.-> agent-host
  workspace -->|workspaceCopies| workspace-copies
  system-extensions --> workspace-copies
  workspace-copies -.-> dispatch
  workspace-copies -.-> agent-host
  system-extensions -.-> agent-host
  storage --> canvas
  session-storage -->|tenantDomainLookup| canvas
  dynamis -->|dynamis| canvas
  dynamis -->|dynamis| session-canvas
  canvas -->|canvas| session-canvas
  dynamis -->|dynamis| media-canvas
  canvas -->|canvas| media-canvas
  media -.-> media-canvas
  storage --> drb
  session-storage -->|tenantDomainLookup| drb
  dynamis -->|dynamis| drb
  drb -.->|drbPorts| drb-session
  session-provider -.-> drb-session
  identity -.->|principalIssuer| live
  dynamis -->|dynamis| live
  session-provider -.-> live
  session-input-sources -.-> live
  live -. modelLiveHandshake .-> model-host
  live -. modelLiveHandshake .-> model-records
  live -. liveLine .-> agent-host
  tool-records -.-> dispatch-tool
  session-storage -->|tenantDomainLookup| notification
  session-storage -->|tenantDomains| notification
  storage --> media-storage-sql
  session-storage -->|tenantDomainLookup| media-storage-sql
  media-storage-sql -->|mediaIndex| media
  media-image -->|mediaImage| media
  media -->|mediaStores| media-storage-local
  media -->|media| media-sweep
  media-sweep -->|tenantJobs| work-unit
  session-storage -->|tenantDomains| work-unit
  governance -->|governanceUnits| work-unit
  storage --> work-unit
  media -->|media| media-intake
  media -->|media| media-model-source
  media-model-source -. modelMediaSource .-> model-records
  media -->|media| media-model-store
  media-model-store -. modelProductStore .-> model-records
  media -->|media| media-tool-store
  media-tool-store -. toolMediaStore .-> tool-environments
  media-tool-store -. toolMediaStore .-> tool-bindings
  tenant-assets -->|tenantAssets| media-converters
  asset-categories -->|assetCategories| media-converters
  media-converters -. mediaConverterDefinitions .-> media
  media -->|mediaEngines| media-engine-transcribe
  model-host -->|modelRuntime| media-engine-transcribe
  model-request-preparation -->|modelGenerationPreparation| media-engine-transcribe
  media -->|mediaEngines| media-engine-pdf
  session-before-intake -->|sessionBeforeIntake| media-intake
  action-reviewer -. actionReviewer .-> authorization
  session-before-intake -. sessionBeforeIntake .-> session-provider
  session-before-intake -. sessionMentionSources .-> session-provider
  session-before-intake -. sessionMentionSources .-> workspace
  session-before-intake -. sessionMentionSources .-> session-ad03
  session-handoffs -. sessionHandoffLimit .-> session-ad03
  session-handoffs -. sessionHandoffLimit .-> session-ad04
  session-handoffs -. sessionHandoffLimit .-> agent-journal
  session-input-sources -. sessionInputSources .-> session-provider
  storage --> workspace
  authorization --> session-storage
  session-input-sources -. sessionInputSources .-> session-storage
  session-storage -->|sessionHistoryLog、sessionSearchCursors| session-search
  session-history-index --> session-search
  session-history-index -. sessionHistoryIndex .-> session-history-meaning
  governance -->|tenantIndependentSettings| session-history-meaning
  session-history-meaning -. sessionHistoryMeaning .-> session-search
  authorization --> session-search
  session-call-control -. sessionDerivedInputs .-> session-storage
  session-input-sources -.-> session-call-control
  session-storage ---|同日志提交状态| agent-journal
  identity --> authorization
  session-storage --> session-provider
  authorization --> session-provider
  authorization --> agent-journal
  session-provider --> session-ad02
  session-provider --> session-ad03
  session-provider --> session-ad04
  session-provider --> session-ad05
  session-provider --> session-ad06
  session-provider --> session-ad11
  session-provider --> session-ad14
  session-provider --> agent-cards
  runtime-context --> session-ad03
  runtime-context --> session-ad12
  model-profiles --> agent-model-selection
  model-instances -.-> model-host
  agent-host --> session-ad14
  agent-instances --> session-ad14
  request-context --> agent-context
  agent-adoptions --> agent-context
  agent-journal --> agent-host
  authorization --> agent-host
  agent-adoptions --> agent-host
  agent-context --> agent-host
  agent-model-selection --> agent-host
  agent-cards -.-> agent-host
  session-handoff --> agent-host
  session-conditions --> agent-host
  session-provider --> session-handoff
  session-provider --> session-conditions
  model-host --> agent-host
  agent-host --> agent-instances
  authorization --> agent-instances
  tool-runtime --> session-ad11
  agent-journal --> session-ad02
  agent-journal --> session-ad06
  agent-journal -.-> session-ad04
  model-host --> session-ad11
  execution-environment -.-> session-ad15
  session-provider --> session-ad15
  execution-environment --> tool-environments
  execution-environment --> execution-files
  execution-environment --> execution-command
  execution-environment --> execution-program
  execution-environment --> execution-host
  storage --> model-records
  session-storage --> model-records
  model-records --> model-host
  model-tokenizers --> model-request-preparation
  model-tokenizers -->|send child| model-records
  model-records --> model-request-preparation
  storage --> tool-records
  session-storage --> tool-records
  telemetry --> tool-records
  telemetry --> tool-body-sweep
  tool-records --> tool-runtime
  governance -. 当前权限依据 .-> authorization
  session-ad03 -. 询问发布恢复 .-> authorization
  tool-records -. 原来源查询 .-> governance
  tool-records --> tool-executor
  tool-records -.-> agent-host
  tool-bindings --> tool-host
  session-provider --> tool-residency
  tool-residency --> tool-host
  session-ad09 -.-> session-provider
  session-ad10 -.-> session-provider
  session-ad12 -.-> session-provider
  session-ad14 -.-> session-provider
  session-ad11 -.-> session-provider
  session-ad15 -.-> session-provider
  identity -.-> server-entry
  server-entry --> identity-access
  identity -.-> identity-access
  server-entry --> session-access
  identity -.-> session-access
  session-provider -.-> session-access
  session-input-sources -.-> session-access
  session-observation -.-> session-access
  session-search -.-> session-access
  agent-adoptions -.-> session-access
  agent-journal -.-> session-access
  server-entry --> assets-access
  identity -.-> assets-access
  governance -.-> assets-access
  asset-categories -.-> assets-access
  server-entry --> human-intervention-access
  identity -.-> human-intervention-access
  server-entry --> session-diagnostics-access
  identity -.-> session-diagnostics-access
  session-provider -.-> session-diagnostics-access
  server-entry --> slash-command-access
  identity -.-> slash-command-access
  slash-command -.-> slash-command-access
  server-entry --> mcp-access
  identity -.-> mcp-access
  mcp -.-> mcp-access
  server-entry --> calendar-access
  identity -.-> calendar-access
  calendar -.-> calendar-access
  server-entry --> schedule-access
  identity -.-> schedule-access
  schedule -.-> schedule-access
  server-entry --> notification-access
  identity -.-> notification-access
  notification -.-> notification-access
  server-entry --> drb-access
  identity -.-> drb-access
  drb -.-> drb-access
  server-entry --> live-access
  identity -.-> live-access
  live -.-> live-access
  dynamis -->|dynamis| drb-resources
  server-entry --> media-access
  identity -.-> media-access
  media -.-> media-access
  server-entry --> workspace-access
  identity -.-> workspace-access
  workspace -.-> workspace-access
  server-entry --> tool-access
  identity -.-> tool-access
  tool-runtime -.-> tool-access
  server-entry --> model-access
  identity -.-> model-access
  model-profiles -.-> model-access
  usage --> usage-adapters
  usage-adapters -.-> usage
  model-records -.-> usage-adapters
  tool-records -.-> usage-adapters
  session-provider -.-> usage-adapters
  server-entry --> usage-access
  identity -.-> usage-access
  usage -.-> usage-access
  server-entry --> canvas-access
  identity -.-> canvas-access
  canvas -.-> canvas-access
  server-entry --> browser-access
  identity -.-> browser-access
  execution-host -.-> browser-access
  session -.-> browser-access
  tool-runtime -.-> browser-access
  server-entry --> computer-access
  identity -.-> computer-access
  execution-host -.-> computer-access
  server-entry --> agent-access
  identity -.-> agent-access
  agent-adoptions -.-> agent-access
  session-provider -.-> agent-access
  agent-journal -.-> agent-access
  agent-loops -.-> agent-access
  agent-instances -.-> agent-access
  server-entry --> interface-access
  identity -.-> interface-access
  server-entry --> plugin-access
  server-entry --> page-bundle-access
  identity -.-> plugin-access
  tenant-assets -.-> plugin-access
  asset-categories -->|assetCategories| plugin-host
  tool-runtime -.-> session-call-control
  session-call-control -.-> session-provider
  authorization --> session-handoff
  storage --> agent-journal
  session-storage --> agent-journal
  storage --> session-handoff
  session-storage --> session-handoff
  storage --> session-conditions
  session-storage --> session-conditions
  agent-adoptions --> session-conditions
  agent-adoptions --> adoption-sources
  tool-bindings -.-> adoption-sources
  tool-host -.-> adoption-sources
  telemetry --> session-provider
  telemetry --> agent-host
  telemetry --> server-entry
  dynamis --> server-entry
  session-provider --> session-observation
  model-host --> session-observation
  adoption-sources --> session-ad10
  model-request-preparation --> agent-context
```

箭头从提供方指向使用方。除 `session-storage` 到 `agent-journal` 表示同一会话日志提交状态外，实线是 `inject`（必需，缺席时使用方停在 `PENDING`）；虚线是按调用现取（缺席时只让需要它的操作返回 `unavailable`）。`session-provider` 对 `session-ad*` 提供的端口按调用现取，`agent-host` 与 `session-ad14` 之间的方向也只有一条实线，所以插件树没有 `inject` 环。`session-ad10` 的来源服务、`session-ad04` 的 RQ 来源登记服务、Tool 内部后端与 Model 除目录阶段以外的阶段依赖未在图中展开，以表及成员 Cordis 页为准。运行时对象不进插件树，图中不画。受信名的 `inject` 也画实线；哪些行在受信作用域内见[受信子树](#受信子树)。装配入口提供的对象（签发者、会话工作主体、Agent 宿主维护主体、Context 信任、`assemblyLifecycle`）是运行时对象，图中不画。`tool-records` 到 `agent-host` 是虚线：`toolStartFence` 是局部依赖。`tool-runtime` 到 `server-entry` 是虚线：会话诊断投影按调用现取 `toolRuntime`；`model-records`、`model-host` 到 `server-entry` 的实线是投影注入的 `modelDiagnostics`、`modelRuntime`。`model-records`、`tool-records`、`session-handoff` 与 `session-conditions` 对 `session-storage` 的实线是受信的 `tenantDomainLookup`；`agent-adoptions` 到 `session-conditions` 的实线是受信的 `definitionMappings`。`adoption-sources` 的两条虚线是按调用现取的 `toolBindings` 与 `toolGenerations`。

### 受信子树

下列服务名只在受信作用域内可见。装配入口为每个作用域持有一个 isolate 标签；一行插件装在只对它可见的受信名做过 isolate 的上下文中（[IC-6](../cordis-integration-conventions.md#ic-6)）。根上的插件按名取得受信名时得到 `undefined`，`inject` 它时停在 `PENDING`；根上的同名提供者不替换受信作用域内的实现。

隔离不是权限（探针用例 `isolate-hides-instances-not-data.spec.ts`）。同进程的代码仍能经反射取得实例。受信子树阻止的是按名取得与按名替换；保护靠「受信作用域的成员只由受信装配安装」。成员是发行层的代码事实，不是插件树配置。运维者层插入的行一律装在根上；运维者对受信行只能替换配置或停用，不能换插件。外部行也装在根上，可见集合为空，并且只能注入对外部行公开的服务。

| 作用域        | 受信名                                                      | 提供者                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 受信存储子树  | `storage`、`tenantDomainLookup`                             | `storage` 行；`session-storage` 行                                                                                                                                                                              |
| 签发          | `principalIssuer`                                           | 装配入口                                                                                                                                                                                                        |
| 定义名映射 | 公开消息的定义名；没给时是部署的缺省定义名 | 官方层与租户层里胜出的那一份定义，官方的与租户的照同一处构造：定义候选；部署的 `runtime`（执行类型、入口契约与 `modes` 的默认值）；起步模型，定义自己写的 `defaultModel` 先于部署的 `initialModelSelection`；定义此刻代表的引用，写了 `inherit` 的展开成官方层此刻的全部；其中标了常驻的。同一处也是 `agent-adoptions` 投影 `agentAdoptions` 的依据 | 没有这个名字时，服务端接入按会话判断次序第 5 步返回 `invalid`；人新建会话点名的不是 master 时也答 `invalid`，正文写 `not-master`；读不到时答依据不可用 |
| 会话工作主体  | `sessionWorkPrincipals`                                     | 装配入口                                                                                                                                                                                                        |
| 会话归属      | `sessionPrincipalBindings`、`sessionScopeOwners`            | `session-storage` 行；只由装配入口按调用读取                                                                                                                                                                    |
| 会话委派事务  | `sessionDelegatedTransactions`                              | `session-storage` 行                                                                                                                                                                                            |
| 会话回放事实  | `sessionReplayFacts`、`sessionScopeLookup`                  | `session-ad03` 行（事实子插件）；只由装配入口按调用读取，没有行 `inject`（session-cordis-contract [受信服务键](../../../packages/session/SPEC.md#装配)） |
| Context 信任  | `runtimeContextTrust`、`requestContextTrust`                | 装配入口                                                                                                                                                                                                        |
| 系统动作授权  | `systemActionAuthorization`                                 | `authorization` 行；只有 `session-storage` 行按调用读取                                                                                                                                              |
| 租户事务域登记 | `tenantDomainRegistration` | 端口由 governance 行声明，session-storage 行提供；只有 governance 行在租户层设置读写面准入调用者之后按调用读取。登记幂等，不授予任何读写权。 |
| 会话列表变更通知 | `sessionListChanges` | session-storage 行提供，只说本进程写成的；session-access 行按调用现取，与别的进程写会话目录的提交通告并成一条流，用来答观察 `observe-sessions`。通知只带租户，不授予任何读权：订阅者照常再读一次列表。 |
| 租户登记通知 | `tenantRegistrations` | session-storage 行提供；只有 governance 行订阅，用来把登记成功的租户排进它的后台队列。通知只带租户，不带治理的词，不授予任何读写权；订阅者抛出不影响登记的结果。 |
| 会话权限写入后端 | `sessionPermissionBackend` | 由 governance 行提供；session-storage 在提交权限配值时按调用读取。后端给出 Session 提交的依据计划，不授予写权限。一条配值依据哪个设置目标，由登记的那份权限声明算出，与判断一次调用时读的是同一条规则，不到设置视图里找；声明对不上、声明指向不止一处、租户不符或组织来源缺失时答不可用。 |
| 当前 Tool 权限依据 | `currentToolPermission` | governance 行提供，authorization 按调用读取；原 Session 工作主体及租户资格核验先于租户懒安装。只读当前依据，不发执行许可。 |
| 治理装配权威 | `governanceDirectoryPrincipals`、`governanceInstallationPrincipals`、`standingReservations`、`standingDestinationResolver` | 目录与安装主体的独立窄签发能力归入口，只给 governance；保留端口归 identity；结算 resolver 归 governance，identity 按调用读取 |
| 外部账号 | `outsideAccounts` | `identity` 行；只有 `identity-access` 行与官方 Plugin `im` 按调用读取。交码与认人不对客户端开放，也不对外部行公开。 |
| 秘密保管 | `settingsSecretCustody` | `secret-custody` 行；`settings` 行 `inject`，`tool-bindings` 行按调用读取（Web 附着；Browser 登录时列出与记住账号），`tool-records` 行按调用读取（表单卡的加密值），`browser-access` 行按调用读取（浏览器记住的账号与共用的登录状态），`execution-host` 行按调用读取（把记住的账号经秘密引用填进页面；租户共用的登录状态的存、取与清除） |
| 秘密设置项 | `settingsSecretItems` | `settings` 行；`assets-access` 行按调用读取，与 `tenantSettings` 并成 `assets/v1` 的设置端口；`tool-bindings` 行按调用读取，只用它的 `presence`：为租户行事的主体问一个秘密项配了没有，只答状态（`OmneExtensions` 的 `settings`） |
| 租户层设置读写面 | `tenantSettings` | `governance` 行；不受信，`assets-access` 行按调用读取 |
| 为租户行事的主体用的设置面 | `tenantActingSettings` | `governance` 行；不受信，`tool-bindings` 行按调用读取（`OmneExtensions` 的 `settings` 与 `configure`） |
| 租户的本机资产         | `tenantAssets`                                                                                                             | `tenant-assets` 行；`governance`、`skills`、`media-converters`、`mcp` 四行注入，按调用里的租户取；`plugin-access` 行按调用读取                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 接收记录读面 | `agentReceivedRecords` | `agent-journal` 行；`model-records` 与 `context-compaction` 行用于各自服务的 Agent 消费者 ACK 核验 |
| 压缩服务的模型处理证明 | `compactionModelEvidence` | `context-compaction` 行提供；`model-records` 按调用读取，核对原模型调用、消费者与结果在压缩服务中的处理事实 |
| identity 读口 | `principalVerifier`、`tenantStanding`、`identityGovernance` | 核验器：装配入口；资格读口与治理端口：`identity` 行。`settings` 行按调用读核验器与资格读口做设置管理的准入。四个领域的接入行（`session-access`、`assets-access`、`human-intervention-access`、`session-diagnostics-access`）按调用读资格读口：为目标租户换主体之前，这个租户的成员资格要当前有效。`server-entry` 行只读核验器，封调用者凭条之前核主体是入口自己签的；它不读资格读口：入口管道给 `acting-tenant` 的操作换主体只核账号对得上，成员与资格由主体到达的服务判。入口对象只经 `env.readTrusted` 读取；Tool 运行时组与 Tool 请求来源不在可见表里，由入口对象 `toolClock` 交给 Tool 共享状态的逐次读法读取 |

`tenantDomainLookup` 是正式键，服务定义归 `@omne-harness/sql-contract` 的 `./cordis`。

<a id="system-action-authorization"></a>`systemActionAuthorization` 是本应用自己定义的第一个服务键，服务定义在 `apps/harness-server/src/rows/authorization/system-action-service.ts`：

- 拥有者是 `authorization` 行。它是唯一的提供者，按随版本内置的维护授予表及运维者的 `maintenanceGrants`（收回、到期）判断某个系统主体可不可以做某个系统动作（authorization SPEC AU-12）；到期每次判断时读 `identityClock`。系统动作的授予表只有这一份，`session-storage` 行不另建。
- 不放进 `@omne-harness/authorization`：授予表是本应用的发行常量，提供者和唯一的消费者都是本应用的行，那个包也没有 Cordis 入口。
- 本应用以外的成员需要这个键时，按 [IC-4](../cordis-integration-conventions.md#ic-4) 新开 `@omne-harness/authorization/cordis`，键名与形状不变，本应用改为引用它。

<a id="settings-secret-custody"></a>`settingsSecretCustody` 是本应用自己定义的第二个服务键，服务定义在 `apps/harness-server/src/rows/secret-custody/index.ts`：

- 拥有者是 `secret-custody` 行，它是唯一的提供者。形状是 Settings 的 `SecretCustodyManagement & SecretCustodyUse`：按（范围、目标、用途）绑定、解绑、查看、列出与取用。读面不返回值；使用面只经本键进入受信消费方（I-6）。
- `settings` 行 `inject` 它，在它之上建秘密项入口；`tool-bindings` 行按调用读它，Web 的受信发送端按本次绑定的租户、配置持有、用途和目的地使用秘密。装配规则归[发行的设置与 Web 凭据](../../../apps/harness-server/SPEC.md#设置秘密与-web-凭据)。`model-credential` 行 `inject` 它，Model 凭据端口经读面判读每一层、经使用面取选定层的秘密。
- 不放进 settings 或 settings-local：两个包都没有 Cordis 入口，提供者和消费者都是本应用的行。本应用以外的成员需要这个键时，按 [IC-4](../cordis-integration-conventions.md#ic-4) 移到届时拥有它的成员的 `./cordis`，键名与形状不变。

<a id="settings-secret-items"></a>`settingsSecretItems` 是本应用自己定义的第三个服务键，服务定义在 `apps/harness-server/src/rows/settings/index.ts`：

- 拥有者是 `settings` 行，它是唯一的提供者。形状是本应用 `apps/harness-server/src/rows/settings/ports.ts` 的 `SecretSettings`：列出、查看、写入、清除行事租户自己的秘密设置项，视图与答复取自 `assets/v1` 的设置端口（`SettingView` 的 `kind: 'secret'`）。修订恒为 `'0'`：保管库对一个秘密项只有现在的一份，后写的算数。秘密只经写入进入保管库，任何答复都不带秘密，也不带配置时刻。
- 发行认得的资产从保管库与登记表读取秘密项。租户发布的资产先从该租户的治理读设置声明，再按具体持有管理秘密项。两条路径都能在创建会话前使用。
- 每次调用先做准入。只有代该租户行事的登录主体可以管理，经 authorization 的租户准入（AU-11，`requires` 为空）。会话工作主体和系统主体一律拒绝。写入的范围恒为行事租户的租户范围：公开操作没有通往官方范围或使用面的路径。
- 目标由具体持有身份推出：设置定义的 `providerId` 与 `definitionId` 加项标识。设置管理与使用端共用持有编码。

<a id="tenant-settings"></a>`tenantSettings` 是本应用自己定义的第四个服务键，服务定义在 `apps/harness-server/src/rows/governance/tenant-settings-service.ts`：

- 拥有者是 `governance` 行，它是唯一的提供者。形状是 Settings 的 `TenantSettings`（[租户层读写面](../../../packages/assets/SPEC.md#租户层读写面)）：列出、查看、设置、清除行事租户持有的资产的设置项。另有 `reading`：给一次请求一份目录读取，本面与秘密面的列出带着它，没点名资产的列出就只捕获一次目录；它不存进服务，用完就没有了。
- 提供者在 `governance` 行，因为读写面要的目录读取、租户层写入、组织层来源与工具发行清单都只在本行：每个租户的治理运行时各有一份目录读取与一份写入。
- 每次调用先做准入，沿用秘密设置项的准入（`rows/authorization/settings-access.ts`）：只有代该租户行事的登录主体。会话工作主体和系统主体一律拒绝，拒绝之前不读任何存储。写入只写行事租户的租户层，计划与当前事实参与者见 [settings-local 的应用消费方](../../../packages/assets/SPEC.md#租户层读写面)。
- `assets-access` 行每次调用现取它与 `settingsSecretItems`，在 `apps/harness-server/src/rows/assets-access/settings.ts`（`unifySettings`）并成 `assets/v1` 的设置端口：查看与清除先问秘密面，秘密面看不见再问本面；秘密值只写秘密面，别的值只写本面，送错了答 `invalid`；列表秘密项在前，游标分 `s:<位置>` 与 `c:<本面游标>` 两段。一个来源缺席时，需要问到它的那一步答 `basis-unavailable`。本应用以外的成员需要这个键时，按 [IC-4](../cordis-integration-conventions.md#ic-4) 移到届时拥有它的成员的 `./cordis`，键名与形状不变。
- 还没建过会话的租户，本面照常答得出：本面准入调用者之后，治理宿主先经 `tenantDomainRegistration` 确保这个租户的事务域已登记，再打开它的治理运行时。没准入的调用不登记。端口缺席、登记答不可用或抛出时，本面答 `basis-unavailable`，列设置因此整体答 `basis-unavailable`，查看、设置、清除秘密项照常。

<a id="tenant-independent-settings"></a>`tenantIndependentSettings` 是本应用自己定义的第五个服务键，服务定义在 `apps/harness-server/src/rows/governance/independent-settings-service.ts`：`governance` 行提供，给要按自己的独立设置做决定的行（`calendar` 行读生效日历与时区）读这个租户的一组独立目标，读者是这个租户的目录主体；读之前先确保这一组已开通。它不授予任何人写，也不替人读；人读写独立设置仍经 `tenantSettings`。

<a id="tenant-asset-settings"></a>`tenantAssetSettings` 也是本应用自己定义的服务键，服务定义在 `apps/harness-server/src/rows/governance/tenant-settings-service.ts`：`governance` 行与 `tenantSettings` 一起提供，给按自己类别的设置做事的行（`mcp` 行读接入点的地址、凭据有没有、连接超时）一次读出这个租户持有的一份资产的全部设置，读的是这个租户的事实，不问是谁在读，同 `tenantIndependentSettings`。它不授予任何人写，也不替人读。读一次要一秒多，所以它另给一个写入计数与一个监听：经 `tenantSettings` 或 `tenantActingSettings` 写成的（含结果不知道的）每一次写都让这个租户的计数前进并通知监听者，行据此决定何时重读；秘密项经 `settingsSecretItems` 写，不在这个计数里。

<a id="tenant-acting-settings"></a>`tenantActingSettings` 是同一处定义的又一个服务键，`governance` 行一起提供：一份在持的资产在租户这一层的设置，给一次已被准入的工具调用用。它认「能为这个租户行事的主体」：这个租户的登录主体，或这个租户的会话的工作主体，每次调用经身份核一次，不认卡片答复；许不许做这件事已由那次调用的关口在发起点判过，这张面不再判。它只交出普通项的值：秘密项与权限项只有名字；写入只收普通项，别的种类答不可写，走租户层设置的同一套准备、就绪与提交。

<a id="tenant-assets"></a>`tenantAssets` 是本应用自己定义的第六个服务键，服务定义在 `apps/harness-server/src/rows/tenant-assets/service.ts`：`tenant-assets` 行提供，按租户给这个租户唯一的一份本机资产。一个进程里每个租户只开一份，所以它打开时自己没有在途的发布；这是恢复扫描清本进程暂存区的前提。几个工作进程各开各的：暂存区按进程分，完整扫描只由打开那一刻持有这个租户单元的进程做，它与别的进程在途的发布之间的次序由[已发布的包](../../../packages/assets/SPEC.md#已发布的包)规定。

| 行 id | 可见的受信名 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage` | `storage`、`storageHost` |
| `identity` | `storage`、`tenantStanding`、`identityGovernance`、`standingReservations`、`standingDestinationResolver`、`principalVerifier`、`outsideAccounts` |
| `governance` | `storage`、`tenantDomainLookup`、`principalVerifier`、`identityGovernance`、`tenantStanding`、`standingReservations`、`governanceDirectoryPrincipals`、`governanceInstallationPrincipals`、`sessionPermissionBackend`、`standingDestinationResolver`、`currentToolPermission`、`sessionModesInstallation`、`tenantDomainRegistration`、`tenantRegistrations`、`tenantDomainScannerPrincipal`、`definitionMappings` |
| `tenant-assets` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration`、`principalVerifier`、`tenantStanding` |
| `calendar` | `storage`、`tenantStanding`、`tenantScopePrincipals` |
| `schedule` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration`、`tenantStanding` |
| `notification` | `notificationPrincipal`、`storage`、`tenantDomainLookup`、`tenantDomainRegistration`、`tenantDomainScannerPrincipal`、`tenantScopePrincipals` |
| `media-storage-sql` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration` |
| `work-unit` | `tenantDomainScannerPrincipal`、`storage` |
| `workspace` | `storage`、`principalIssuer`、`principalVerifier`、`tenantStanding` |
| `workspace-outside-files` | `tenantScopePrincipals` |
| `runtime-context-tenant-scope` | `tenantScopePrincipals` |
| `authorization`         | `principalVerifier`、`tenantStanding`、`identityGovernance`、`systemActionAuthorization`、`currentToolPermission`、`sessionModesInstallation` |
| `session-storage`       | `storage`、`tenantDomainLookup`、`sessionPrincipalBindings`、`sessionScopeOwners`、`sessionDelegatedTransactions`、`systemActionAuthorization`、`sessionPermissionBackend`、`tenantDomainRegistration`、`tenantRegistrations`、`tenantScopePrincipals` |
| `session-input-sources` | `principalVerifier`、`principalIssuer` |
| `session-provider`      | `sessionWorkPrincipals`、`sessionDelegatedTransactions`、`tenantDomainScannerPrincipal`、`principalVerifier`、`principalIssuer` |
| `session-ad02`          | `storage`、`tenantDomainLookup`、`sessionWorkPrincipals`                                                                 |
| `session-ad03` | `sessionWorkPrincipals`、`sessionModesPrincipals`、`principalVerifier`、`sessionReplayFacts`、`sessionScopeLookup`、`storage`、`tenantDomainLookup`、`sessionModesInstallation`、`sessionWorkingDirectory`、`definitionMappings` |
| `session-ad04` | `sessionWorkPrincipals` |
| `session-ad05` | `sessionWorkPrincipals` |
| `session-ad06` | `sessionWorkPrincipals` |
| `session-ad09` | `principalVerifier` |
| `session-search` | `principalVerifier`、`principalIssuer` |
| `session-ad12` | `sessionWorkPrincipals` |
| `session-ad14` | `sessionWorkPrincipals` |
| `session-call-control` | `sessionWorkPrincipals` |
| `agent-host` | `sessionModesInstallation`、`tenantScopePrincipals`、`principalVerifier`、`principalIssuer` |
| `agent-context` | `sessionModesInstallation` |
| `agent-journal` | `storage`、`tenantDomainLookup`、`agentReceivedRecords`、`sessionWorkingDirectory`、`tenantDomainScannerPrincipal` |
| `context-compaction` | `storage`、`agentReceivedRecords`、`principalIssuer`、`compactionModelEvidence` |
| `session-handoff` | `storage`、`tenantDomainLookup`、`sessionWorkPrincipals` |
| `session-conditions` | `storage`、`tenantDomainLookup`、`definitionMappings` |
| `model-credential` | `settingsSecretCustody` |
| `media-engine-transcribe` | `transcriptionPrincipals` |
| `secret-custody` | `settingsSecretCustody` |
| `settings` | `settingsSecretCustody`、`settingsSecretItems`、`principalVerifier`、`tenantStanding` |
| `model-host` | `tenantDomainScannerPrincipal`、`principalVerifier`、`principalIssuer` |
| `model-records` | `storage`、`tenantDomainLookup`、`principalVerifier`、`principalIssuer`、`tenantStanding`、`agentReceivedRecords`、`compactionModelEvidence` |
| `tool-records` | `storage`、`tenantDomainLookup`、`tenantDomainScannerPrincipal`、`settingsSecretCustody`、`principalVerifier`、`principalIssuer` |
| `tool-body-sweep` | `storage`、`tenantDomainLookup`、`tenantDomainScannerPrincipal` |
| `tool-bindings` | `principalVerifier`、`settingsSecretCustody`、`settingsSecretItems` |
| `execution-host` | `storage`、`settingsSecretCustody`、`tenantDomainScannerPrincipal` |
| `mcp-storage-sql` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration` |
| `plugin-storage` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration` |
| `mcp`                        | `settingsSecretCustody`、`settingsSecretItems`、`tenantDomainScannerPrincipal`                                                                                                                                                                                                                                                                                        |
| `agent-adoptions` | `definitionMappings` |
| `adoption-sources` | `definitionMappings`、`sessionModesInstallation`、`sessionWorkPrincipals` |
| `agent-model-selection` | `storage`、`tenantDomainLookup` |
| `agent-loops` | `storage`、`tenantDomainLookup` |
| `request-context` | `requestContextTrust`、`principalVerifier` |
| `runtime-context` | `runtimeContextTrust` |
| `dispatch` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration`、`tenantDomainScannerPrincipal`、`dispatchPrincipal` |
| `dispatch-session` | `definitionMappings`、`sessionModesInstallation`、`sessionWorkingDirectory`、`dispatchPrincipal` |
| `dispatch-tool` | `dispatchPrincipal`、`principalVerifier`、`principalIssuer` |
| `session-others-changed` | `sessionWorkingDirectory` |
| `workspace-copies` | `sessionWorkingDirectory`、`workspacePrincipal` |
| `schedule-session` | `definitionMappings`、`schedulePrincipal`、`sessionModesInstallation`、`sessionWorkingDirectory` |
| `notification-session` | `notificationPrincipal`、`sessionWorkPrincipals` |
| `model-tools-session` | `modelToolsPrincipal` |
| `tool-outcomes-session` | `toolOutcomesPrincipal` |
| `mcp-notification` | `mcpNotificationPrincipal`、`tenantDomainScannerPrincipal` |
| `canvas` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration` |
| `drb` | `storage`、`tenantDomainLookup`、`tenantDomainRegistration`、`principalVerifier`、`principalIssuer` |
| `drb-session` | `drbPrincipal`、`sessionWorkPrincipals`、`principalVerifier`、`principalIssuer`、`sessionWorkingDirectory` |
| `live` | `principalIssuer`、`principalVerifier`、`livePrincipal`、`definitionMappings`、`sessionModesInstallation`、`sessionWorkingDirectory` |
| `server-entry` | `principalIssuer`、`principalVerifier`、`identityGovernance` |
| `identity-access` | `identityGovernance`、`outsideAccounts` |
| `session-access` | `principalIssuer`、`tenantStanding`、`definitionMappings`、`sessionModesInstallation`、`sessionWorkingDirectory`、`sessionWorkPrincipals`、`searchRewordingPrincipals` |
| `skill-command-source` | `sessionWorkPrincipals` |
| `prompt-command-source` | `sessionWorkPrincipals` |
| `assets-access` | `principalIssuer`、`tenantStanding`、`settingsSecretItems` |
| `human-intervention-access` | `principalIssuer`、`tenantStanding` |
| `session-diagnostics-access` | `principalIssuer`、`tenantStanding` |
| `slash-command-access` | `principalIssuer`、`tenantStanding` |
| `mcp-access` | `principalIssuer`、`principalVerifier`、`tenantStanding` |
| `calendar-access` | `principalIssuer`、`tenantStanding` |
| `schedule-access` | `principalIssuer`、`tenantStanding`、`definitionMappings` |
| `notification-access` | `principalIssuer`、`tenantStanding` |
| `drb-access` | `principalIssuer`、`tenantStanding` |
| `live-access` | `principalIssuer`、`tenantStanding` |
| `media` | `principalVerifier`、`principalIssuer` |
| `media-access` | `principalIssuer`、`tenantStanding` |
| `workspace-access` | `principalIssuer`、`tenantStanding` |
| `tool-access` | `principalIssuer`、`principalVerifier`、`tenantStanding` |
| `model-access` | `principalIssuer`、`tenantStanding`、`sessionWorkPrincipals` |
| `usage-access` | `principalIssuer`、`tenantStanding` |
| `canvas-access` | `principalIssuer`、`tenantStanding` |
| `browser-access` | `principalIssuer`、`browserPrincipal`、`tenantStanding`、`sessionWorkPrincipals`、`settingsSecretCustody` |
| `computer-access` | `principalIssuer`、`computerPrincipal`、`tenantStanding`、`sessionWorkPrincipals` |
| `agent-access` | `definitionMappings`、`principalIssuer`、`tenantStanding` |
| `interface-access` | `principalIssuer`、`tenantStanding` |
| `plugin-access` | `principalIssuer`、`tenantStanding` |
| `plugin-notification` | `tenantDomainScannerPrincipal` |
| `plugin-outbound` | `settingsSecretCustody` |
| `plugin-server` | `tenantDomainScannerPrincipal` |

表中未列的行可见集合为空。受信子树内的行提供的其他服务名不受隔离，根上的行照常 `inject`。

受信表的读法由 `check:aa-rows` 机读拦截：受信名只经入口对象的 `env.readTrusted` 读取，或由上表列为可见的行在自己的行上下文里读取；`issueActingForTenant(` 与 `issueSystem(` 只出现在白名单文件里（`apps/harness-server/scripts/aa-trust-config.json`）。

<a id="principal-holders"></a>代租户行事主体的持有者与关系核对位置（[ID-16 持有者与关系核对位置](../../../packages/identity/SPEC.md#主体的签发与核验)）。进程内参考件的持有约束在本发行里由受信表与上述两项检查兑现：

| 持有者 | 位置 | 签发前的关系核对 |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 新地址的身份端口 | `packages/identity/identity-access/src/access-identity.ts`（`createAccessIdentity`，由 `server-entry` 行以受信 `principalIssuer` 构造） | 账号相等：识别出的账号等于目标租户的账号（ID-16:291），与上一行同一条规则 |
| 会话工作主体的签发者 `sessionWorkPrincipals` | `apps/harness-server/src/entry/session-work-principals.ts` | 会话的归属读口 `sessionPrincipalBindings` |
| Model 宿主权威 | `apps/harness-server/src/entry/model-authorities.ts` | 原受理记录；核对不成立时不签发 |

一个已知限制属于这一类，约束不靠可见性：

- `toolStartAuthority` 与 `toolStartFence` 都登记在根标签下，任何根上插件都能按名取得 `toolStartAuthority`。「Agent 不取得 authority」靠声明与评审（Agent J03 第 1 条）。

### 内存状态登记

发行配置 `apps/harness-server/config/serve.distribution.json` 列的 151 个行，每一块活过一次请求的模块级或闭包级可变集合（`Map`、`Set`）登记在下表，格式为 `` `<名字>`（<种类>／<范围>／<场景>） ``，没有的填 `无`。种类取自 `视图`、`活体`、`作业`、`信号`、`上限`、`进程自己的`、`固定的`；范围取自 `会话`、`槽`、`租户`、`系统`、`登录`、`整机`、`进程`。仓库规则 `row-state-registered` 对未登记的集合报错。

| 行 id | 内存状态登记 |
| --- | --- |
| `telemetry` | `BODIES`（固定的／进程／—）；`DROPPED`（固定的／进程／—）；`droppedBy`（进程自己的／进程／—）；`endedPairs`（进程自己的／进程／—）；`events`（进程自己的／进程／—）；`places`（进程自己的／进程／—）；`segments`（进程自己的／进程／—）；`starts`（进程自己的／进程／—） |
| `storage` | `LEASE_OPS`（固定的／进程／—）；`ZERO_ALLOWED`（固定的／进程／—）；`asking`（进程自己的／进程／—）；`before`（进程自己的／进程／—）；`bound`（进程自己的／进程／—）；`came`（进程自己的／进程／—）；`claiming`（进程自己的／进程／—）；`departing`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`epochs`（进程自己的／进程／—）；`goers`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`heldAt`（进程自己的／进程／—）；`holds`（进程自己的／进程／—）；`lastHeld`（进程自己的／进程／—）；`ledgers`（进程自己的／进程／—）；`letting`（进程自己的／进程／—）；`links`（进程自己的／进程／—）；`mine`（进程自己的／进程／—）；`names`（进程自己的／进程／—）；`ops`（进程自己的／进程／—）；`parked`（进程自己的／进程／—）；`resting`（进程自己的／进程／—）；`scopes`（进程自己的／进程／—）；`seqs`（进程自己的／进程／—）；`sockets`（进程自己的／进程／—）；`subscribers`（进程自己的／进程／—）；`verified`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—）；`workers`（进程自己的／进程／—） |
| `identity` | `held`（视图／租户／member-removed） |
| `authorization` | `MEMBER_READS`（固定的／进程／—）；`ROW_INSTALLED_GRANTS`（固定的／进程／—）；`memory`（进程自己的／进程／—） |
| `session-storage` | `behind`（进程自己的／进程／—）；`bySession`（进程自己的／进程／—）；`confirmed`（进程自己的／进程／—）；`elsewhere`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`inFlight`（进程自己的／进程／—）；`kept`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`lanes`（进程自己的／进程／—）；`listeners`（进程自己的／进程／—）；`merged`（进程自己的／进程／—）；`recovering`（进程自己的／进程／—）；`sessions`（进程自己的／进程／—）；`slots`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—）；`warm`（进程自己的／进程／—） |
| `session-input-sources` | 无 |
| `action-reviewer` | 无 |
| `session-before-intake` | 无 |
| `session-history-index` | `told`（作业／租户／a-gaps）；`waiting`（进程自己的／进程／—） |
| `session-history-meaning` | `empty`（进程自己的／进程／—）；`following`（进程自己的／进程／—）；`gone`（进程自己的／进程／—）；`open`（进程自己的／进程／—）；`resting`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `session-search` | 无 |
| `dynamis` | 无 |
| `asset-categories` | 无 |
| `tenant-assets` | `judged`（进程自己的／进程／—）；`kept`（视图／租户／plugin-client-members）；`listeners`（信号／租户／plugin-client-members）；`opening`（进程自己的／进程／—）；`places`（进程自己的／进程／—）；`values`（进程自己的／进程／—） |
| `governance` | `WRITE_DESTINATIONS`（固定的／进程／—）；`active`（进程自己的／进程／—）；`adopted`（视图／租户／c-gaps）；`allowed`（进程自己的／进程／—）；`asked`（视图／租户／c-gaps）；`base`（进程自己的／进程／—）；`calls`（进程自己的／进程／—）；`captured`（进程自己的／进程／—）；`claims`（进程自己的／进程／—）；`counts`（进程自己的／进程／—）；`effects`（进程自己的／进程／—）；`entries`（视图／租户／c-gaps）；`facts`（进程自己的／进程／—）；`failures`（进程自己的／进程／—）；`groups`（进程自己的／进程／—）；`inHand`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`leased`（进程自己的／进程／—）；`leaving`（进程自己的／进程／—）；`left`（进程自己的／进程／—）；`listeners`（进程自己的／进程／—）；`local`（进程自己的／进程／—）；`modules`（进程自己的／进程／—）；`opening`（进程自己的／进程／—）；`overdue`（进程自己的／进程／—）；`overItems`（进程自己的／进程／—）；`owning`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`preparePauses`（进程自己的／进程／—）；`queued`（进程自己的／进程／—）；`ready`（进程自己的／进程／—）；`released`（进程自己的／进程／—）；`stops`（进程自己的／进程／—）；`supported`（进程自己的／进程／—）；`tables`（进程自己的／进程／—）；`tails`（进程自己的／进程／—）；`templates`（进程自己的／进程／—）；`unsettled`（进程自己的／进程／—）；`validItemCounts`（进程自己的／进程／—）；`waits`（进程自己的／进程／—）；`waking`（进程自己的／进程／—）；`watching`（进程自己的／进程／—） |
| `calendar` | `ACTIONS`（固定的／进程／—）；`pending`（进程自己的／进程／—） |
| `schedule` | `AFTER_RECEIPTS`（固定的／进程／—）；`byTenant`（进程自己的／进程／—）；`current`（进程自己的／进程／—）；`exits`（进程自己的／进程／—）；`opened`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`runs`（进程自己的／进程／—） |
| `notification` | `down`（进程自己的／进程／—）；`listeners`（进程自己的／进程／—）；`looked`（作业／租户／e-gaps）；`missed`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`placed`（进程自己的／进程／—）；`scheduled`（进程自己的／进程／—）；`waits`（进程自己的／进程／—） |
| `calendar-notification` | 无 |
| `schedule-notification` | `NAMED`（固定的／进程／—） |
| `dispatch-notification` | 无 |
| `canvas-notification` | `draining`（作业／租户／—） |
| `mcp-notification` | `timers`（作业／租户／—） |
| `media-storage-sql` | `bound`（视图／租户／—） |
| `media-image` | 无 |
| `media` | `leaving`（活体／租户／d-gaps） |
| `media-storage-local` | 无 |
| `work-unit` | 无 |
| `media-sweep` | 无 |
| `media-intake` | 无 |
| `media-model-source` | 无 |
| `media-model-store` | 无 |
| `media-tool-store` | 无 |
| `web-search` | `projectedOptions`（进程自己的／进程／—）；`targets`（进程自己的／进程／—） |
| `media-converters` | 无 |
| `media-engine-transcribe` | 无 |
| `media-engine-pdf` | 无 |
| `workspace` | `ABOUT_THE_NODE`（固定的／进程／—）；`known`（进程自己的／进程／—）；`waiting`（上限／进程／—） |
| `usage` | 无 |
| `usage-adapters` | 无 |
| `session-provider` | `cursors`（进程自己的／进程／—）；`inputs`（进程自己的／进程／—）；`operations`（进程自己的／进程／—）；`tenants`（进程自己的／进程／—） |
| `session-ad02` | 无 |
| `session-ad03` | `captured`（进程自己的／进程／—）；`coordinates`（进程自己的／进程／—）；`directories`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`inFlight`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`live`（进程自己的／进程／—）；`made`（进程自己的／进程／—）；`mounted`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`producers`（进程自己的／进程／—）；`refused`（进程自己的／进程／—）；`unstarted`（进程自己的／进程／—）；`values`（进程自己的／进程／—） |
| `session-ad04` | 无 |
| `session-ad05` | 无 |
| `session-ad06` | 无 |
| `session-ad09` | 无 |
| `session-ad10` | 无 |
| `session-ad11` | 无 |
| `session-ad12` | 无 |
| `session-ad14` | 无 |
| `session-call-control` | 无 |
| `session-ad15` | 无 |
| `session-handoff` | 无 |
| `session-conditions` | 无 |
| `agent-journal` | 无 |
| `agent-adoptions` | `agentSides`（进程自己的／进程／—）；`byCandidate`（进程自己的／进程／—）；`byName`（进程自己的／进程／—）；`candidates`（进程自己的／进程／—）；`names`（进程自己的／进程／—）；`reads`（进程自己的／进程／—） |
| `agent-loops` | 无 |
| `adoption-sources` | `byName`（进程自己的／进程／—）；`covered`（进程自己的／进程／—）；`had`（进程自己的／进程／—）；`judged`（进程自己的／进程／—）；`keptTools`（进程自己的／进程／—）；`keys`（进程自己的／进程／—）；`named`（进程自己的／进程／—） |
| `agent-model-selection` | 无 |
| `agent-cards` | `known`（进程自己的／进程／—） |
| `agent-host` | `EMPTY`（固定的／进程／—）；`VERDICTS`（固定的／进程／—）；`FIELDS`（固定的／进程／—）；`allowed`（进程自己的／进程／—）；`building`（进程自己的／进程／—）；`live`（进程自己的／进程／—）；`receptions`（进程自己的／进程／—）；`records`（进程自己的／进程／—）；`reserves`（进程自己的／进程／—）；`slots`（进程自己的／进程／—）；`streaks`（进程自己的／进程／—）；`toolReceptions`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—）；`waits`（活体／会话／a-gaps）；`withdrawals`（进程自己的／进程／—） |
| `agent-instances` | 无 |
| `model-host` | 无 |
| `model-instances` | 无 |
| `model-tokenizers` | 无 |
| `model-profiles` | 无 |
| `model-request-preparation` | 无 |
| `model-credential` | `asked`（进程自己的／进程／—）；`dirty`（进程自己的／进程／—）；`inbox`（进程自己的／进程／—）；`intake`（进程自己的／进程／—）；`marked`（进程自己的／进程／—）；`open`（进程自己的／进程／—）；`owed`（进程自己的／进程／—）；`pauses`（进程自己的／进程／—）；`records`（进程自己的／进程／—）；`reservations`（进程自己的／进程／—）；`routes`（进程自己的／进程／—）；`runs`（进程自己的／进程／—）；`running`（进程自己的／进程／—）；`seen`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—）；`wakes`（进程自己的／进程／—） |
| `secret-custody` | 无 |
| `settings` | `counts`（进程自己的／进程／—） |
| `model-records` | `byTenant`（进程自己的／进程／—）；`calls`（进程自己的／进程／—）；`carried`（进程自己的／进程／—）；`crowded`（进程自己的／进程／—）；`doubted`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`folded`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`leases`（进程自己的／进程／—）；`names`（进程自己的／进程／—）；`onTheWay`（进程自己的／进程／—）；`removed`（进程自己的／进程／—）；`rolledBack`（进程自己的／进程／—）；`swept`（进程自己的／进程／—）；`tenants`（进程自己的／进程／—） |
| `tool-records` | `OPEN`（固定的／进程／—）；`admitted`（进程自己的／进程／—）；`adoptions`（进程自己的／进程／—）；`busy`（进程自己的／进程／—）；`definitions`（进程自己的／进程／—）；`doubted`（进程自己的／进程／—）；`due`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`kept`（进程自己的／进程／—）；`ledgerViews`（进程自己的／进程／—）；`missingCodes`（进程自己的／进程／—）；`moved`（进程自己的／进程／—）；`origins`（进程自己的／进程／—）；`places`（进程自己的／进程／—）；`slots`（进程自己的／进程／—） |
| `tool-body-sweep` | 无 |
| `tool-entry-sources` | 无 |
| `slash-command` | `taken`（进程自己的／进程／—） |
| `mcp-storage-sql` | 无 |
| `mcp` | `NO_ITEMS`（固定的／进程／—）；`changed`（视图／租户／c-gaps）；`compiled`（进程自己的／进程／—）；`controllers`（进程自己的／进程／—）；`holdings`（进程自己的／进程／—）；`kept`（视图／租户／c-gaps）；`last`（上限／进程／—）；`names`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`running`（进程自己的／进程／—）；`swept`（进程自己的／进程／—）；`watched`（进程自己的／进程／—） |
| `tool-bindings` | `NOT_NOW`（固定的／进程／—）；`REFUSED`（固定的／进程／—）；`asked`（进程自己的／进程／—）；`consumerReads`（进程自己的／进程／—）；`consumerWrites`（进程自己的／进程／—）；`now`（进程自己的／进程／—）；`official`（进程自己的／进程／—） |
| `skills` | `kept`（视图／租户／—）；`opening`（视图／租户／—）；`sealed`（进程自己的／进程／—） |
| `skill-command-source` | 无 |
| `prompt-command-source` | 无 |
| `tool-runtime` | `AT_REST`（固定的／进程／—）；`DEFINITE`（固定的／进程／—）；`ISSUED_OWNERS`（固定的／进程／—）；`KINDS`（固定的／进程／—）；`known`（进程自己的／进程／—）；`OWED_TASKS`（固定的／进程／—）；`POSSIBLY_LIVE`（固定的／进程／—）；`SAID`（固定的／进程／—）；`acknowledgements`（进程自己的／进程／—）；`active`（进程自己的／进程／—）；`admissions`（进程自己的／进程／—）；`asked`（进程自己的／进程／—）；`attempts`（进程自己的／进程／—）；`bindings`（进程自己的／进程／—）；`blocks`（进程自己的／进程／—）；`bodies`（进程自己的／进程／—）；`byName`（进程自己的／进程／—）；`cache`（进程自己的／进程／—）；`calls`（进程自己的／进程／—）；`controls`（进程自己的／进程／—）；`digests`（进程自己的／进程／—）；`directories`（进程自己的／进程／—）；`driven`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`finals`（进程自己的／进程／—）；`flights`（进程自己的／进程／—）；`handles`（进程自己的／进程／—）；`listeners`（进程自己的／进程／—）；`mine`（进程自己的／进程／—）；`owners`（进程自己的／进程／—）；`paced`（进程自己的／进程／—）；`pageNames`（进程自己的／进程／—）；`paying`（进程自己的／进程／—）；`pending`（进程自己的／进程／—）；`presented`（进程自己的／进程／—）；`publications`（进程自己的／进程／—）；`queues`（进程自己的／进程／—）；`readings`（进程自己的／进程／—）；`requests`（进程自己的／进程／—）；`retired`（进程自己的／进程／—）；`scopes`（进程自己的／进程／—）；`sections`（进程自己的／进程／—）；`stamped`（进程自己的／进程／—）；`stops`（进程自己的／进程／—）；`taken`（进程自己的／进程／—）；`tenants`（进程自己的／进程／—）；`turns`（进程自己的／进程／—）；`undecided`（进程自己的／进程／—）；`unencoded`（进程自己的／进程／—）；`unloadFlights`（进程自己的／进程／—）；`unresolved`（进程自己的／进程／—）；`visited`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `tool-executor` | 无 |
| `tool-host` | `CALLBACK_CHECKS`（固定的／进程／—）；`CHILD_KEYS`（固定的／进程／—）；`EMPTY_KEYWORDS`（固定的／进程／—）；`EMPTY_ORIGINS`（固定的／进程／—）；`REFUSED_TYPES`（固定的／进程／—）；`SCHEMA_ARRAYS`（固定的／进程／—）；`SCHEMA_MAPS`（固定的／进程／—）；`SCHEMA_NODES`（固定的／进程／—）；`anchors`（进程自己的／进程／—）；`counted`（进程自己的／进程／—）；`linked`（进程自己的／进程／—）；`visiting`（进程自己的／进程／—） |
| `tool-residency` | `pending`（进程自己的／进程／—） |
| `tool-instances` | 无 |
| `tool-environments` | 无 |
| `execution-environment` | `attached`（进程自己的／进程／—）；`bindings`（进程自己的／进程／—）；`detached`（进程自己的／进程／—）；`engines`（进程自己的／进程／—）；`entries`（进程自己的／进程／—）；`generations`（进程自己的／进程／—）；`handles`（进程自己的／进程／—）；`inFlight`（进程自己的／进程／—）；`joined`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`live`（进程自己的／进程／—）；`pendingClose`（进程自己的／进程／—）；`records`（进程自己的／进程／—）；`retainedProcesses`（进程自己的／进程／—）；`retired`（进程自己的／进程／—）；`running`（进程自己的／进程／—）；`scopeLedgers`（进程自己的／进程／—）；`sealed`（进程自己的／进程／—）；`sinks`（进程自己的／进程／—）；`state`（进程自己的／进程／—） |
| `execution-files` | 无 |
| `execution-command` | 无 |
| `execution-program` | `entries`（进程自己的／进程／—）；`records`（进程自己的／进程／—）；`roots`（进程自己的／进程／—）；`threads`（进程自己的／进程／—）；`units`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `execution-sandbox` | `clients`（进程自己的／进程／—）；`doors`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`leases`（进程自己的／进程／—）；`lines`（进程自己的／进程／—）；`live`（进程自己的／进程／—）；`open`（进程自己的／进程／—）；`originals`（进程自己的／进程／—）；`profiles`（进程自己的／进程／—）；`refused`（进程自己的／进程／—）；`refusedEver`（进程自己的／进程／—）；`reached`（进程自己的／进程／—）；`replies`（进程自己的／进程／—）；`running`（进程自己的／进程／—）；`standings`（进程自己的／进程／—）；`taken`（进程自己的／进程／—）；`unreached`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `execution-host` | `EVENTS`（固定的／进程／—）；`REFUSALS`（固定的／进程／—）；`SEATED`（固定的／进程／—）；`TRIPS`（固定的／进程／—）；`asked`（活体／租户／placement-diff）；`browsers`（活体／租户／placement-diff）；`heard`（活体／租户／browser-seat）；`known`（进程自己的／进程／—）；`locks`（进程自己的／进程／—）；`occupied`（上限／整机／browser-seat）；`offered`（上限／租户／b-gaps）；`pages`（活体／租户／placement-diff）；`promised`（进程自己的／进程／—）；`seated`（活体／租户／browser-seat）；`taken`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `request-context` | 无 |
| `agent-context` | 无 |
| `context-compaction` | `wakes`（进程自己的／进程／—） |
| `loop-extension` | `entries`（进程自己的／进程／—）；`ledgers`（进程自己的／进程／—） |
| `runtime-context` | 无 |
| `runtime-context-tenant-scope` | `requests`（进程自己的／进程／—） |
| `session-intake-budget` | 无 |
| `session-handoffs` | 无 |
| `workspace-outside-files` | 无 |
| `session-observation` | 无 |
| `dispatch` | `pending`（作业／租户／e-gaps）；`quiet`（作业／租户／e-gaps）；`running`（作业／租户／e-gaps）；`turns`（作业／租户／e-gaps）；`woken`（作业／租户／e-gaps） |
| `dispatch-session` | 无 |
| `dispatch-tool` | 无 |
| `schedule-session` | `UNSETTLED`（固定的／进程／—） |
| `notification-session` | 无 |
| `model-tools` | 无 |
| `model-tools-session` | 无 |
| `tool-outcomes-session` | 无 |
| `system-extensions` | 无 |
| `session-others-changed` | 无 |
| `workspace-copies` | `known`（进程自己的／进程／—）；`hindered`（作业／系统／—）；`quiet`（活体／会话／—）；`ends`（活体／会话／—）；`running`（作业／会话／—）；`told`（活体／会话／—） |
| `canvas` | 无 |
| `session-canvas` | 无 |
| `media-canvas` | 无 |
| `drb` | `asleep`（作业／租户／d-gaps）；`busyLater`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`idleLater`（进程自己的／进程／—）；`listeners`（信号／租户／d-gaps）；`pending`（进程自己的／进程／—）；`settleLater`（进程自己的／进程／—）；`settling`（作业／租户／d-gaps）；`wroteWhileSettling`（进程自己的／进程／—） |
| `drb-session` | `OVER`（固定的／进程／—）；`REFUSALS`（固定的／进程／—）；`WORKING`（固定的／进程／—）；`chains`（进程自己的／进程／—）；`held`（进程自己的／进程／—）；`waiting`（进程自己的／进程／—） |
| `drb-resources` | 无 |
| `drb-notification` | `draining`（作业／租户／d-gaps）；`passed`（作业／租户／d-gaps）；`running`（作业／租户／d-gaps） |
| `live` | `NOT_READ`（固定的／进程／—）；`OPS`（固定的／进程／—）；`WHY`（固定的／进程／—）；`known`（进程自己的／进程／—）；`timers`（进程自己的／进程／—） |
| `server-entry` | `mounted`（进程自己的／进程／—）；`unwatched`（进程自己的／进程／—） |
| `identity-access` | 无 |
| `session-access` | `DIAGNOSED`（固定的／进程／—）；`EMPTY_QUEUE`（固定的／进程／—）；`draining`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`landing`（进程自己的／进程／—）；`timers`（进程自己的／进程／—）；`underway`（进程自己的／进程／—）；`waiters`（进程自己的／进程／—） |
| `assets-access` | 无 |
| `human-intervention-access` | `active`（进程自己的／进程／—） |
| `session-diagnostics-access` | `kept`（进程自己的／进程／—）；`receipts`（进程自己的／进程／—）；`records`（进程自己的／进程／—）；`seen`（进程自己的／进程／—） |
| `slash-command-access` | 无 |
| `mcp-access` | 无 |
| `calendar-access` | 无 |
| `schedule-access` | `CONFLICT`（固定的／进程／—）；`INVALID`（固定的／进程／—）；`TERMINAL`（固定的／进程／—）；`UNSUPPORTED`（固定的／进程／—） |
| `notification-access` | `pending`（进程自己的／进程／—） |
| `drb-access` | 无 |
| `live-access` | `AGENT_UNSUPPORTED`（固定的／进程／—）；`held`（进程自己的／进程／—） |
| `media-access` | 无 |
| `workspace-access` | `listeners`（信号／租户／—） |
| `tool-access` | 无 |
| `model-access` | 无 |
| `usage-access` | 无 |
| `canvas-access` | 无 |
| `browser-access` | 无 |
| `computer-access` | `listening`（进程自己的／进程／—）；`watched`（进程自己的／进程／—） |
| `agent-access` | `BASIS`（固定的／进程／—）；`hearers`（活体／会话／—） |
| `interface-access` | `callers`（活体／会话／c-gaps）；`claims`（进程自己的／进程／—）；`timers`（活体／会话／c-gaps）；`watchers`（活体／租户／placement-diff）；`early`（活体／租户／c-gaps）；`looking`（活体／租户／c-gaps） |
| `plugin-access` | `byName`（进程自己的／进程／—）；`byTenant`（活体／租户／plugin-client-members）；`kept`（视图／租户／plugin-client-members）；`last`（进程自己的／进程／—）；`listeners`（活体／租户／plugin-client-members）；`names`（进程自己的／进程／—）；`there`（活体／租户／plugin-client-members）；`warned`（进程自己的／进程／—）；`watched`（进程自己的／进程／—） |
| `plugin-host` | `counts`（进程自己的／进程／—）；`declared`（进程自己的／进程／—）；`kept`（进程自己的／进程／—）；`known`（进程自己的／进程／—）；`latest`（进程自己的／进程／—）；`listeners`（进程自己的／进程／—）；`tenants`（进程自己的／进程／—） |
| `plugin-notification` | `named`（进程自己的／进程／—）；`next`（进程自己的／进程／—）；`none`（进程自己的／进程／—）；`seen`（活体／租户／—）；`seenOf`（进程自己的／进程／—） |
| `plugin-outbound` | `FORBIDDEN`（固定的／进程／—）；`PLAIN_HOSTS`（固定的／进程／—） |
| `plugin-server` | `followed`（视图／租户／plugin-client-members）；`holds`（活体／租户／—）；`membersOf`（进程自己的／进程／—）；`refs`（视图／租户／plugin-client-members）；`risen`（进程自己的／进程／—）；`serving`（活体／租户／c-gaps）；`units`（活体／租户／—）；`wanted`（视图／租户／plugin-client-members） |
| `plugin-storage` | `held`（进程自己的／进程／—）；`queues`（进程自己的／进程／—）；`turns`（进程自己的／进程／—） |
| `page-bundle-access` | `judged`（进程自己的／进程／—） |

## 对外之前过闸

存储的租户域提交生效即答，落盘在过闸时做（[落盘与过闸](../../../packages/storage/SPEC.md#落盘与过闸)）。入口对象 `storageSync` 把各存储提供者的 `sync` 合成一个，在根上提供。下表的行注入它，在各自的那一步之前等它答 `synced`。

| 行 | 过闸的那一步 | 闸拒绝时 |
| --- | --- | --- |
| `server-entry` | 写出每个应答、观察流的每一块 | 应答改答 `unknown` 并关闭连接；观察流断开 |
| `model-records` | 模型请求启动、live 会话打开（发送边界的 `beforeStart`），只同步这个租户 | 物化回执按未确认处理，请求不启动 |
| `tool-bindings` | 启动许可答 `started` 交给执行体（`consume` 与 `inspect`），只同步这个租户；插件的 Web 端口发请求 | 许可答 `unknown`，执行体不进入；端口答 `unavailable` |
| `session-access` | 请求队列日志写 `left` | 不写，这条请求留在队列里，重启后再受理一次 |
| `media-storage-local` | 删字节（`remove`、`abort`） | 答 `unavailable`，字节留着 |
| `session-history-index` | 索引写入（`append`），只同步这个租户 | 答 `unavailable`，索引不前进 |
| `plugin-outbound` | 插件的外呼口发请求 | 不发，口答 `unavailable` |
| `loop-extension` | 给循环拓展的命令一个运行位置 | 答 `unavailable`，命令不进入 |
| `mcp` | OAuth 回调页说「已连接」 | 页面说没有连接 |

不过闸的出站各有理由，登记在仓库规则 `outbound-effects-registered` 的 `OUTBOUND_SITES` 里。三处读过之后定为不过闸：资产上传的暂存目录（它自己不落盘，丢了等于上传过期）、MCP 断开时删保险库里的密钥（事实在而密钥不在读作要重新连接）、live 调用进行中的命令与媒体（在内存里转手，Model 不为它们提交）。

## 运行时对象

下列对象由装配入口提供，不进插件树：

| 对象 | 使用者 | 要求 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| identity 的签发者 | `server-entry` 与各 `*-access` 行（经 `createAccessIdentity` 为登录请求签发代租户行事主体）；装配入口自己（签发系统主体：`SessionInternalPrincipals`、常驻引用读取主体、恢复与扫描的维护者、AD-14 的出站主体、Agent 宿主维护主体） | 装配入口在签发作用域 provide `principalIssuer`，只有 `server-entry` 可见并 `inject`；未提供时 `server-entry` 停在 `PENDING`。装配入口自己持有同一签发者签发系统主体与会话工作主体。identity 的登录流程不持有它（[ID-16](../../../packages/identity/SPEC.md#主体的签发与核验)） |
| identity 的核验器（`principalVerifier`） | `authorization`、`session-ad09`、`session-storage`、`model-records`、`tool-bindings`；`request-context`（按调用现取，账目来源核验）；Tool 运行时组与 Tool 请求来源（经入口对象 `toolClock` 交给 Tool 共享状态的逐次读法） | 入口对象，由装配入口在受信作用域「identity 读口」提供，不进插件树与插件配置。只证明来源，不证明成员资格 |
| `storageHost` | `storage` | 入口对象，只交给 `storage` 行，不进插件树与插件配置。它把存储控制接到装配的有序关闭 |
| `storageSync` | 有对外效果或在存储之外留耐久事实的行：`server-entry`、`model-records`、`tool-bindings`、`session-access`、`media-storage-local`、`session-history-index`、官方 Plugin `goal`、`loop-extension`、`mcp` | 入口对象，在根上 provide，不受信，不进插件树与插件配置。它把各存储提供者控制口的 `sync` 合成一个：行在效果离开进程之前、或据一次提交在存储之外写下耐久事实之前先调它，答 `synced` 才继续，答 `unknown` 就不发。规则归[存储的落盘与过闸](../../../packages/storage/SPEC.md#落盘与过闸) |
| `identityClock` | `identity`（`identity-sql` 插件 `inject`）；`authorization`（`inject`，判定维护授予的到期） | 入口对象，在根上 provide，不受信，不进插件树与插件配置。它是 identity 契约 `./cordis` 的 `IdentityClockService` 子类；两行必须注入它，缺席时停在 `PENDING` |
| `SessionInternalPrincipals` | `session-provider` 的 `sessionPrincipals` | 由装配入口签发，Session 身份桥核实 |
| 会话工作主体（`SessionWorkPrincipals`） | `session-provider` 的 `sessionWorkPrincipals` | 装配入口在会话工作主体作用域 provide。按会话签发前按调用读取 `session-storage` 提供的会话归属读口，核对 tenant 与 session；读口缺席或不符时不签发 |
| `RuntimeContextTrust`、`RequestContextTrust` | `runtime-context`、`request-context` | 装配入口在 Context 信任作用域 provide，两行 `inject` |
| `assemblyLifecycle` | 参加停机的行 | 行经它把自己的句柄（启动、停止、可选的排空）交给包组的监督；交句柄是调用方 fiber 的副作用，fiber 卸载时撤回。行的启动、停机的三步与各步的期限归 [`packages/assembly` 的监督与期限](../../../packages/assembly/SPEC.md#监督与期限)。它不核对名单与阶段，装配入口不提供登记表 |
| 请求上下文信任 | `request-context` | 入口在受信子树装载 `RequestContextTrustService` 的子类，提供 `requestContextTrust`，内容是主体绑定与来源登记授权两个适配。来源登记的放行名单只有一格：`sessionWorkPrincipals` 签发的会话工作主体，以发行固定的 agent-context owner 做 `register`，目标作用域经受信 `sessionScopeLookup` 解出的工作线，须是主体那个会话所属的工作线（会话的归属经受信 `sessionPrincipalBindings` 读），租户须相同；作用域归属读不到时答 `unavailable` 或 `unknown`，不放行。必需注入，缺席时插件停在 `PENDING`。不进插件树，不进插件配置 |
| 运行时上下文信任 | `runtime-context` | 入口在受信子树装载 `RuntimeContextTrustService` 的子类，提供 `runtimeContextTrust`，内容由 `createSessionRuntimeContextTrust` 组合四个端口：`authority` 照请求上下文信任的次序（核验器先答，只放行代租户行事主体，主体的租户等于动作里的租户，再按动作类别放行；表外类别与不带租户的 `revoke` 拒绝，默认拒绝）；`replayFacts` 取 `session-ad03` 提供的 `sessionReplayFacts`，`bindings` 用 `session-ad03` 持有者导出的作用域查找解出工作线，再经受信 `sessionPrincipalBindings` 核对主体的会话属于它；来源缺席时答 `unavailable`；`current` 是进程代次桥，绑定读取行的 fiber，行撤除后此前的答案不当前。必需注入，缺席时插件停在 `PENDING`。不进插件树，不进插件配置 |
| Agent 宿主维护主体 | `agent-host` 的 `agentHostPrincipal` | 由装配入口签发的系统主体，在根上 provide，`agent-host` 静态 `inject`。宿主用它代实例所属租户发布实例、quiesce 实例并在交清后撤登记，每件都按现行规则核 `publish`、`quiesce`、`withdraw`。被拒或不可用时不声称已发布或已回收。不进插件树，不进插件配置 |
| 常驻引用读取主体 | `tool-residency` 的 `toolResidencyPrincipal` | 由装配入口签发的系统主体。桥接插件以调用方类 `maintainer` 调用 `references` 时出示它，作为系统作用域的读取资格。不进插件树，不进插件配置 |
| Deployment scanner principal | `tool-body-sweep`, `tool-records`, `session-provider`, `notification`, `dispatch`, `goal` and `execution-host` only | The entry module `tenantDomainScannerPrincipal` issues the deployment principal that enumerates tenants. The body sweep and the pending scan of the Tool ledger enumerate tenants with it. The `session-provider` row enumerates tenants with it for the startup scan of the Session provider. The `notification` row enumerates tenants with it for the scan of what is due at startup and on its interval. The `execution-host` row enumerates tenants with it to find the only tenant when the desktop is given to none by name. The sweep and the scan run as the Tool runtime and carry no other principal; the principal is not visible to ordinary tools. |
| 派发的系统主体（`dispatchPrincipal`） | `dispatch`、`dispatch-session`、`dispatch-tool` | 由装配入口签发的系统主体，入口对象模块 `dispatchPrincipal` 在受信作用域 provide，只对这三行可见。它持有维护授予表里建会话、送输入、读去向三项用途，每次调用都带被维护的那个租户；别的会话操作被拒 |
| 工作区的系统主体（`workspacePrincipal`） | `workspace-copies` | 由装配入口签发的系统主体，入口对象模块 `workspacePrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里往会话送输入这一项用途，用来把合入没成的话送进会话，每次调用都带被维护的那个租户；别的会话操作被拒 |
| 官方 Plugin 的系统主体（`officialPrincipals`） | 声明了系统组件的官方 Plugin | 由装配入口签发的系统主体，每个声明了的组件一个，入口对象模块 `officialPrincipals` 在受信作用域 provide，按组件名取。各持有的用途是它声明的与列出处写明授予的两者之交；授予由那份 Plugin 的行装上，那一行没装着时被撤销。用途之外的会话操作被拒 |
| 日程的系统主体（`schedulePrincipal`） | `schedule-session` | 由装配入口签发的系统主体，入口对象模块 `schedulePrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里建会话一项用途，每次调用都带那个租户；授予由这一行装上，这一行没装着时被撤销。目标的权限口认它是作业会话的建立者：能读、设、取消、中止，别的都不能。它只对自己建的会话调用：会话的编号由租户与 Job 派生 |
| 通知的系统主体（`notificationPrincipal`） | `notification-session`、`notification` | 由装配入口签发的系统主体，入口对象模块 `notificationPrincipal` 在受信作用域 provide，只对这两行可见。它持有维护授予表里送输入一项用途，每次调用都带那个租户；授予由 `notification-session` 装上，那一行没装着时被撤销。别的会话操作被拒。`notification` 行把它交给来源的每一次拉取，拉取经它开口 |
| Models 的系统主体（`modelToolsPrincipal`） | `model-tools-session` | 由装配入口签发的系统主体，入口对象模块 `modelToolsPrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里送输入一项用途，每次调用都带那个租户；授予由 `model-tools-session` 装上，那一行没装着时被撤销。别的会话操作被拒 |
| 送出迟到结局的系统主体（`toolOutcomesPrincipal`） | `tool-outcomes-session` | 由装配入口签发的系统主体，入口对象模块 `toolOutcomesPrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里送输入一项用途，每次调用都带那个租户；授予由 `tool-outcomes-session` 装上，那一行没装着时被撤销。别的会话操作被拒 |
| Live 的系统主体（`livePrincipal`） | `live` | 由装配入口签发的系统主体，入口对象模块 `livePrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里建会话与送输入两项用途，用来建通话前台、在前台与所接的会话之间转话、交通话输入来源的条目，每次调用都带那个租户；授予由 `live` 装上，那一行没装着时被撤销。别的会话操作被拒 |
| 浏览器的系统主体（`browserPrincipal`） | `browser-access` | 由装配入口签发的系统主体，入口对象模块 `browserPrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里两项用途，每次调用都带那个租户：人接管、锁住或关掉 agent 正在用的一页时，把一条系统消息插进拥有那一页的工作线正在跑的一轮（`session-interrupt`）；人交还或到时交回时送一条输入叫醒它（`session-input`）。消息里没有页面的任何内容。授予由这一行装上，这一行没装着时被撤销。别的会话操作被拒 |
| 桌面的系统主体（`computerPrincipal`） | `computer-access` | 由装配入口签发的系统主体，入口对象模块 `computerPrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里一项用途，每次调用都带那个租户：人熔断、接管、锁住时，把一条系统消息插进被打断的工作线正在跑的一轮（`session-interrupt`），没有在跑的一轮就不送，解锁也不送；当时打断过一轮的，窗口还给它时送一条会叫醒它的（`session-input`）。消息里只有我们自己给窗口的引用，没有应用与窗口的任何内容。授予由这一行装上，这一行没装着时被撤销。别的会话操作被拒 |
| 通知适配的系统主体（`mcpNotificationPrincipal`） | `mcp-notification` | 由装配入口签发的系统主体，入口对象模块 `mcpNotificationPrincipal` 在受信作用域 provide，只对这一行可见。它不持有维护授予表里的任何用途；MCP 的使用资格只多认它这一个系统主体，条件与这个租户的登录相同（接入点归提问的租户持有且启用），每次调用都带那个租户。它是这一行向对端订阅时的订阅者。 |
| DRB 的系统主体（`drbPrincipal`） | `drb-session` | 由装配入口签发的系统主体，入口对象模块 `drbPrincipal` 在受信作用域 provide，只对这一行可见。它持有维护授予表里三项用途，每次调用都带那个租户：列会话目录（`session-directory`）；把一次接手作为输入送给点名的工作线（`session-input`）；读那条输入的去向（`input-fate`），接手的处理状态由此而来，DRB 不另存。授予由这一行装上，这一行没装着时被撤销。别的会话操作被拒：每条工作线的工作快照以它当前会话的协调者主体读 |
| Tool 贡献来源权威（`toolContributionAuthority`） | `tool-bindings`、`tool-host` | 入口在根上装载 `ToolContributionAuthorityService` 的子类。启动时读发行清单 `config/tool-release.json`，按包产物清单重算已安装 tool-definitions 的摘要，全等才得到带发行代次的受信快照。`verify` 只认与快照全等的官方层发行内置作者来源；`admits` 只认本运行的发行登记者。快照不可用时两方法都答 `unavailable`，不放行。不进插件树，不进插件配置 |
| 发行登记者（`toolReleaseRegistrant`） | `tool-host`（作者闭包的 `context.access`）；`toolContributionAuthority` 的 `admits` | 由装配入口签发的系统主体加发行登记租户，在根上 provide。签发方式与常驻引用读取主体相同，二者不互借。不在维护授予表里，登记官方贡献只经 `admits` 放行。不进插件树，不进插件配置 |
| 环境授权、可信作用域绑定与恢复授权 | `execution-environment`；AD-15 另在构造时接收恢复授权 | 入口装载 `ExecutionEnvironmentAuthorityService`、`ExecutionScopeBindingService`、`ExecutionRecoveryAuthorityService` 的子类，提供 `executionEnvironmentAuthority`、`executionScopeBinding`、`executionRecoveryAuthority`。逐次现取，缺席按[环境端口规则](../../../packages/execution/SPEC.md#cordis-装配)不可用 |
| 宿主文件责任域 | `execution-host` | 进程宿主只创建一次，重载仍交同一责任域；插件卸载只退役这一代，不删除原获取与占用。保管：装配入口在第 2 步、装载任何行之前用 `createHostFilesDomain` 创建它，存在入口的进程级状态里，不进插件树与插件配置，不 provide 成服务，进程退出时丢弃。分发：发行代码的工厂绑定表只有一条，把 `execution-host` 映射到宿主提供者工厂与这个责任域；装载器每次装这一行都用同一个责任域调用工厂（见[工厂行](#hostfile-factory-row)）。维护：入口配置 `maintainIntervalMs`（初值 60000）给出间隔，前一次 `maintain()` 返回后才排下一次；抛出时写诊断，循环继续，不当作已结清；`execution-host` 行卸载之后立即补跑一次；有序关闭在停业务之后跑最后一次，剩余份数大于 0 时关闭报告写具名剩余 `host-files-unsettled` 与份数，不写成已结清，也不改变关闭的退出码。配额：入口配置 `quotaDomain`（初值 `host-files`）、按租户上界（初值 64）与全局上界（初值无），创建责任域时交入；M2 读启动时的值，改上界要重启进程 |
| Model 与 Tool 的原事实、权威与时钟适配对象 | `model-host`、`model-instances`、`tool-runtime`、`tool-executor` 等 | 按各成员的唯一服务定义提供；`toolClock` 由 `createLocalToolClock` 构成。Tool 启动权威（资格与推进资格）与启动围栏由同一提供者兑现同一排序域，不以同名键证明同权威：`toolStartAuthority` 与 `toolStartFence` 由 `tool-records` 行在同一插件体里从同一启动协调器的两个视图提供，不是运行时对象；装载器把两键登记为同提供者组 `tool-start`，两键出自不同行时装载前退出码 2 |
| `toolClock` | `tool-executor` | 入口对象，由 `createLocalToolClock` 构成，与 Tool 运行时 bundle 用同一个实例，按运行的根共享 |
| 实例发布核验（`toolPublicationAuthority`） | `tool-instances` | 入口对象，同步核验实例发布：执行的租户合法、实例与代次与句柄一致，且记录仓读到过这个原调用的这次执行与来源证据才答允许，其余答 `denied`。见证只在本进程内 |
| Tool 结果策略 | Tool 宿主的输出适配阶段（`toolResultPolicy`） | 值是 tool-contract 的 `defaultResultPolicy`；无状态，不成行 |
| 游标签名密钥 | `session-storage` | 只经取用入口交入，不进插件配置（[装配边界](../../../packages/session/SPEC.md#存储)） |
| 会话权限写入后端 | `session-storage` | 默认 governance 行按原已登记租户域管理实例并发布后端。每次调用现取后端；同租户共用开启，不同租户独立。composition 停止新受理、等待已开始的开启并调用原关闭；超时保留 incomplete。结算目的地不等待业务开启，避免恢复回入形成等待环。原操作没有已提交的回执时重新核对原登录，已提交的原操作由 Session 按回执认回。 |
| 治理目录主体 | `governance` | 入口用本运行原主体权威签发，固定组件 governanceDirectoryPrincipals 和工作 harness.governance/directory。只接受租户参数，不暴露通用签发者。行只授予本 scope 的 catalog-management，不授予业务调用许可 |
| 听写主体 | `media-engine-transcribe` | 入口用本运行原主体权威签发，固定组件 transcriptionPrincipals 和工作 media-transcription/recording。只接受租户参数，不暴露通用签发者。只用在没有会话发问的那一次听写：Model 认它是可以受理调用的工作主体，别的领域不给它许可 |
| 换说法主体 | `session-access` | 与听写主体同一个做法：固定组件 searchRewordingPrincipals 和工作 history-search-rewording/words，只接受租户参数。人在搜索页找一句话时不在任何会话里，登录又不能受理模型调用，所以替这句话[换说法](../../../packages/session/docs/specs/history-search.md#用别的语言说的)的那一次由它发起。先核过登录能为这个租户行事 |
| 治理安装主体 | `governance` | 入口用本运行原主体权威签发，固定组件 governanceInstallationPrincipals 和工作 harness.governance/installation。只接受租户参数。行按当前可信发行授予精确 contribute、adopt、catalog-management；不代替用户的权限编辑准入或业务许可 |
| 时间源 | 入口提供的各个时钟对象；各行与它们的本地提供者 | 装配入口在本次运行里只建一个，是最先准备好的运行时对象。发行的服务端装配建的是系统时间源；测试装配与实验装配经启动函数交入模拟时间源与它的时钟协议名。入口把它挂在本次运行的根上，各行按自己的作用域读到的就是这一个，再交给本地提供者的定时与周期清扫。不进插件树，不进插件配置，不 provide 成服务。见[时间](time.md#装配) |
| 时钟 | `session-provider`（`sessionClock`）、`agent-host`（`agentClock`）、`model-host`（`modelClock`）、`identity` 与 `authorization`（经入口对象 `identityClock`，不受信，在根上） | 四个时钟对象都从本次运行的时间源适配：读数取它的墙钟，等待用它的「到几点」。会话时钟的采样带时间源的协议名。缺席时按各成员规定返回 `unavailable`。`identity` 的时钟由 identity 自己的 `./cordis` 定义 `identityClock` 提供，装配入口在根上 provide 入口对象，不进受信子树。见 [SessionClock](../../../packages/session/SPEC.md#模式自动归档与冻结) |
| 凭据解析 | `model-host` | 只交凭据引用，不交秘密副本 |
| 供应商传输适配 | `model-host` | 经注入交给 Model 宿主，不设供应商全局键 |

### 工厂行

<a id="hostfile-factory-row"></a>`execution-host` 是唯一的工厂行：装配入口把宿主文件责任域作为工厂参数交给宿主提供者插件工厂，而不是照 [IC-1](../cordis-integration-conventions.md#ic-1) 与 [IC-16](../cordis-integration-conventions.md#ic-16) 的一般做法经服务定义交付。范围只限发行代码工厂绑定表里的这一条；运维者层不能新增工厂行，也不能把工厂导出写到别的行上，违反时装载前退出码 2。它不扩大到别的对象：责任域由装配入口创建，没有产出行；寿命与进程相同，行重载交同一个对象；绑定表写明依赖，装载器静态核对；它是进程内的文件容量与描述符账本，不授予资格，租户与授权仍随每次操作参数进入（[IC-18](../cordis-integration-conventions.md#ic-18)）。别的敏感对象仍走服务定义。

## 桥接责任

下列桥接只能由应用装配承担，因为它们连接两个互不依赖的成员：

| 桥接 | 输入 | 输出 | 失败时 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 授权适配 | 准入输入；identity 的核验器与 `TenantStandingSource` | `AdmissionDecision`；`agentAccessCheck`、`sessionAccessCheck`、`agentActionAdmission` | 读口或核验器不可答时是 `unavailable`，不改写成已知无权 |
| 签发者安装 | identity 的签发者 | `server-entry` 经 `inject` 取得的签发者（签发作用域） | 未安装时 `server-entry` 行停在 `PENDING`；运行中签发失败时按[会话判断次序](../../../packages/access/SPEC.md#判断次序)第 4 步返回 `basis-unavailable` |
| 登录门的证据 | `session-access` 受理普通输入时写下的 `origin`（`owner` 为 `login-entry`，见[普通输入的来源与登录门](runtime-contract-handoff.md#普通输入的来源与登录门)） | Session 在 `startRun` 的提交事务里由存储参加者读首条输入保存的 `origin`，`decide` 核对；装配不另建桥，证据桥与采用来源都不经手 | `origin` 不是登录入口证据时 Session 返回 `login-required`；它不进入公开结果 |
| 采用点冻结判定（装配协调者） | 本次 `SessionAccess` 的租户、常驻工具首次定义 shape 与精确采用事实；登记表快照（`toolBindings`）与重装回答（`toolGenerations`） | 新 Run 与显式 reload 均调用 `planAdoption`，把判定放进候选采用材料；由 `session-provider` 的 C2 提交命令及 `freeze` | 收集依据不可用时不补造判定。`toolGenerations` 缺席或 `ensureLoaded` 答 `unavailable` 时，协调者按暂时失败给替换件，不判冻结。完整失败按[采用点判定](../../../packages/tool/SPEC.md#定义采用与常驻)与 Session 命令契约处理 |
| 定义名映射 | 公开消息的定义名；没给时是部署的缺省定义名 | 官方层与租户层里胜出的那一份定义，官方的与租户的照同一处构造：定义候选；部署的 `runtime`（执行类型、入口契约与 `modes` 的默认值）；起步模型，定义自己写的 `defaultModel` 先于部署的 `initialModelSelection`；定义此刻代表的引用，写了 `inherit` 的展开成官方层此刻的全部；其中标了常驻的。同一处也是 `agent-adoptions` 投影 `agentAdoptions` 的依据 | 没有这个名字时，服务端接入按会话判断次序第 5 步返回 `invalid`；人新建会话点名的不是 master 时也答 `invalid`，正文写 `not-master`；读不到时答依据不可用 |

部署只写怎样跑、缺省是哪一份定义、缺省模型，放在 `agent-adoptions` 行的配置里；有哪些定义不写在配置里，按调用从资产的官方层与租户层读。`agent-adoptions` 用同一处构造提供 `agentAdoptions` 与 `definitionMappings`，`session-access`、`schedule-access` 按调用读取，`adoption-sources` `inject` 它，都不另读一份配置。官方层里有一份定义不成立时，问到定义的调用出错并写明是哪一份。`modes` 的默认值来自部署的 `runtime`，不读取租户设置。

换一版发行常常改掉一条官方定义，它的候选随之变了；可还在跑的 execution 恢复、接管时沿原采用（[Agent 规格「扩展与卡片」](../../../packages/agent/SPEC.md#扩展与卡片)「定义不带版本」一条），要按原来的精确候选取回定义。所以 `agent-adoptions` 行把服务过的每一份官方定义按精确候选存在状态根的 `served-definitions` 目录里（入口对象 `servedDefinitions` 给出，与游标签名密钥一样取自状态根）：官方层每换一次，先存下它的全部定义再拿来用；按候选读时先查官方层此刻的，查不到再读存下的。存下的是定义本身，怎样跑照当下的部署；它照定义的同一套核对读回，读不出或不是问的那个候选答不可用，从没存过的答没有这份采用。这是[采用协调](../../domains/assembly-and-handoff/adoption-coordination.md)里 KL-3 交给应用的保留义务；存下的不回收（同页 AC-14）。存不下、或部署没给出这个入口对象时，这一行 `FAILED`。登录门与定义名映射的公开一侧见[公开接入与宿主](runtime-contract-handoff.md#公开接入与宿主)。

装配协调者是 `adoption-sources` 行的适配器，不新开行。它按调用现取 `toolBindings`（`snapshot(access)`，`access` 是本次的 `SessionAccess`，不用系统作用域取登记表）与 `toolGenerations`，经 `SessionAdoptionSource` 的 `plan(access, { recorded, capabilities })` 把事实交给 Session：C2 在 `startRun` 前调用它，判定经 `ResidentAdoption` 的 `verdict` 槽进入；槽只加在 `startRun` 与 `reload` 的输入上，`create` 不加；`decide` 读到 `verdict` 即答 `frozen{verdict}`，不提交。采用点发现某能力在登记表里没有胜出者时，适配器带本租户 `access` 与该能力的 `ToolAuthority` 调 `ensureLoaded`；同能力只有一份 live 且非 draining 的条目时取它，多于一份答 `unavailable`，不用 `ordinal` 选版。重装（已冻结后 `planAdoption` 答 `reload`）恒答 `unavailable` 并给替换件。

装配协调者在新 Run 与显式 reload 的采用点，按本次 `SessionAccess` 的租户收集采用事实并调用 Tool 的纯函数 `planAdoption`，把冻结判定放进候选采用材料。它不经驻留动作端口回送。Session 的 C2 协调器取得材料，以同一会话、同一 `SessionAccess` 和调用方类 `coordinator` 提交 `startRun` 或 `reload`；得到 `frozen` 后用同一判定提交 `freeze`。`create` 的材料不带冻结判定，换代协调者的 `sweep` 也不判冻结。顺序与 `maintainer` 分支的边界见[冻结判定路径](tool-runtime.md#冻结判定只随采用材料到达)。

## 租户到事务域的目录

存储只把事务域绑定当作不透明分区键的守卫，一个事务域只服务一个租户（[存储契约](../../../packages/storage/SPEC.md#事务域的打开与迁移)）。目录由应用装配维护：

- 推导规则：每个租户一个事务域，事务域标识由租户的 tenantCodec 文本按 `session-storage` 行配置的规则推导。运行时新建的租户不需要改配置。
- 一租户一事务域：Model 与 Tool 的耐久记录仓（`model-records`、`tool-records` 行）与会话日志在同一事务域，共用该事务域的写队列。它们经受信的 `tenantDomainLookup` 取得已登记租户的事务域，没有登记时不写入、不触发登记；它们的参加者与迁移材料进入下一条的组合登记。写队列争用是已知限制；存储测量超过阈值时重开分域。
- 组合登记：目录的解析有两个入口，谁先到谁登记，后到的看到已登记。一是会话存储组合内的 Session SQL 在 `create` 提交通过 `sessionAccessCheck`、且目录已发布的快照里没有该租户时调用；二是 governance 行的[租户层设置读写面](#tenant-settings)准入调用者之后经 `tenantDomainRegistration` 调用。解析先以该租户、推导出的事务域和配置的组合版本调用 `registerCombination`。参加者清单与登记材料（参加者模块与迁移片段）取自会话日志存储提供者的公开导出，以及 Model 与 Tool 耐久记录仓实现的公开导出。`agent-journal` 与 Session 共用同一日志发布根，每个事务域只登记一个组合；生产存储的具体参加者材料由其实现拥有者交付。`session-handoff` 的准入记录是 `execution-record` 参加者的新独立表与迁移，`model` 参加者与 `modelStorageMaterials()`、Tool 记录仓的 `tool` 参加者与迁移也并入这次登记，组合版本随之更换（发行现为 `session-composite/4`）；M2 无发行，开发环境清存储根。已登记租户由 `session-storage` 行在启动时逐个确认当前组合登记，全部成功后才发布服务；失败、最终未知或依赖撤除阻止发布。此屏障不等于 Tool 历史结果已转换。应用成员在构建时导入材料，不经插件树，也不另写一份名字。登记成功、该事务域的迁移片段按存储契约的期望 XP-5 执行完毕之后，才返回事务域；所以第一次提交之前登记与迁移都已完成。再次登记同一组合是幂等的；参加者清单与已登记的不一致时得到 `registration_conflict`，解析返回 `unavailable` 并报告诊断。读取与其他提交只查已发布快照，不登记、不迁移。`agent-host` 的 `jointCommits` 是共同提交的种类，另行与 Journal 提供者核对，不与这份名字清单比较。
- 登记表：目录在第一次登记成功、返回事务域之前，把该租户写进登记表。登记表是存储根目录下由应用装配持有的一个文件，以先写临时文件、刷盘、再改名并刷盘目录的方式整体替换；它不是事务域，不经存储契约，只记租户的 tenantCodec 文本。登记表只记解析过的租户，不按 identity 核对租户是否存在：[TenantStandingSource](../../../packages/identity/SPEC.md#资格与当前资格读口) 不区分未知租户与非成员，而进入 Session 的租户已经经过身份桥的资格判断。登记表只增不删、不改。
- 系统读取：Session SQL 经会话存储组合闭包内的只读快照遍历全部已登记租户的事务域（[XP-6](../../../packages/session/SPEC.md#存储)），不经 `tenantDomains`。目录缺席、重建中或任何事务域不可读时，`references` 与 `releasedScopes` 返回 `unavailable`，不返回空页或部分租户；AD-15 的重新释放保留任务并重试，换代协调者不能据此撤贡献。未登记租户的读取不触发登记。`agent-journal` 写共同提交之前，经受信的 `tenantDomainLookup` 取得已登记租户的事务域；没有登记时不写入、不触发登记。
- 启动扫描与周期扫描的扫描者以部署扫描主体调用 `tenantDomains.enumerate`，取得一个修订的完整租户集合，再逐个租户读 `pending`。一轮只覆盖该修订的集合，扫描中目录变化不重启本轮；之后登记的租户由它的首次提交叫醒与下一轮覆盖。登记表丢失或损坏时，按存储根目录下的事务域文件重建；重建完成之前启动扫描不开始。重建有两个前提：存储提供者的文件名能还原事务域标识，推导规则能从事务域标识还原租户。前提不成立时，登记表丢失只能人工恢复。
- 隔离：本部署每个事务域一个数据库文件。写者 Worker 是否按租户分开归存储提供者；不分开时，按[存储契约](../../../packages/storage/SPEC.md#写者读屏障与-worker)记为该部署的已知限制。

### 治理材料与租户组合

默认 `storageHost` 在核心材料之外合入 Governance、Assets、prepared Settings 与应用的治理投影。应用只消费各拥有者公开导出的材料；不同时安装 Settings 原修改写者和 prepared 写者。prepared Settings 显式启用原组织来源捕获实现。governance 行将来源组合登记在 system.settings，并将目录读者登记在原租户域；来源与目录终态仍由原提供者拥有。Tool 发行材料的协议钉住已核验代次，发行不可用仅使依赖它的治理组合不可登记，不阻止原 Session 存储装配。

核心会话组合仍取原参加者，摘要不因目录中新增未选材料而变化。治理组合分别检查事实依赖、唯一表拥有者和迁移闭包；在租户原事务域显式登记，重复登记遵循 SQL 契约。材料与组合描述不产生资产持有、声明采用或用户许可。实际租户实例、来源路由及结算寿命由治理装配拥有。默认发行安装治理行，由租户宿主按需开启实例并保管其关闭责任。

## 替身与真件

切换在插件树的行上完成：替身只用在验证里，发行装配走真件。

| 能力 | 替身 | 真件 | 切换的行 |
| ---------------- | ------------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------- |
| 注册、登录与识别 | identity 的 `./testing` 替身 | identity 持久提供者 | `identity` |
| 准入 | `decideAdmission` 与测试读口 | 授权适配插件与 identity 真实读口 | `authorization` |
| 会话操作 | 各契约成员的 `./testing` 替身 | Session 实现、存储与适配 | `session-storage`、`session-provider`、`session-ad*` |
| Agent 推进与回复 | Agent 契约的 `./testing` 替身 | Agent 宿主与 Journal | `agent-journal`、`agent-host` |
| 模型调用 | model-contract 的脚本化提供者 | `pi-ai-openai`、`pi-ai-anthropic` 与 `pi-ai-qwen` 经 `model-host` | `model-host` |
| 公开接入 | public-contract 的纯函数与进程内环回 | `server-entry` 的管道加各 `*-access` 行，经 HTTP | `server-entry`、`*-access` |

替身只证明契约形状与判断次序，不证明持久性、跨进程主体来源、同一事务域的共同提交或真实供应商行为。
