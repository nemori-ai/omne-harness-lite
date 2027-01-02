# 全部词条索引

**查重从这里开始。**加任何一个新词之前，先在这一页搜一遍——
**连[弃用说法](conventions.md#一个词条长什么样)一起搜**。

> **词条索引不是定义。**每行末那句话只是**认出它**用的，
> **定义在各卷里**，以那里的为准。
> 加、改、废一个词条时**同步改这一页**——它与分卷是否一致由对账器守着；
> 怎么加、怎么改，加载 `ubiquitous-language` skill（谁该加载见 [AGENTS.md](AGENTS.md)）。

## [架构内核与扩展](terms/architecture-core-and-extension.md)

**这个系统哪一部分立规矩，其余部分怎么建在它之上。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-architecture-core](terms/architecture-core-and-extension.md#ul-architecture-core--架构内核--architecture-core) | 架构内核 | Architecture Core | 立规矩的那一部分，**与 Cordis 的「内核层」不是一回事**；旧说法 ~~harness core~~ |
| [UL-capability-seam](terms/architecture-core-and-extension.md#ul-capability-seam--能力接缝--capability-seam) | 能力接缝 | Capability Seam | 一项可替换能力在装配上接进来的位点，**服务定义、提供者、消费者三个角色合起来才算**；旧说法 ~~seam~~ |
| [UL-cordis-service-definition](terms/architecture-core-and-extension.md#ul-cordis-service-definition--cordis-服务定义--cordis-service-definition) | Cordis 服务定义 | Cordis Service Definition | 接缝里占定服务键、给出形状的那个角色，**每个接缝恰一个**；只有类型不占键的不算 |
| [UL-cordis-service-provider](terms/architecture-core-and-extension.md#ul-cordis-service-provider--cordis-服务提供者--cordis-service-provider) | Cordis 服务提供者 | Cordis Service Provider | 接缝里在服务键上兑现能力的那个角色，**不是模型「供应商」**；旧说法 ~~服务提供者~~（裸写） |
| [UL-cordis-service-consumer](terms/architecture-core-and-extension.md#ul-cordis-service-consumer--cordis-服务消费者--cordis-service-consumer) | Cordis 服务消费者 | Cordis Service Consumer | 接缝里按服务键取用能力的那个角色；直接 import 函数不经服务键的不算 |
| [UL-cordis-plugin-tree](terms/architecture-core-and-extension.md#ul-cordis-plugin-tree--cordis-插件树--cordis-plugin-tree) | Cordis 插件树 | Cordis Plugin Tree | 一个进程启动时挂上的全部 Cordis 插件及配置，**由插件树层叠出，不随租户或会话变** |
| [UL-plugin-tree-layer](terms/architecture-core-and-extension.md#ul-plugin-tree-layer--插件树层--plugin-tree-layer) | 插件树层 | Plugin Tree Layer | 叠成插件树的一级数据，**本版恰两格：发行层、运维者层**；不是作用域层 |
| [UL-public-protocol](terms/architecture-core-and-extension.md#ul-public-protocol--公开协议--public-protocol) | 公开协议 | Public Protocol | 一个领域对外的一整套操作与公开观察，有名字和主版本；入口上可被指名的位点，**同名同主版本至多挂一份接入贡献**；弃用 ~~治理位置~~ 这一类「某某位置」的叫法 |
| [UL-access-contribution](terms/architecture-core-and-extension.md#ul-access-contribution--接入贡献--access-contribution) | 接入贡献 | Access Contribution | 接入插件挂到入口登记表上的那一包：协议契约加处理函数与帧来源；随插件挂上与撤下，**有贡献不等于开放** |
| [UL-extension-point](terms/architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point) | 拓展点 | Extension Point | 一个领域声明的、别的领域可以往里放东西的具名位点；统称，登记表、界面插入位置、Loop 拓展点各是一种 |
| [UL-extension-contribution](terms/architecture-core-and-extension.md#ul-extension-contribution--拓展贡献--extension-contribution) | 拓展贡献 | Extension Contribution | 一个领域往一个拓展点里放的一项，随它的 Cordis 作用域挂上与撤下；统称，**有贡献不等于许用** |
| [UL-extension-contract](terms/architecture-core-and-extension.md#ul-extension-contract--拓展契约--extension-contract) | 拓展契约 | Extension Contract | 一个领域公开的全部拓展点的声明，回答「别的领域怎样拓展它」 |
| [UL-declared-shape](terms/architecture-core-and-extension.md#ul-declared-shape--声明形状--declared-shape) | 声明形状 | Declared Shape | 说清一样东西长什么样的一份数据，到字段、到函数的入参与返回；拥有者写一次，说明、核对、原因都从它算出；**不是规则语言，不是 JSON Schema** |
| [UL-recent-failures](terms/architecture-core-and-extension.md#ul-recent-failures--最近失败原因--recent-failures) | 最近失败原因 | Recent Failures | 一个租户的一份贡献的代码最近出的错留下的有上限的记录；只给持有它的租户读，**不是事实源，调用方的答复里不带它** |

## [主体与归属](terms/subjects-and-ownership.md)

**谁在用这个系统，东西归谁。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-account](terms/subjects-and-ownership.md#ul-account--账号--account) | 账号 | Account | 自然人的产品身份，只管标识、鉴权、聚合 |
| [UL-login-identifier](terms/subjects-and-ownership.md#ul-login-identifier--登录标识--login-identifier) | 登录标识 | Login Identifier | 账号的对外名字，**部署内唯一、注册时定**；**只指认，不证明持有** |
| [UL-login-state](terms/subjects-and-ownership.md#ul-login-state--登录状态--login-state) | 登录状态 | Login State | 鉴权意义上的一次登录，**不是会话**；退出只失效这一个，**同账号的有效登录状态可被逐个列出与撤销** |
| [UL-restricted-login](terms/subjects-and-ownership.md#ul-restricted-login--受限登录--restricted-login) | 受限登录 | Restricted Login | 人为外面的 agent 签发的一份登录，只能做与拓展有关的事，带着起好的名字；**不是沙箱** |
| [UL-organization](terms/subjects-and-ownership.md#ul-organization--组织--organization) | 组织 | Organization | 一个协作范围，能容纳多个账号 |
| [UL-organization-name](terms/subjects-and-ownership.md#ul-organization-name--组织名称--organization-name) | 组织名称 | Organization Name | 中心保存的组织显示属性；同名可共存，不授予权限 |
| [UL-personal-organization](terms/subjects-and-ownership.md#ul-personal-organization--个人组织--personal-organization) | 个人组织 | Personal Organization | 注册时自动产生、不能邀请人的那一个 |
| [UL-team-organization](terms/subjects-and-ownership.md#ul-team-organization--团队组织--team-organization) | 团队组织 | Team Organization | 个人组织之外的所有组织 |
| [UL-parent-organization](terms/subjects-and-ownership.md#ul-parent-organization--上级组织--parent-organization) | 上级组织 | Parent Organization | 一项属性，不是一层，也不带来继承 |
| [UL-ancestor-chain](terms/subjects-and-ownership.md#ul-ancestor-chain--上级链--ancestor-chain) | 上级链 | Ancestor Chain | 顺着上级往上那条链，**不含自己**；「有共同上级」= 各自算进来后两条链有交集 = 同一棵隶属树，那就是资产流转的边界 |
| [UL-offer](terms/subjects-and-ownership.md#ul-offer--邀约--offer) | 邀约 | Offer | 要对方点头才生效的那类东西的**统称**，**当前四样、各是一个对象**；**只归类，四样不共享身份机制** |
| [UL-invitation](terms/subjects-and-ownership.md#ul-invitation--邀请--invitation) | 邀请 | Invitation | 发给某个账号的加入邀约，**接受即产生租户**；**会过期** |
| [UL-affiliation-request](terms/subjects-and-ownership.md#ul-affiliation-request--隶属请求--affiliation-request) | 隶属请求 | Affiliation Request | 发给另一个组织的建立隶属邀约，**接受即填上上级组织属性、不产生租户**；**与邀请是两种对象，只是过期规则相同** |
| [UL-tenant](terms/subjects-and-ownership.md#ul-tenant--租户--tenant) | 租户 | Tenant | (组织, 账号) 这一组合，归属与隔离的单位 |
| [UL-tenant-workspace-relation](terms/subjects-and-ownership.md#ul-tenant-workspace-relation--租户工作区关系--tenantworkspace-relation) | 租户—工作区关系 | Tenant–Workspace Relation | 记录租户对工作区的关系；Host 区分治理所有者与参与者，登记外部仓库仅有参与者 |
| [UL-workspace-super-administrator](terms/subjects-and-ownership.md#ul-workspace-super-administrator--工作区超级管理员--workspace-super-administrator) | 工作区超级管理员 | Workspace Super Administrator | 治理所有者授予某参与者租户的工作区超管角色；可授予参与、移除参与者、销毁，不能转授 |
| [UL-membership-standing](terms/subjects-and-ownership.md#ul-membership-standing--成员资格效力--membership-standing) | 成员资格效力 | Membership Standing | 这个租户此刻算不算数，**只有有效/无效两个取值**；**「目标范围不可用」不是第三个取值，那是失败** |
| [UL-current-standing](terms/subjects-and-ownership.md#ul-current-standing--当前资格--current-standing) | 当前资格 | Current Standing | 对一个租户在读取那一刻的成员资格效力、租户角色与具名资格的一次读数；**一次读数不是许可**，读不到是失败 |
| [UL-current-tenant-identity](terms/subjects-and-ownership.md#ul-current-tenant-identity--当前租户身份--current-tenant-identity) | 当前租户身份 | Current Tenant Identity | 登录状态上的一项选择，**创建那一刻被捕获，之后切换不影响已创建的** |
| [UL-tenant-role](terms/subjects-and-ownership.md#ul-tenant-role--租户角色--tenant-role) | 租户角色 | Tenant Role | 租户在其组织内当前能做什么 |
| [UL-super-administrator](terms/subjects-and-ownership.md#ul-super-administrator--超级管理员--super-administrator) | 超级管理员 | Super Administrator | 一个组织内的最高治理角色，**不是平台管理员** |
| [UL-deployment-operator](terms/subjects-and-ownership.md#ul-deployment-operator--运维者--deployment-operator) | 运维者 | Deployment Operator | 握着一次治理中心部署的人，**不是账号、不是租户角色，产品不记它是谁**；对治理事实没有门 |
| [UL-acting-for-tenant-principal](terms/subjects-and-ownership.md#ul-acting-for-tenant-principal--代租户行事主体--acting-for-tenant-principal) | 代租户行事主体 | Acting-for-Tenant Principal | 代表一个明确租户行事的主体：实际代行者、租户、原工作关联；**没有不带租户的形式，签发与核验只证明来源** |
| [UL-system-principal](terms/subjects-and-ownership.md#ul-system-principal--系统主体--system-principal) | 系统主体 | System Principal | 不代表任何租户的内部调用主体，由部件名指明；**系统作用域不自动授予业务正文读取或代租户访问** |
| [UL-session-work-principal](terms/subjects-and-ownership.md#ul-session-work-principal--会话工作主体--session-work-principal) | 会话工作主体 | Session Work Principal | 原工作关联属于某个会话的代租户行事主体；**签发前核对会话归属，不符不签发** |
| [UL-bound-outside-account](terms/subjects-and-ownership.md#ul-bound-outside-account--绑定的外部账号--bound-outside-account) | 绑定的外部账号 | Bound Outside Account | 另一个平台上认作某个租户身份本人的账号；**不是登录，只证明话是本人说的** |

## [作用域与求值](terms/scope-and-resolution.md)

**一个值是怎么被算出来的。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-scope-layer](terms/scope-and-resolution.md#ul-scope-layer--作用域层--scope-layer) | 作用域层 | Scope Layer | 身份带来的出厂默认 / 组织级 / 租户级 / 会话级这四层；**设置这一维还多一格所选资源**；资产归属层序上的一格另叫来源层 |
| [UL-scope-layer-identity](terms/scope-and-resolution.md#ul-scope-layer-identity--作用域层身份--scope-layer-identity) | 作用域层身份 | Scope Layer Identity | 一格由哪重身份充当：组织 / 租户 / 工作线；**出厂默认那一格没有身份**，**所选资源与工作区都不在其列** |
| [UL-source-layer](terms/scope-and-resolution.md#ul-source-layer--来源层--source-layer) | 来源层 | Source Layer | 资产归属层序上的一格：官方、组织、租户或工作区；**不是作用域层**，Tool 登记键的一个分量 |
| [UL-workspace](terms/scope-and-resolution.md#ul-workspace--工作区--workspace) | 工作区 | Workspace | 带身份、跨会话持续的完整资源聚合包；Host 有治理所有者，登记外部仓库均为参与者，可有多个地址与实例 |
| [UL-selected-resource](terms/scope-and-resolution.md#ul-selected-resource--所选资源--selected-resource) | 所选资源 | Selected Resource | 一段对话此刻选用的那一样资源：一个工作区或一份 DRB，至多一样；工作目录、所选资源层与设置那一格都从它来；**不是订阅** |
| [UL-selected-resource-layer](terms/scope-and-resolution.md#ul-selected-resource-layer--所选资源层--selected-resource-layer) | 所选资源层 | Selected Resource Layer | 资产与设置求值里最具体的那一格，由所选资源填；是 DRB 时按成员次序给候选，同一能力取靠前的；**不是来源层** |
| [UL-workspace-instance](terms/scope-and-resolution.md#ul-workspace-instance--工作区实例--workspace-instance) | 工作区实例 | Workspace Instance | 工作区在部署节点上的装载结果，供会话和 agent 工作；同一工作区可有多个 |
| [UL-workspace-attachment](terms/scope-and-resolution.md#ul-workspace-attachment--工作区附着--workspace-attachment) | 工作区附着 | Workspace Attachment | 工作区在某部署节点上一次装载的引用：实例标识与装载依据；**不是附件，不许简称 attachment** |
| [UL-workspace-address](terms/scope-and-resolution.md#ul-workspace-address--工作区地址--workspace-address) | 工作区地址 | Workspace Address | 找到或访问工作区/实例的本地或远端地址；有提供者类型，不是工作区身份或访问凭据 |
| [UL-workspace-category](terms/scope-and-resolution.md#ul-workspace-category--工作区类别--workspace-category) | 工作区类别 | Workspace Category | 工作区的资源与治理语义类别，不等于地址提供者 |
| [UL-content-convention](terms/scope-and-resolution.md#ul-content-convention--内容约定--content-convention) | 内容约定 | Content Convention | 子目录里的内容按什么章法组织的公开名字；最近的上级声明算，缺省是代码；**不授予能力，不改权限** |
| [UL-isolated-copy](terms/scope-and-resolution.md#ul-isolated-copy--隔离副本--isolated-copy) | 隔离副本 | Isolated Copy | 从某一刻铺出来给一条工作线单独改的工作区实例；**只隔文件，不是沙箱** |
| [UL-copy-checkpoint](terms/scope-and-resolution.md#ul-copy-checkpoint--副本检查点--copy-checkpoint) | 副本检查点 | Copy Checkpoint | 副本或它的源某一刻整棵目录的不可变样子；**不是 Git 提交，不进用户的仓库** |
| [UL-copy-landing](terms/scope-and-resolution.md#ul-copy-landing--副本的合入--copy-landing) | 副本的合入 | Copy Landing | 系统先在副本里合好、验过，再原样写回源；撞上时源不动，退给做它的 agent；旧说法 ~~副本的收下~~ |
| [UL-workspace-address-provider](terms/scope-and-resolution.md#ul-workspace-address-provider--工作区地址提供者--workspace-address-provider) | 工作区地址提供者 | Workspace Address Provider | 提供地址的 Omne Host、GitHub、Obsidian、Office 365 等外部系统或宿主类型 |
| [UL-workspace-management-type](terms/scope-and-resolution.md#ul-workspace-management-type--工作区管理类型--workspace-management-type) | 工作区管理类型 | Workspace Management Type | 工作区在物理上是哪一种资源；已支持文件系统型和 Git 型；治理规则不随它变 |
| [UL-filesystem-workspace](terms/scope-and-resolution.md#ul-filesystem-workspace--文件系统型工作区--filesystem-workspace) | 文件系统型工作区 | Filesystem Workspace | 物理上是一个目录范围；登记只加逻辑治理，不改内容 |
| [UL-git-workspace](terms/scope-and-resolution.md#ul-git-workspace--git-工作区--git-workspace) | Git 工作区 | Git Workspace | 文件系统型工作区的拓展：目录又是 Git 工作副本，有提交可指，同仓库的工作副本可关联成多个实例 |
| [UL-workspace-shared-directory](terms/scope-and-resolution.md#ul-workspace-shared-directory--工作区共享目录--workspace-shared-directory) | 工作区共享目录 | Workspace Shared Directory | 实例下的 `.omne`，共享资产、配置与规范，变更进入共享同步 |
| [UL-workspace-local-directory](terms/scope-and-resolution.md#ul-workspace-local-directory--工作区本地目录--workspace-local-directory) | 工作区本地目录 | Workspace Local Directory | 实例下的 `.omne.local`，实例本地定制，同能力资产优先，不进入共享同步 |
| [UL-workspace-participation-restriction](terms/scope-and-resolution.md#ul-workspace-participation-restriction--工作区参与限制--workspace-participation-restriction) | 工作区参与限制 | Workspace Participation Restriction | 组织按范围限制工作区写入与维护；启用时外部仓库不进入工作区装配，普通目录及原有读取资格不变 |
| [UL-scoped-object](terms/scope-and-resolution.md#ul-scoped-object--范围化对象--scoped-object) | 范围化对象 | Scoped Object | 归属于某一层、参与求值的那类对象 |
| [UL-capability-identifier](terms/scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier) | 能力标识 | Capability Identifier | 判定两个对象能否互相覆盖的那个标识，资产上是**类别 ＋ name**；模型档案以路由名充当 |
| [UL-scope-evaluation](terms/scope-and-resolution.md#ul-scope-evaluation--作用域求值--scope-evaluation) | 作用域求值 | Scope Evaluation | 沿层算出这次实际生效的那一份 |
| [UL-scope-composition-semantics](terms/scope-and-resolution.md#ul-scope-composition-semantics--作用域合成语义--scope-composition-semantics) | 作用域合成语义 | Scope Composition Semantics | 覆盖 / 收窄 / 组合三种 |
| [UL-two-pass-resolution](terms/scope-and-resolution.md#ul-two-pass-resolution--两轮求值--two-pass-resolution) | 两轮求值 | Two-Pass Resolution | 先算哪个资产，再算它的属性项 |
| [UL-adoption-change-counter](terms/scope-and-resolution.md#ul-adoption-change-counter--采用变更计数--adoption-change-counter) | 采用变更计数 | Adoption Change Counter | 来源拥有者按作用域维护的单调计数；**全部相同就不必重新求值** |
| [UL-source-adoption-record](terms/scope-and-resolution.md#ul-source-adoption-record--来源采用记录--source-adoption-record) | 来源采用记录 | Source Adoption Record | 工作区按调用方给的键记下的一次来源读取；同一个键永远指向同一份 |
| [UL-validated-assembly-candidate](terms/scope-and-resolution.md#ul-validated-assembly-candidate--已校验装配候选--validated-assembly-candidate) | 已校验装配候选 | Validated Assembly Candidate | 入口之前预先算好并校验的装配结果；**只在入口成为采用依据** |
| [UL-immutable-marker](terms/scope-and-resolution.md#ul-immutable-marker--不可覆盖标记--immutable-marker) | 不可覆盖标记 | Immutable Marker | 把「默认这样」变成「必须这样」的那个标记 |
| [UL-attribute-assignment](terms/scope-and-resolution.md#ul-attribute-assignment--属性配值--attribute-assignment) | 属性配值 | Attribute Assignment | 一份资产持有上、一个属性项的一个值，**设置与权限真正被读写的最小单位** |
| [UL-attribute-projection](terms/scope-and-resolution.md#ul-attribute-projection--属性投影--attribute-projection) | 属性投影 | Attribute Projection | 「组织的设置」是视图不是对象 |
| [UL-permission-bound](terms/scope-and-resolution.md#ul-permission-bound--权限界--permission-bound) | 权限界 | Permission Bound | 一层在一项权限上**锁下的允许集合**，配成「禁止」的锁不锁都算；各层取交集，突破不了 |
| [UL-permission-pick](terms/scope-and-resolution.md#ul-permission-pick--权限挑选--permission-pick) | 权限挑选 | Permission Pick | 不锁的那个配值，**只在界里挑一个**；从最具体一层往外取第一个落在界内的 |
| [UL-legal-target-set](terms/scope-and-resolution.md#ul-legal-target-set--合法目标集合--legal-target-set) | 合法目标集合 | Legal Target Set | 能切到的路由名：每个名字取范围链上胜出的那一条，胜出行在册 ∩ 范围允许 ∩ 兼容模态投影，**每次现算、只收不放**；切到它里面的不得拒绝 |
| [UL-model-display-list](terms/scope-and-resolution.md#ul-model-display-list--模型展示列表--model-display-list) | 模型展示列表 | Model Display List | **合法目标 ∪ 当前选中**，外加被盖住的同名条目（只作标注、选不了）；一个路由名能选的只有胜出的那一行；选中那条用不上也留着并标明原因 |
| [UL-runtime-context](terms/scope-and-resolution.md#ul-runtime-context--运行时-context--runtime-context) | 运行时 context | Runtime Context | **一块块就地更新的数据**，在 agent loop 内被**模型/工具/拓展点**消费；旧说法 ~~会话上下文感知域~~ |
| [UL-runtime-context-registration](terms/scope-and-resolution.md#ul-runtime-context-registration--运行时-context-注册--runtime-context-registration) | 运行时 context 注册 | Runtime Context Registration | 作用域持有者为一个作用域固定的块与绑定清单，**身份是作用域加块键**；说「这里有这一块」，不是它的值 |
| [UL-context-block](terms/scope-and-resolution.md#ul-context-block--runtime-context-块--context-block) | runtime context 块 | Context Block | runtime context 里可单独指认的单位：一个作用域里按块键识别的一份**当前值**；不是内容块 |
| [UL-supplied-block](terms/scope-and-resolution.md#ul-supplied-block--供给块--supplied-block) | 供给块 | Supplied Block | **一个**生产者供值、读者只读的块（父：runtime context 块） |
| [UL-contributed-session-block](terms/scope-and-resolution.md#ul-contributed-session-block--会话贡献块--contributed-session-block) | 会话贡献块 | Contributed Session Block | 别的领域或一份 Plugin 经 `session.context-blocks` 放进会话作用域的供给块（父：供给块） |
| [UL-stateful-block](terms/scope-and-resolution.md#ul-stateful-block--状态块--stateful-block) | 状态块 | Stateful Block | 多参与者提更新、按合并规则合并、持有者步提交写成事实的块（父：runtime context 块） |
| [UL-context-block-descriptor](terms/scope-and-resolution.md#ul-context-block-descriptor--块声明--context-block-descriptor) | 块声明 | Context Block Descriptor | 语义拥有者发布的一种块的静态说明，**一个块键只有一份**；不安装块也不授权读 |
| [UL-context-need](terms/scope-and-resolution.md#ul-context-need--上下文需要--context-need) | 上下文需要 | Context Need | 消费者在自己定义里写的「我要一个这样形状的值」，**不点名块键** |
| [UL-need-binding](terms/scope-and-resolution.md#ul-need-binding--需要绑定--need-binding) | 需要绑定 | Need Binding | 集成方在注册时写的「这条需要由哪一块满足，怎样翻译」 |
| [UL-producer-handle](terms/scope-and-resolution.md#ul-producer-handle--生产者句柄--producer-handle) | 生产者句柄 | Producer Handle | 生产者登记后拿到的带**代际**的代表：发布、失效、撤销；旧代晚到不采用 |
| [UL-read-eligibility](terms/scope-and-resolution.md#ul-read-eligibility--读取资格--read-eligibility) | 读取资格 | Read Eligibility | 持有者签发给一次绑定的材料：作用域、消费者类、主体与租户、允许的键与需要绑定；可撤销，可重签取代；**不从运行环境推断** |
| [UL-bound-reader](terms/scope-and-resolution.md#ul-bound-reader--绑定读者--bound-reader) | 绑定读者 | Bound Reader | 按一份资格建立的读取入口，消费者类固定，读到自己声明的形状，每次读重核资格 |
| [UL-context-update](terms/scope-and-resolution.md#ul-context-update--上下文更新--context-update) | 上下文更新 | Context Update | 对状态块提出的一条局部更新，**是提案不是事实** |
| [UL-step-commit](terms/scope-and-resolution.md#ul-step-commit--步提交--step-commit) | 步提交 | Step Commit | 持有者在步边界把该步全部更新合并成的一份结果并写成事实，**一步一份** |
| [UL-change-material](terms/scope-and-resolution.md#ul-change-material--变化材料--change-material) | 变化材料 | Change Material | 块变化后交给持有者变化消费路径的输入：键、前后修订、按资格过滤的前值；**不是提醒本身** |
| [UL-scope-ref](terms/scope-and-resolution.md#ul-scope-ref--作用域引用--scope-reference) | 作用域引用 | Scope Reference | 指向一个作用域的不透明引用，可带父引用；持有者不解释它是租户、会话还是运行 |
| [UL-tenant-level-scope](terms/scope-and-resolution.md#ul-tenant-level-scope--租户级作用域--tenant-level-scope) | 租户级作用域 | Tenant-Level Scope | 每个租户一个的 runtime context 作用域；只有供给块；会话级作用域的父；会话之外的使用者按资格直接读 |
| [UL-scope-holder](terms/scope-and-resolution.md#ul-scope-holder--作用域持有者--scope-holder) | 作用域持有者 | Scope Holder | 为一个作用域维护注册、签发读取资格、写步提交的那一方；一作用域一持有者；会话级的是会话领域，一条工作线一个；租户级的登记部署的事实 |
| [UL-integrator](terms/scope-and-resolution.md#ul-integrator--集成方--integrator) | 集成方 | Integrator | 知道各参与者、负责接线并拥有翻译的一方；被集成方不知道它 |
| [UL-semantic-owner](terms/scope-and-resolution.md#ul-semantic-owner--语义拥有者--semantic-owner) | 语义拥有者 | Semantic Owner | 决定一份值是什么意思的一方；块声明归它，不归存放方，也不一定归生产者 |
| [UL-session-settings](terms/scope-and-resolution.md#ul-session-settings--会话级设置--session-settings) | 会话级设置 | Session Settings | 会话自有取值与继承声明，持久化不扩大作用域 |
| [UL-meta-runtime-context](terms/scope-and-resolution.md#ul-meta-runtime-context--元-runtime-context--meta-runtime-context) | 元 runtime context | Meta Runtime Context | **每个会话必需携带并持续更新的那些**，当前**十四项** |
| [UL-collaboration-scope-context](terms/scope-and-resolution.md#ul-collaboration-scope-context--协作范围-context--collaboration-scope-context) | 协作范围 context | Collaboration-Scope Context | 我在哪个组织、什么租户身份、什么角色 |
| [UL-personal-context](terms/scope-and-resolution.md#ul-personal-context--个人-context--personal-context) | 个人 context | Personal Context | 跟着人走的偏好，不参与任何层的合成 |

## [能力与构成](terms/capabilities-and-composition.md)

**agent 由什么构成，因此能做什么。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-asset](terms/capabilities-and-composition.md#ul-asset--资产--asset) | 资产 | Asset | 约束 agent 由什么组装而成、从哪被触达、在哪插手的可治理对象；设置与权限是其属性 |
| [UL-setting](terms/capabilities-and-composition.md#ul-setting--设置--setting) | 设置 | Setting | 决定功能怎样工作的可配置事项；可独立使用，也可组合进资产定义 |
| [UL-experimental-setting](terms/capabilities-and-composition.md#ul-experimental-setting--实验项--experimental-setting) | 实验项 | Experimental Setting | 尚未定型的设置；**缺省等于没有它**，有负责人与复核版本 |
| [UL-settings-target](terms/capabilities-and-composition.md#ul-settings-target--设置目标--settings-target) | 设置目标 | Settings Target | 一组设置配在其上的那个东西；跟着资产持有的，或独立的；一项设置归「资产」还是「设置」只看它 |
| [UL-setting-category](terms/capabilities-and-composition.md#ul-setting-category--设置项类别--setting-category) | 设置项类别 | Setting Category | 每项设置必标的四类之一：偏好 / 绑定 / 落点与身份 / 治理（管别的设置与权限怎么起作用）；决定值能从哪些层来 |
| [UL-permission](terms/capabilities-and-composition.md#ul-permission--权限--permission) | 权限 | Permission | 资产的一种属性，管「能做什么」 |
| [UL-skill](terms/capabilities-and-composition.md#ul-skill--技能--skill) | 技能 | Skill | 一段可复用的工作方法 |
| [UL-meta-skill](terms/capabilities-and-composition.md#ul-meta-skill--元技能--meta-skill) | 元技能 | Meta Skill | 官方层发行的那份教 agent 写 Skill 的普通 Skill |
| [UL-tool](terms/capabilities-and-composition.md#ul-tool--工具--tool) | 工具 | Tool | 一个可被调用的动作，**身份是这一类里的那个 name**；资产只带身份、治理声明与实现引用，形状由实现提供 |
| [UL-mcp](terms/capabilities-and-composition.md#ul-mcp--mcp--mcp) | MCP | MCP | 一个外部工具来源的接入点，只按地址接入；一个接入点是一个工具条目，对端的动作是它的命令，按当下事实现算；标了常驻的接入点在采用点成为一条常驻工具；弃用 ~~端点~~ |
| [UL-connection-target](terms/capabilities-and-composition.md#ul-connection-target--连接目标--connection-target) | 连接目标 | Connection Target | MCP 接入点连到对端哪里，**落点与身份类**，工作区配不了；**不是身份** |
| [UL-connector](terms/capabilities-and-composition.md#ul-connector--连接件--connector) | 连接件 | Connector | 一个外部消息来源的接入件，**方向相反**；声明事件目录、持有上配事件订阅；两种投递方式（已有会话开口接收 / 事件开新会话，后者必配触发会话的默认运行模式）；带身份鉴权，接哪个账号是持有上的落点与身份类设置 |
| [UL-connector-event-type](terms/capabilities-and-composition.md#ul-connector-event-type--连接件事件类型--connector-event-type) | 连接件事件类型 | Connector Event Type | 连接件正文里声明的一种会送进来的外部事件：类型名 + 说明 + 消息包形状；每条外部消息恰属一种 |
| [UL-event-subscription](terms/capabilities-and-composition.md#ul-event-subscription--事件订阅--event-subscription) | 事件订阅 | Event Subscription | 连接件持有上的一项偏好类设置：目录里哪几种真的送进来，只在持有那一侧求值；agent 不在运行时改它 |
| [UL-loop-definition](terms/capabilities-and-composition.md#ul-loop-definition--环定义--loop-definition) | 环定义 | Loop Definition | 一份 Agent Loop 的资产：一张环图、说明与它声明的拓展点；会话选它，之后开始的每次执行钉住当时的一版 |
| [UL-workflow-definition](terms/capabilities-and-composition.md#ul-workflow-definition--工作流定义--workflow-definition) | 工作流定义 | Workflow Definition | 一份可以按名字发起的动态工作流的资产：一张环图，加输入与结局的形状；不被会话选 |
| [UL-loop-extension](terms/capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension) | 拓展件 | Loop Extension | 挂在 loop 拓展点上的一段判断或动作，**第八类资产**；无「放宽」档，可否决含落卡片等人；不可用处置是它自己的声明，不是设置也不是权限 |
| [UL-modality-converter](terms/capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter) | 模态转换件 | Modality Converter | 媒体把非文字内容转成别的表示的机制，由**转换件定义**与**转换引擎**组成；人发的接纳前转，工具产出的需要时转；结局四种；**不站在拓展点上，不归 Model** |
| [UL-converter-definition](terms/capabilities-and-composition.md#ul-converter-definition--转换件定义--converter-definition) | 转换件定义 | Converter Definition | 写明一种媒体用哪个引擎、什么参数、内容去哪的资产，类别 `converter`，名字自取；一种媒体用哪一份由设置点名（父：资产） |
| [UL-converter-engine](terms/capabilities-and-composition.md#ul-converter-engine--转换引擎--converter-engine) | 转换引擎 | Converter Engine | 可装卸的做转换的部件；定义生效而它不在时答不可用，不退到别的引擎 |
| [UL-web-search-configuration](terms/capabilities-and-composition.md#ul-web-search-configuration--web-搜索配置--web-search-configuration) | Web 搜索配置 | Web Search Configuration | 可按名选用的搜索资产，指定适配器并声明设置（父：资产） |
| [UL-web-search-adapter](terms/capabilities-and-composition.md#ul-web-search-adapter--web-搜索适配器--web-search-adapter) | Web 搜索适配器 | Web Search Adapter | 装卸于宿主的实现，编解码该服务的查询、结果及续接回执 |
| [UL-slash-command](terms/capabilities-and-composition.md#ul-slash-command--斜杠命令--slash-command) | 斜杠命令 | Slash Command | 人写 `/名字` 点名一个入口项的写法与总称：开头是命令，句中是引用；**只对人** |
| [UL-command-parameter-declaration](terms/capabilities-and-composition.md#ul-command-parameter-declaration--命令参数声明--command-parameter-declaration) | 命令参数声明 | Command Parameter Declaration | 命令型入口项可选带的参数说明：几个、名字、能不能省、有没有参数候选；**是命令本身、不是设置**；没声明就整段作一个自由参数 |
| [UL-argument-candidate](terms/capabilities-and-composition.md#ul-argument-candidate--参数候选--argument-candidate) | 参数候选 | Argument Candidate | 一个命令参数此刻能填的值，入口来源现算；**只帮人打对，不是许可**；取不到不是没有 |
| [UL-prompt-command](terms/capabilities-and-composition.md#ul-prompt-command--提示词命令--prompt-command) | 提示词命令 | Prompt Command | 资产的一个类别：名字、一句话、提示词、参数；`/名字 参数` 展开成人的一条消息 |
| [UL-plugin](terms/capabilities-and-composition.md#ul-plugin--插件--plugin) | 插件 | Plugin | 列出若干拓展点上的成员的一份定义，成员一起装上、一起退场；标了可选、落在别的 plugin 声明的点上的成员除外 |
| [UL-skin](terms/capabilities-and-composition.md#ul-skin--皮肤--skin) | 皮肤 | Skin | 清单写明自己是皮肤、只改界面样子的一份 plugin；资产里自成一类，界面同一时刻至多用一套 |
| [UL-plugin-exemplar](terms/capabilities-and-composition.md#ul-plugin-exemplar--plugin-范例--plugin-exemplar) | Plugin 范例 | Plugin Exemplar | 点 `plugin.exemplars` 上的一项：一整份装得上的 plugin 的文件，只供作者照着改；**是数据，不是在持的资产，不被装载** |
| [UL-canvas-app](terms/capabilities-and-composition.md#ul-canvas-app--画布小应用--canvas-app) | 画布小应用 | Canvas App | agent 做的、只管画的一段界面，是一份 plugin 的一个成员，按名字摆上画布；**不能自己取数据** |
| [UL-agent-definition](terms/capabilities-and-composition.md#ul-agent-definition--agent-定义--agent-definition) | Agent 定义 | Agent Definition | 一个 agent 的静态定义，不是会话也不是实例 |
| [UL-capability-auto-inheritance](terms/capabilities-and-composition.md#ul-capability-auto-inheritance--能力自动继承--capability-auto-inheritance) | 能力自动继承 | Capability Auto-Inheritance | Agent Definition 声明是否继承额外 Skill、Tool、MCP，来源范围与排除项 |
| [UL-agent-type](terms/capabilities-and-composition.md#ul-agent-type--agent-类型--agent-type) | agent 类型 | Agent Type | 人能不能直接用这份定义新建会话：`master` / `non-master`；谁都可以提供 master；**不是「子 agent」那个意思** |
| [UL-master-category](terms/capabilities-and-composition.md#ul-master-category--master-类目--master-category) | master 类目 | Master Category | **已弃用**：现行规则里没有这项属性 |
| [UL-asset-version](terms/capabilities-and-composition.md#ul-asset-version--资产版本--asset-version) | 资产版本 | Asset Version | 一个资产某一次发布定下的那份内容，已发布即不可变；已有会话的常驻工具只在采用点跟随同形的新版 |
| [UL-package-manifest](terms/capabilities-and-composition.md#ul-package-manifest--包的清单--package-manifest) | 包的清单 | Package Manifest | 正文是目录的资产版本所带的文件清单：每个文件的路径、大小、摘要；**不是装配清单** |
| [UL-package-reader](terms/capabilities-and-composition.md#ul-package-reader--包的读口--package-reader) | 包的读口 | Package Reader | 资产按层、能力标识、版本交出的读取入口：给清单，按路径与摘要读文件；**不给宿主机路径** |
| [UL-asset-summary](terms/capabilities-and-composition.md#ul-asset-summary--资产简介--asset-summary) | 资产简介 | Asset Summary | 一个资产版本给人看的标题、一句说明与几条事实；类别的算法在发布时算出，随版本不变；**只供显示** |
| [UL-asset-portrait](terms/capabilities-and-composition.md#ul-asset-portrait--资产全貌--asset-portrait) | 资产全貌 | Asset Portrait | 一份持有资产由它的类别拥有者按租户此刻的事实算出、给人看的全貌；含事实、结构、关联与上下文足迹；**是视图，只供显示** |
| [UL-context-footprint](terms/capabilities-and-composition.md#ul-context-footprint--上下文足迹--context-footprint) | 上下文足迹 | Context Footprint | 一份资产让 agent 在哪些时机收到哪些原文、各多大；与那个时机收到的逐字相同，说的是下一轮；**不是系统提示词** |
| [UL-asset-upload](terms/capabilities-and-composition.md#ul-asset-upload--资产上传--asset-upload) | 资产上传 | Asset Upload | 目录型资产在发布之前分段送到服务端、暂时放着的那份文件；按申报收齐才能提交；**提交之前不是资产，谁也看不到** |
| [UL-skill-package](terms/capabilities-and-composition.md#ul-skill-package--skill-包--skill-package) | Skill 包 | Skill Package | 技能一份完整内容的形式：以 `SKILL.md` 为根的目录树；**不是身份，不是插件，也不是代码成员包** |
| [UL-package-snapshot](terms/capabilities-and-composition.md#ul-package-snapshot--skill-包快照--skill-package-snapshot) | Skill 包快照 | Skill Package Snapshot | Skill 包某一时刻全部条目的不可变清单及其内容摘要；**内容摘要是散列值，不是文字摘要**；读已发布版本时由包的清单封出 |
| [UL-material-basis](terms/capabilities-and-composition.md#ul-material-basis--skill-材料依据--skill-material-basis) | Skill 材料依据 | Skill Material Basis | 调用方手里指明此前读到哪一份 Skill 材料的值：能力标识、来源层、资产版本（工作区来源可缺省）与 Skill 包快照的内容摘要四项，凭能力标识、来源层与内容摘要确定同一份材料；**不含包的位置，不授予访问，不是采用依据** |
| [UL-asset-composition](terms/capabilities-and-composition.md#ul-asset-composition--资产组合--asset-composition) | 资产组合 | Asset Composition | 资产之间、资产与 agent 之间的同一种关系 |
| [UL-agent-constitution](terms/capabilities-and-composition.md#ul-agent-constitution--agent-构成--agent-constitution) | agent 构成 | Agent Constitution | 装配清单里「它是什么」的那部分；旧名 ~~实例构成~~ |
| [UL-action-space](terms/capabilities-and-composition.md#ul-action-space--动作空间--action-space) | 动作空间 | Action Space | 会话已知能力的动作视图；身份单调保留，可用性与准入另判 |
| [UL-session-slash-command-set](terms/capabilities-and-composition.md#ul-session-slash-command-set--会话斜杠命令集--session-slash-command-set) | 会话斜杠命令集 | Session Slash-Command Set | 一个会话此刻能点名的全部入口项，向各入口来源现问；**不在里面的就是不存在**；不存，变化下一次读就生效 |
| [UL-official-tool](terms/capabilities-and-composition.md#ul-official-tool--官方工具--official-tool) | 官方工具 | Official Tool | 官方承诺提供、持续优化维护的工具；说的是谁提供，**不说必定常驻**；弃用说法 meta 能力、meta tool、元工具 |
| [UL-prompt-slot](terms/capabilities-and-composition.md#ul-prompt-slot--提示词槽位--prompt-slot) | 提示词槽位 | Prompt Slot | 系统提示词里一个恒定占位的条目 |
| [UL-model-profile](terms/capabilities-and-composition.md#ul-model-profile--模型档案--model-profile) | 模型档案 | Model Profile | 关于一个可被调用的模型的全部事实，是数据不是资产；身份是（范围, 模型类型, 路由名），同名的几条按层覆盖 |
| [UL-model-kind](terms/capabilities-and-composition.md#ul-model-kind--模型类型--model-kind) | 模型类型 | Model Kind | 一条模型档案按调用的方式属于的那一类，取 llm、decisions、live、generation、embedding、rerank 之一；说怎样调用，**不是模态** |
| [UL-official-model-profile](terms/capabilities-and-composition.md#ul-official-model-profile--官方档案--official-model-profile) | 官方档案 | Official Model Profile | 随系统发布、在出厂默认层的档案；同名的自建档案按层盖过它；**不是官方件** |
| [UL-custom-model-profile](terms/capabilities-and-composition.md#ul-custom-model-profile--自建档案--custom-model-profile) | 自建档案 | Custom Model Profile | 组织超管或租户在自己那层建的档案，可修订（路由名与来源除外）；同名时按层覆盖；**不是自定义件** |
| [UL-profile-listing-status](terms/capabilities-and-composition.md#ul-profile-listing-status--档案在册状态--profile-listing-status) | 档案在册状态 | Profile Listing Status | 在册 ⇄ 已撤回，**来回都走得通、没有终态、行还在**；「已下架」说的是一个名字（链上同名的都撤回了）；「范围不允许」不是它的取值 |
| [UL-allowed-providers](terms/capabilities-and-composition.md#ul-allowed-providers--允许的供应商--allowed-providers) | 允许的供应商 | Allowed Providers | 档案上有序非空的一串供应商，**顺序即重试逐家去试的顺序** |
| [UL-provider-fallback](terms/capabilities-and-composition.md#ul-provider-fallback--供应商回退--provider-fallback) | 供应商回退 | Provider Fallback | 档案上的是 / 否：允不允许换下一家；**不许的是换家，不是再试** |
| [UL-model-provider](terms/capabilities-and-composition.md#ul-model-provider--模型供应商--model-provider) | 模型供应商 | Model Provider | 模型请求真实到达的那一家上游服务，资产类别 `model-provider` 的一份资产；正文声明协议、端点、计费、凭据项与供应商模型目录；**不是档案上「允许的供应商」那一项** |
| [UL-model-credential](terms/capabilities-and-composition.md#ul-model-credential--模型凭据--model-credential) | 模型凭据 | Model Credential | 模型供应商声明的一项秘密设置（凭据项）在租户层或官方层的那一份值；**一次调用的每个供应商条目按整层选定**，不显示值 |
| [UL-provider-model-catalog](terms/capabilities-and-composition.md#ul-provider-model-catalog--供应商模型目录--provider-model-catalog) | 供应商模型目录 | Provider Model Catalog | 一家模型供应商正文里列出的、这家适配的全部型号；每项一条同名官方档案；**不是档案上的「允许的供应商」，也不是设置的目录** |
| [UL-upstream-model](terms/capabilities-and-composition.md#ul-upstream-model--型号--upstream-model) | 型号 | Upstream Model | 厂商发布的一个具体的模型，在系统外面；经一家供应商、用那家的称呼叫到它；**不是模型档案，也不是家族** |
| [UL-model-record](terms/capabilities-and-composition.md#ul-model-record--型号记录--model-record) | 型号记录 | Model Record | 写明一家供应商经一种接口提供的一个型号怎样收发的纯数据，带修订与依据；弃用 ~~家族记录~~；**不是模型档案** |
| [UL-model-engine](terms/capabilities-and-composition.md#ul-model-engine--模型引擎--model-engine) | 模型引擎 | Model Engine | Model 里照一种接口编请求、读应答的代码，一份管一种或相近的几种接口，不认识供应商、厂商与家族；**不是转换引擎** |
| [UL-model-enablement](terms/capabilities-and-composition.md#ul-model-enablement--模型启用--model-enablement) | 模型启用 | Model Enablement | 租户对供应商模型目录里一个型号定的开或关；没配按发行缺省；关着的官方档案算被配置排除；**不是资产启禁，也不是模型切换** |
| [UL-reasoning-effort](terms/capabilities-and-composition.md#ul-reasoning-effort--推理强度--reasoning-effort) | 推理强度 | Reasoning Effort | 一次模型请求的推理深浅，low、medium、high、xhigh、max 五档之一；型号支持哪几档写在档案里 |
| [UL-default-reasoning-effort](terms/capabilities-and-composition.md#ul-default-reasoning-effort--缺省推理强度--default-reasoning-effort) | 缺省推理强度 | Default Reasoning Effort | 租户给目录里一个型号定的推理强度，会话没显式选时采用；不再支持时按没设处理；**不是供应商自己的默认** |
| [UL-model-request-parameters](terms/capabilities-and-composition.md#ul-model-request-parameters--模型请求参数--model-request-parameters) | 模型请求参数 | Model Request Parameters | 档案身上随请求带上的一组常用参数，**系统统一命名、adapter 各自解析**，不认的项留痕不静默丢 |
| [UL-mcp-credential](terms/capabilities-and-composition.md#ul-mcp-credential--mcp-凭据--mcp-credential) | MCP 凭据 | MCP Credential | MCP 接入点持有上的一项落点与身份类设置，**一份持有一份**；静态的或经 OAuth 取得的；**不是模型凭据** |
| [UL-selected-model](terms/capabilities-and-composition.md#ul-selected-model--选中模型--selected-model) | 选中模型 | Selected Model | 工作线当前指向的那个档案路由名，**只因切换而变的取值**，落到哪一行按层覆盖现算；没切换过时取「用哪个模型」沿层级求值的那个名字 |
| [UL-effective-model](terms/capabilities-and-composition.md#ul-effective-model--有效模型--effective-model) | 有效模型 | Effective Model | 这一次请求实际用的那条档案，**每次现算**；可与选中的不同，算不出是非常态 |
| [UL-model-switch](terms/capabilities-and-composition.md#ul-model-switch--模型切换--model-switch) | 模型切换 | Model Switch | 用户把选中模型换成另一个合法目标路由名，**先是日志里一条事实**（记的是名字），下一次请求前生效，不添分支 |
| [UL-scheduling-capability](terms/capabilities-and-composition.md#ul-scheduling-capability--日程能力--scheduling-capability) | 日程能力 | Scheduling Capability | 创建和管理跨时间工作安排、调度到期工作并触发对应执行或通知动作的可插拔能力，供系统安排自身机械工作，也供 harness agent 与用户推进短、中、长期事务与目标。 |
| [UL-routine](terms/capabilities-and-composition.md#ul-routine--工作例程--routine) | 工作例程 | Routine | Schedule 内的工作描述数据，无独立身份或生命周期；各次 Job 共用其工作定义，执行状态与成果分别记录。 |
| [UL-system-schedule-definition](terms/capabilities-and-composition.md#ul-system-schedule-definition--系统日程定义--system-schedule-definition) | 系统日程定义 | System Schedule Definition | 系统提供的一项定期产品功能的版本化定义，说明工作模板、时间规则、可控性、参数默认值及适用人群。用户通过日程订阅采用它，各次工作按订阅独立展开。 |
| [UL-drb](terms/capabilities-and-composition.md#ul-drb--drb--drb) | DRB | DRB | 用户为一件事放在一起的几样资源，连同各自的用途与范围，有自己的身份，属于一个租户；会话可以选它；**不是工作区，不保存内容** |
| [UL-drb-member](terms/capabilities-and-composition.md#ul-drb-member--drb-成员--drb-member) | DRB 成员 | DRB Member | 一份 DRB 里的一样资源加它在这件事里的角色；身份是 (DRB, 成员标识)；有次序；**不转移所有权，不复制** |
| [UL-drb-resource-kind](terms/capabilities-and-composition.md#ul-drb-resource-kind--drb-资源种类--drb-resource-kind) | DRB 资源种类 | DRB Resource Kind | 能放进 DRB 当成员的一类资源，由拥有它的领域往 `drb.resources` 放一项而成；答不了的照实答不支持；**不是受管资源** |
| [UL-drb-derivation](terms/capabilities-and-composition.md#ul-drb-derivation--drb-的参考新建--drb-derivation) | DRB 的参考新建 | DRB Derivation | 参考一份已有的 DRB 建一份新身份的；不继承在途调用、订阅、确认与使用它的会话；**不是选用** |
| [UL-notification-capability](terms/capabilities-and-composition.md#ul-notification-capability--通知能力--notification-capability) | 通知能力 | Notification Capability | 系统和 agent 发送通知并送达到明确目标租户；不要求先有 Schedule 或 Job。 |
| [UL-calendar-service](terms/capabilities-and-composition.md#ul-calendar-service--日历服务--calendar-service) | 日历服务 | Calendar Service | 供应业务日历及不可变版本、维护数据并提供日期知识与计算的独立能力统称。消费者选择由设置拥有者保存，日历按获授权的选择解析依据。 |


## [流转与授权](terms/circulation-and-entitlement.md)

**东西怎么在主体之间流动，谁凭什么用它。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-definition-ownership](terms/circulation-and-entitlement.md#ul-definition-ownership--定义所有权--definition-ownership) | 定义所有权 | Definition Ownership | 这个定义是谁的 |
| [UL-usage-right](terms/circulation-and-entitlement.md#ul-usage-right--使用权--usage-right) | 使用权 | Usage Right | 一个范围对一份资产有没有使用的权利；定义者直接有，被分享方确认后有 |
| [UL-version-selection](terms/circulation-and-entitlement.md#ul-version-selection--版本选用--version-selection) | 版本选用 | Version Selection | 某个范围当前选了哪个版本；追随当前版对已有会话的常驻工具只在同形时成立 |
| [UL-revocation-is-not-stop](terms/circulation-and-entitlement.md#ul-revocation-is-not-stop--撤销不等于强制停止--revocation-is-not-a-stop) | 撤销不等于强制停止 | Revocation Is Not a Stop | 撤权管的是下一道准入 |
| [UL-asset-holding](terms/circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding) | 资产持有 | Asset Holding | 范围与资产之间的持有关系，**带一个启用/禁用标记**；**配值资格的来源** |
| [UL-usable-by](terms/circulation-and-entitlement.md#ul-usable-by--谁可以使用它--usable-by) | 谁可以使用它 | Usable By | 各类资产共用的**同一项权限**：租户角色 ＋「自己」，默认只有「自己」；**不是使用权** |
| [UL-asset-origin](terms/circulation-and-entitlement.md#ul-asset-origin--资产来源--asset-origin) | 资产来源 | Asset Origin | official 还是 customized |
| [UL-official-asset](terms/circulation-and-entitlement.md#ul-official-asset--官方件--official-asset) | 官方件 | Official Asset | 官方提供的资产，**不可替换、不可禁用** |
| [UL-customized-asset](terms/circulation-and-entitlement.md#ul-customized-asset--自定义件--customized-asset) | 自定义件 | Customized Asset | 自定义来源，对 official 只有「替代」一种关系 |
| [UL-asset-copy](terms/circulation-and-entitlement.md#ul-asset-copy--资产复制--asset-copy) | 资产复制 | Asset Copy | 本人型（同一个人两个租户身份之间）或组织型（同树两个团队组织之间）的搬运，落下的独立拥有，**断链**；**「资产转移」是它的弃用说法** |
| [UL-asset-sharing](terms/circulation-and-entitlement.md#ul-asset-sharing--资产分享--asset-sharing) | 资产分享 | Asset Sharing | 向另一个组织或一个租户开放使用权，所有权不动，**被动跟随**；组织内分享、本人型分享都是它 |
| [UL-copy-lineage](terms/circulation-and-entitlement.md#ul-copy-lineage--复制血缘--copy-lineage) | 复制血缘 | Copy Lineage | 再复制一次该更新目标组织那一层里的哪一份，层与层各算各的；**「转移血缘」是它的弃用说法** |
| [UL-copy-notice](terms/circulation-and-entitlement.md#ul-copy-notice--复制通知--copy-notice) | 复制通知 | Copy Notice | 组织型复制发起后、目标超管确认前悬着的那一份邀约；可撤回、会过期，再发是新的一份 |
| [UL-sharing-invitation](terms/circulation-and-entitlement.md#ul-sharing-invitation--分享邀请--sharing-invitation) | 分享邀请 | Sharing Invitation | 分享发起后、接收方确认前悬着的那一份邀约；**不是加入组织的邀请** |
| [UL-sharing-relationship](terms/circulation-and-entitlement.md#ul-sharing-relationship--分享关系--sharing-relationship) | 分享关系 | Sharing Relationship | 一次分享立起来的那一段：待确认 → 分享中 → 结束，**结束不复活**，再分享是新的一段 |
| [UL-asset-removal](terms/circulation-and-entitlement.md#ul-asset-removal--资产移除--asset-removal) | 资产移除 | Asset Removal | 不再持有，配的值随之消失；**agent 不知道有这回事** |
| [UL-asset-disable](terms/circulation-and-entitlement.md#ul-asset-disable--资产禁用--asset-disable) | 资产禁用 | Asset Disable | 每份持有资产上的一项布尔设置：为真则过滤当前候选；已知能力保留不可用身份，配置原样保留；**任一层为真即为真** |

## [Agent 运行时闭环](terms/agent-runtime-loop.md)

**一段协作怎么从触发走到收束，又怎么回到会话。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-single-active-execution](terms/agent-runtime-loop.md#ul-single-active-execution--会话内单活跃--single-active-execution) | 会话内单活跃 | Single Active Execution | **一个会话同一时刻至多一个活跃 Run、一个活跃 agent runtime**；通话是这一轮里的一次模型调用，不带来第二个 |
| [UL-session](terms/agent-runtime-loop.md#ul-session--会话--session) | 会话 | Session | 工作线的一段：一份上下文与在里面跑过的每一轮；**不要求有人说过话**；**设置、授权、归档归工作线** |
| [UL-primary-session](terms/agent-runtime-loop.md#ul-primary-session--主会话--primary-session) | 主会话 | Primary Session | 所在的工作线没有父的那个会话；**这样的工作线彼此生命周期独立** |
| [UL-child-session](terms/agent-runtime-loop.md#ul-child-session--子会话--child-session) | 子会话 | Child Session | `delegate`/`spawn` 出的子 agent 所在的会话；**`spawn` 的从父会话分叉而来，`delegate` 的不带父的对话** |
| [UL-session-fork](terms/agent-runtime-loop.md#ul-session-fork--会话分叉--session-fork) | 会话分叉 | Session Fork | 新会话从另一个会话的某一刻接着走；**之前的对话按引用共享，不复制**；现在只有 `spawn` 产生 |
| [UL-continuity-handoff](terms/agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff) | 接续交接 | Continuity Handoff | 逼近保真上限或走满配置的步数时，在同一条工作线里关上当前会话、打开下一个接着做；**不是派发的 `handoff`，后台没跑完也能做** |
| [UL-work-line](terms/agent-runtime-loop.md#ul-work-line--工作线--work-thread) | 工作线 | Work Thread | 一份工作的身份与治理，用户看到的一段对话；由一个或依次几个会话组成；**口语的 thread，不是操作系统线程** |
| [UL-session-attendance](terms/agent-runtime-loop.md#ul-session-attendance--会话值守--session-attendance) | 会话值守 | Session Attendance | 随创建固定：另一头有没有人可以沟通、交互、接收通知；**不是协作模式** |
| [UL-session-archival](terms/agent-runtime-loop.md#ul-session-archival--会话归档--session-archival) | 会话归档 | Session Archival | **唯一那个「协作到此为止」的锚点**；**租户手动或到期自动**；**本身可撤销，连带的三件事不可逆**；冻结过的会话撤销归档后回到冻结 |
| [UL-session-freeze](terms/agent-runtime-loop.md#ul-session-freeze--会话冻结--session-freeze) | 会话冻结 | Session Freeze | 采用点判定常驻工具形状无法保持时进入的会话状态；**不再开始新的运行，不可逆，不是归档** |
| [UL-session-type](terms/agent-runtime-loop.md#ul-session-type--会话类型--session-type) | 会话类型 | Session Type | 这个会话主要干什么的，**由 AgentDefinition 算出来**；**不是闸门** |
| [UL-session-execution-type](terms/agent-runtime-loop.md#ul-session-execution-type--会话执行类型--session-execution-type) | 会话执行类型 | Session Execution Type | 决定会话绑定哪些 loop extensions 的执行职责分类 |
| [UL-session-run-mode](terms/agent-runtime-loop.md#ul-session-run-mode--会话运行模式--session-run-mode) | 会话运行模式 | Session Run Mode | 「本该问人」那一刻怎么办：`never` / `auto_permission` / `bypass-permissions`；**别与执行环境那维的 `auto_place` 混** |
| [UL-session-collaboration-mode](terms/agent-runtime-loop.md#ul-session-collaboration-mode--会话协作模式--session-collaboration-mode) | 会话协作模式 | Session Collaboration Mode | co-work 协作共创／auto-drive 目标导向自驱；运行期可切换，与权限及执行环境正交 |
| [UL-run](terms/agent-runtime-loop.md#ul-run--运行--run) | 运行 | Run | 一次逻辑执行请求及其结果；**有没人承接的输入且无未终结运行就开始，落终态才结束**；成本与失败的归属单位。**未终结不等于有协程活着**；会话冻结后不再开始新的运行 |
| [UL-trigger](terms/agent-runtime-loop.md#ul-trigger--触发--trigger) | 触发 | Trigger | 促使系统检查并推进会话工作的信号；由持久事实及当前条件决定新建 Run、新建 attempt 或继续原 attempt |
| [UL-pending-message-queue](terms/agent-runtime-loop.md#ul-pending-message-queue--待处理消息队列--pending-message-queue) | 待处理消息队列 | Pending Message Queue | 工作线日志里还没被 loop 取走的那些消息，**是投影不是另一份存储** |
| [UL-input-claim](terms/agent-runtime-loop.md#ul-input-claim--承接--input-claim) | 承接 | Input Claim | loop 把队列里一批消息取走交给某次运行，**每一次都落一条记录**；**不是入站到达** |
| [UL-run-attempt](terms/agent-runtime-loop.md#ul-run-attempt--执行尝试--run-attempt) | 执行尝试 | Run Attempt | 同一次运行内会话一侧取得的第几次推进尝试，**由会话一侧拥有，不是 agent runtime 的启动计数**；**身份 (运行, 序号) 从日志派生、不另存**；**重试不是新的 Run** |
| [UL-attempt-fence](terms/agent-runtime-loop.md#ul-attempt-fence--尝试栅栏--attempt-fence) | 尝试栅栏 | Attempt Fence | 同一次运行只有最大序号的尝试能推进运行；已发动作的响应体与迟到账仍保留 |
| [UL-run-terminal-state](terms/agent-runtime-loop.md#ul-run-terminal-state--运行终态--run-terminal-state) | 运行终态 | Run Terminal State | **恰有四种**：完成、失败、被取消、已移交；只从一个出口落账；**等人不是终态** |
| [UL-agent-loop](terms/agent-runtime-loop.md#ul-agent-loop--agent-loop--agent-loop) | Agent Loop | Agent Loop | 推进一次运行的那个**纯函数**；**被求值的那个，不是求值它的那个** |
| [UL-loop-graph](terms/agent-runtime-loop.md#ul-loop-graph--环图--loop-graph) | 环图 | Loop Graph | 一个环的全部内容，写成数据：有名字的节点、起点、变量；每种结局有去处，回路带上限；**不是一段要运行的程序** |
| [UL-loop-node](terms/agent-runtime-loop.md#ul-loop-node--环节点--loop-node) | 环节点 | Loop Node | 环图上的一个位置：站在它上面就是在做它那一件事、等它的结局；**不是 Loop 拓展点** |
| [UL-person-node](terms/agent-runtime-loop.md#ul-person-node--到人的节点--person-node) | 到人的节点 | Person Node | 另一头是人的环节点，多一种结局「没有人」；**无人值守的会话里不存在** |
| [UL-loop-marking](terms/agent-runtime-loop.md#ul-loop-marking--环的站位--loop-marking) | 环的站位 | Loop Marking | 一次执行此刻站在环图的哪几个节点上，连同份数与回路的次数；由记下的事实算出，**拓扑不变，站位在变** |
| [UL-closing-disposition](terms/agent-runtime-loop.md#ul-closing-disposition--收口处置--closing-disposition) | 收口处置 | Closing Disposition | 工作线随创建固定的一项事实：执行被取消收口时在途的调用交保管还是撤回；**只有承载会话取撤回** |
| [UL-agent-runtime](terms/agent-runtime-loop.md#ul-agent-runtime--agent-runtime--agent-runtime) | agent runtime | Agent Runtime | **求值 loop、通过执行挂接推进 Agent 执行的那个协程**；全系统**唯一的 event loop**，不持有状态；**不再与执行尝试一一对应**；**一次执行结束后回空闲、保持登记，可承接下一次执行**，执行之间不沿用授权与取消状态等 |
| [UL-agent-execution](terms/agent-runtime-loop.md#ul-agent-execution--agent-执行--agent-execution) | Agent 执行 | Agent Execution | Agent 的一次逻辑执行；**换执行挂接或换 agent runtime 接续仍是同一次**；Agent 不要求也不解释会话、运行、执行尝试 |
| [UL-execution-attachment](terms/agent-runtime-loop.md#ul-execution-attachment--执行挂接--execution-attachment) | 执行挂接 | Execution Attachment | 一副 agent runtime 对某一次 Agent 执行的一次物理承接；**有自己的身份与围栏，换挂接不使执行成为新的一次**；**不是「附件」，不许简称 attachment**；旧说法 ~~挂载~~ ~~Agent Attachment~~ |
| [UL-agent-registration](terms/agent-runtime-loop.md#ul-agent-registration--agent-登记--agent-registration) | Agent 登记 | Agent Registration | 宿主为一副 agent runtime 实例作的发布记录，有自己的身份与三种状态；**不是 runtime 本身，也不授予推进资格**；重新发布产生后继登记 |
| [UL-runtime-handle](terms/agent-runtime-loop.md#ul-runtime-handle--运行时句柄--runtime-handle) | 运行时句柄 | Runtime Handle | 访问、等待或控制执行的引用，释放不取消执行 |
| [UL-agent-step](terms/agent-runtime-loop.md#ul-agent-step--agent-的一步--agent-step) | agent 的一步 | Agent Step | loop 转一圈；**一步之内至多一次模型调用** |
| [UL-message-admission](terms/agent-runtime-loop.md#ul-message-admission--消息准入--message-admission) | 消息准入 | Message Admission | 外部输入、模型完整回复、工具结果成为消息前按来源校验、接纳或拒收，后果按来源不同；**Agent 自己的规则，不是拓展位置**；**不是放行判断** |
| [UL-side-question](terms/agent-runtime-loop.md#ul-side-question--旁路提问--side-question) | 旁路提问 | Side Question | 趁 agent 干活顺口问的一句，**不属于任何 Run**、问答不进日志，钱归会话 |
| [UL-current-conditions](terms/agent-runtime-loop.md#ul-current-conditions--当下条件--current-conditions) | 当下条件 | Current Conditions | 日志之外、此刻才成立的那些，**不落日志** |
| [UL-loop-extension-point](terms/agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point) | Loop 拓展点 | Loop Extension Point | 一个状态点的紧前或紧后，**按位置命名不按功能**；可挂多个。**官方的环九个，其中七个每种环都有；环定义可声明自己的** |
| [UL-execution-started-position](terms/agent-runtime-loop.md#ul-execution-started-position--执行开始之后--execution-started-position) | 执行开始之后 | Execution-Started Position | 每个新的 Agent 执行开始后经过一次；**重挂接、实例换代、接续原执行不再经过**；旧说法 ~~尝试开始之后~~ |
| [UL-intervention-power](terms/agent-runtime-loop.md#ul-intervention-power--干预力--intervention-power) | 干预力 | Intervention Power | 只观察 / 可改写 / 可否决，**恰三档、没有放宽**；在拓展件上是权限 |
| [UL-extension-unavailability-policy](terms/agent-runtime-loop.md#ul-extension-unavailability-policy--拓展件不可用处置--extension-unavailability-policy) | 拓展件不可用处置 | Extension Unavailability Policy | 拓展件此刻不在时那个位置怎么办：跳过 / 否决 / 替换为指定挂件；租户件默认跳过、可声明前两种，替换件只有系统自带的能用；它是拓展件自己的声明，各层不配值 |
| [UL-extension-point-pass](terms/agent-runtime-loop.md#ul-extension-point-pass--一次经过--extension-point-pass) | 一次经过 | Extension-Point Pass | loop 走到一个拓展点的一次；**同一位置同一次经过只跑一轮** |
| [UL-extension-invocation](terms/agent-runtime-loop.md#ul-extension-invocation--拓展件调用--extension-invocation) | 拓展件调用 | Extension Invocation | Agent 在一次经过里对一件拓展件的一次调用；**可能花钱或出卡，接续时不当纯函数重跑**；系统页写「扩展调用」 |
| [UL-extension-conclusion](terms/agent-runtime-loop.md#ul-extension-conclusion--拓展结论--extension-conclusion) | 拓展结论 | Extension Conclusion | 一次拓展件调用得到并被采用后留下的判断结果，由 Agent 存在执行记录里；**请求人处理得到的是非最终结论，已有最终结论的调用不再调用**；**是挂在 Agent 执行上的一项值**；代码里简称 Conclusion |
| [UL-batch-judgment-barrier](terms/agent-runtime-loop.md#ul-batch-judgment-barrier--整批判断屏障--batch-judgment-barrier) | 整批判断屏障 | Batch Judgment Barrier | 一批动作的判断与卡片全部处理完，才发起其中获准的动作；**不是执行动作之后的整批范围** |
| [UL-wait-primitive](terms/agent-runtime-loop.md#ul-wait-primitive--等待原语--wait-primitive) | 等待原语 | Wait Primitive | 协程「停下来等外面应答」的那一种办法，主流程与拓展件共用；协程没了靠卡片与答复活着 |
| [UL-replay](terms/agent-runtime-loop.md#ul-replay--回放--replay) | 回放 | Replay | 接续原执行时把挂起中的拓展件按日志重跑到挂起点；不花第二遍钱、不出第二张卡 |
| [UL-agent-assembly](terms/agent-runtime-loop.md#ul-agent-assembly--agent-装配--agent-assembly) | Agent 装配 | Agent Assembly | 按会话类型要求、定义与作用域输入**求值成一份清单**的动作 |
| [UL-assembly-manifest](terms/agent-runtime-loop.md#ul-assembly-manifest--装配清单--assembly-manifest) | 装配清单 | Assembly Manifest | 「当时那个 agent 是什么样」的唯一答案；**是数据，可跨尝试复用** |
| [UL-adoption-point](terms/agent-runtime-loop.md#ul-adoption-point--采用点--adoption-point) | 采用点 | Adoption Point | 会话初始化、新 Run 开始、显式 reload 三个时点；常驻工具只在这里加入、前进或判冻结 |
| [UL-adoption-basis](terms/agent-runtime-loop.md#ul-adoption-basis--采用依据--adoption-basis) | 采用依据 | Adoption Basis | 一次执行采用时实际取用了什么的记录；**保存的选择不是它，它也不替代当下条件** |
| [UL-runtime-injection](terms/agent-runtime-loop.md#ul-runtime-injection--运行时注入--runtime-injection) | 运行时注入 | Runtime Injection | 外面给的，换了不用重建，**不是 DI** |
| [UL-incremental-loading](terms/agent-runtime-loop.md#ul-incremental-loading--增量装载--incremental-loading) | 增量装载 | Incremental Loading | 运行中加一个可选能力，清单上追加一条 |
| [UL-cancellation-follows-host](terms/agent-runtime-loop.md#ul-cancellation-follows-host--取消跟着宿主走--cancellation-follows-host) | 取消跟着宿主走 | Cancellation Follows Host | 三类 runtime 归会话；按 Session／Run／调用目标取消，释放 Agent runtime 句柄不取消执行 |
| [UL-graceful-cancellation](terms/agent-runtime-loop.md#ul-graceful-cancellation--优雅取消--graceful-cancellation) | 优雅取消 | Graceful Cancellation | 显式动作：先不接新活，等停当，再释放（旧名**实例退役**） |
| [UL-forced-stop](terms/agent-runtime-loop.md#ul-forced-stop--强制停止--forced-stop) | 强制停止 | Forced Stop | 立刻撤销执行资格，**外部效果收不回来** |
| [UL-job-session](terms/agent-runtime-loop.md#ul-job-session--作业会话--job-session) | 作业会话 | Job Session | 为选择新会话执行的一个作业建立并专属承接其执行部分的会话子类型，沿用会话身份与生命周期，并附加该作业的成果上报与目标完成检查能力。 |
| [UL-session-goal](terms/agent-runtime-loop.md#ul-session-goal--会话目标--session-goal) | 会话目标 | Session Goal | 一个会话此刻有一份怎样的委托在身；agent 想结束一轮时按它判 |
| [UL-goal-criterion](terms/agent-runtime-loop.md#ul-goal-criterion--目标判据--goal-criterion) | 目标判据 | Goal Criterion | 会话目标里的一条达成条件，带证据从哪来 |
| [UL-goal-exit-path](terms/agent-runtime-loop.md#ul-goal-exit-path--目标退出路径--goal-exit-path) | 目标退出路径 | Goal Exit Path | 事先写下的一种正当的停法，写明算成功还是失败 |
| [UL-goal-judgment](terms/agent-runtime-loop.md#ul-goal-judgment--目标判定--goal-judgment) | 目标判定 | Goal Judgment | agent 想结束一轮时按目标核一次，得出收场、接着做或暂停 |
| [UL-goal-examination](terms/agent-runtime-loop.md#ul-goal-examination--目标查验--goal-examination) | 目标查验 | Goal Examination | 要等的判据交给独立的一方复跑或动手去验的一次，交回每条的读数 |
| [UL-goal-progress-list](terms/agent-runtime-loop.md#ul-goal-progress-list--目标进展清单--goal-progress-list) | 目标进展清单 | Goal Progress List | agent 为目标维护的进展记录；是说法，不是证据 |
| [UL-goal-outcome](terms/agent-runtime-loop.md#ul-goal-outcome--目标结局--goal-outcome) | 目标结局 | Goal Outcome | 目标收场时落下的唯一结论，落下之后不变 |
| [UL-long-run](terms/agent-runtime-loop.md#ul-long-run--长程--long-run) | 长程 | Long Run | 一段对话被人打开的一种开法：每句话、每处变化都要有交代；**开了关不掉** |
| [UL-long-run-book](terms/agent-runtime-loop.md#ul-long-run-book--长程账--long-run-book) | 长程账 | Long-Run Book | 一条开了长程的工作线的那一份记录：要什么、还差什么、凭什么；**不存原话，不是记忆** |
| [UL-long-run-ask](terms/agent-runtime-loop.md#ul-long-run-ask--长程要求--long-run-ask) | 长程要求 | Long-Run Ask | 人此刻要的一件事，大到能单独说对不对；**只由人的话生出、改动、撤销** |
| [UL-standing-ask](terms/agent-runtime-loop.md#ul-standing-ask--一直要守的--standing-ask) | 一直要守的 | Standing Ask | 这件活里从此每次都要照做的规矩；**没有办到的一天，不算还差** |
| [UL-long-run-disposition](terms/agent-runtime-loop.md#ul-long-run-disposition--长程交代--long-run-disposition) | 长程交代 | Long-Run Disposition | 人的一句话或外面的一处变化在账上归结成什么；**不是输入的去向** |
| [UL-long-run-evidence](terms/agent-runtime-loop.md#ul-long-run-evidence--长程凭据--long-run-evidence) | 长程凭据 | Long-Run Evidence | 说一条要求办到了的依据，会过期；**不是模型凭据那类秘密** |


## [落地与隔离](terms/grounding-and-isolation.md)

**动作实际落到哪里，事实本身又存在哪一处。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-execution-environment](terms/grounding-and-isolation.md#ul-execution-environment--执行环境--execution-environment) | 执行环境 | Execution Environment | 动作落到哪里，**永远存在**；落在哪每次执行现算 |
| [UL-sandbox](terms/grounding-and-isolation.md#ul-sandbox--沙箱--sandbox) | 沙箱 | Sandbox | 执行环境中隔离的那些，**不是上位概念** |
| [UL-sandbox-implementation](terms/grounding-and-isolation.md#ul-sandbox-implementation--沙箱实现--sandbox-implementation) | 沙箱实现 | Sandbox Implementation | 装配时可选装配的隔离环境提供者，**同一套契约，自报设施与可绑定层级** |
| [UL-host-machine](terms/grounding-and-isolation.md#ul-host-machine--宿主机--host-machine) | 宿主机 | Host Machine | 唯一不隔离的那一个，**始终在场，但要被显式允许才落得上去** |
| [UL-stateless-sandbox](terms/grounding-and-isolation.md#ul-stateless-sandbox--无状态沙箱--stateless-sandbox) | 无状态沙箱 | Stateless Sandbox | 用完就扔 |
| [UL-session-sandbox](terms/grounding-and-isolation.md#ul-session-sandbox--会话级沙箱--session-scoped-sandbox) | 会话级沙箱 | Session-Scoped Sandbox | 到点销毁，数据不留存 |
| [UL-tenant-sandbox](terms/grounding-and-isolation.md#ul-tenant-sandbox--租户级沙箱--tenant-scoped-sandbox) | 租户级沙箱 | Tenant-Scoped Sandbox | 共享工作空间，**只有它要求数据持久** |
| [UL-sandbox-data](terms/grounding-and-isolation.md#ul-sandbox-data--沙箱数据--sandbox-data) | 沙箱数据 | Sandbox Data | 与沙箱本体分开的那个东西 |
| [UL-environment-facility](terms/grounding-and-isolation.md#ul-environment-facility--环境设施--environment-facility) | 环境设施 | Environment Facility | 这个环境提供哪几种做事的手段 |
| [UL-terminal-session](terms/grounding-and-isolation.md#ul-terminal-session--终端会话--terminal-session) | 终端会话 | Terminal Session | `Shell()` 开的那条命令行，**与[会话](terms/agent-runtime-loop.md#ul-session--会话--session)毫无关系** |
| [UL-screen](terms/grounding-and-isolation.md#ul-screen--屏幕--screen) | 屏幕 | Screen | 图形环境里一块可截图的显示区域；有稳定标识，恰一块主屏；指明的不存在就拒绝 |
| [UL-execution-environment-permission](terms/grounding-and-isolation.md#ul-execution-environment-permission--执行环境权限--execution-environment-permission) | 执行环境权限 | Execution Environment Permission | per-tool 三态，管**作用落在哪**不管**动作准不准**；`auto_place` 别混 `auto_permission` |
| [UL-target-environment](terms/grounding-and-isolation.md#ul-target-environment--目标环境--target-environment) | 目标环境 | Target Environment | 工具要什么样的执行环境（哪一层 × 哪几种设施），**落点与身份类**；满足不了就不可用，不降级 |
| [UL-environment-binding](terms/grounding-and-isolation.md#ul-environment-binding--绑定层--environment-binding) | 绑定层 | Environment Binding | 环境效用跟着谁活，**四种**：宿主机 · 无状态沙箱 · 会话级沙箱 · 租户级沙箱；归属是不透明作用域引用 |
| [UL-environment-continuity](terms/grounding-and-isolation.md#ul-environment-continuity--连续性--environment-continuity) | 连续性 | Environment Continuity | 这一刻还能不能接着用：不保证 · 连续 · 已丢失；**不是寿命** |
| [UL-environment-requirement](terms/grounding-and-isolation.md#ul-environment-requirement--环境要求--environment-requirement) | 环境要求 | Environment Requirement | 集成方翻译出的有序允许绑定层、设施键、隔离断言；**执行环境不选清单外的层** |
| [UL-facility-descriptor](terms/grounding-and-isolation.md#ul-facility-descriptor--设施声明--facility-descriptor) | 设施声明 | Facility Descriptor | 一种设施的协议：键、操作、须逐操作授权的操作；**一键一份**；不安装也不授权 |
| [UL-facility-request](terms/grounding-and-isolation.md#ul-facility-request--设施请求--facility-request) | 设施请求 | Facility Request | 一次设施操作所带的身份：请求、访问、原调用、绑定；**一请求一确认**，结果四态 |
| [UL-placement](terms/grounding-and-isolation.md#ul-placement--落点--placement) | 落点 | Placement | 允许清单内选中的层与提供者；不授设施不授资源 |
| [UL-environment-acquisition](terms/grounding-and-isolation.md#ul-environment-acquisition--获取--environment-acquisition) | 获取 | Environment Acquisition | 按落点要一份租约的那次事务，**幂等键为身份**；临时回执经核验才交付 |
| [UL-environment-adoption](terms/grounding-and-isolation.md#ul-environment-adoption--采用记录--environment-adoption) | 采用记录 | Environment Adoption | 核验通过后执行环境签发的记录：落点、提供者与代、实例与代、连续性；**不是提供者自签** |
| [UL-environment-lease](terms/grounding-and-isolation.md#ul-environment-lease--租约--environment-lease) | 租约 | Environment Lease | 只暴露要求里的设施、每操作过守卫的使用入口；释放两态；丢引用不是释放 |
| [UL-managed-resource](terms/grounding-and-isolation.md#ul-managed-resource--受管资源--managed-resource) | 受管资源 | Managed Resource | 可能跨进程存活、要进耐久账本的东西：进程 · 终端 · 文件批次；**未确认不写成已停** |
| [UL-resource-ledger](terms/grounding-and-isolation.md#ul-resource-ledger--资源账本--resource-ledger) | 资源账本 | Resource Ledger | 集成方实现的耐久承诺：**许可先于首个外部效果**，终局与许可同一耐久顺序 |
| [UL-facility-guard](terms/grounding-and-isolation.md#ul-facility-guard--设施守卫--facility-guard) | 设施守卫 | Facility Guard | 集成方实现的逐操作授权：「这次操作现在还允许吗」 |
| [UL-egress-destination](terms/grounding-and-isolation.md#ul-egress-destination--出网去处--egress-destination) | 出网去处 | Egress Destination | 沙箱里的程序要连的主机名加端口；**去处放行不等于内容放行** |
| [UL-egress-proxy](terms/grounding-and-isolation.md#ul-egress-proxy--出网代理--egress-proxy) | 出网代理 | Egress Proxy | 沙箱通往外面的唯一一个口；先问后通，先记后行；**不知道为什么许** |
| [UL-confinement-report](terms/grounding-and-isolation.md#ul-confinement-report--隔离回执--confinement-report) | 隔离回执 | Confinement Report | 沙箱里一次执行的结果附的说明：连过哪里、拦了什么、怎样做；看不全就写看不全 |
| [UL-recovery-authority](terms/grounding-and-isolation.md#ul-recovery-authority--恢复授权--recovery-authority) | 恢复授权 | Recovery Authority | 维护拥有者签发、独立于用户访问的授权，只能停止、认回、结算 |
| [UL-isolation-claim](terms/grounding-and-isolation.md#ul-isolation-claim--隔离断言--isolation-claim) | 隔离断言 | Isolation Claim | 提供者能确认的隔离种类，集合开放；确认不了就拒绝，不写成已隔离 |
| [UL-environment-provider](terms/grounding-and-isolation.md#ul-environment-provider--环境提供者--environment-provider) | 环境提供者 | Environment Provider | 向登记表登记、实际造出并掌管环境实例的一方；名加代；退役先拒新租约再排空 |
| [UL-platform-backend](terms/grounding-and-isolation.md#ul-platform-backend--平台后端--platform-backend) | 平台后端 | Platform Backend | 环境提供者内部，在一种操作系统上兑现一种设施的平台手段；正文简称「后端」；**不登记、不出现在落点里、不定策略** |
| [UL-file-batch](terms/grounding-and-isolation.md#ul-file-batch--文件批次--file-batch) | 文件批次 | File Batch | 全批预检、暂存后逐路径发布的一次多路径写入；是受管资源；恢复只识别五态 |
| [UL-session-working-directory](terms/grounding-and-isolation.md#ul-session-working-directory--会话工作目录--session-working-directory) | 会话工作目录 | Session Working Directory | 会话当前这一步里文件与命令类工具默认用的目录；由会话的选择算出 |
| [UL-files-scope](terms/grounding-and-isolation.md#ul-files-scope--文件范围--files-scope) | 文件范围 | Files Scope | 一次工具调用的文件请求读可以到哪、写可以到哪；每一步开始之前随会话工作目录得出，受理时钉住 |
| [UL-session-base](terms/grounding-and-isolation.md#ul-session-base--会话据点--session-base) | 会话据点 | Session Base | 一个账号的会话、日志、卡片与 runtime 实际所在的那一处，身份是（一处 · 中心 · 账号）；**不是进程**，没人开着屏时照常发生事 |
| [UL-governance-center](terms/grounding-and-isolation.md#ul-governance-center--治理中心--governance-center) | 治理中心 | Governance Center | 治理事实与组织／租户层范围化对象所在的那一处，**一次部署一个、身份不是它的地址**；**它不知道任何会话** |
| [UL-deployment-key](terms/grounding-and-isolation.md#ul-deployment-key--部署密钥--deployment-key) | 部署密钥 | Deployment Key | 这一次部署独有的一套秘密，让「只有中心自己能说的话」不可伪造；**不加密任何东西，换了什么都不丢** |
| [UL-governance-center-identifier](terms/grounding-and-isolation.md#ul-governance-center-identifier--治理中心标识--governance-center-identifier) | 治理中心标识 | Governance Center Identifier | 中心指认自己的名字，首次启动定下、不变、跟着数据走；**不是地址、不是秘密**，搬家还是另一个中心比它 |
| [UL-deployment-parameter](terms/grounding-and-isolation.md#ul-deployment-parameter--部署参数--deployment-parameter) | 部署参数 | Deployment Parameter | 「按部署配置」那些值的统称，运维者给值、缺一不可、改了只影响此后；**不是范围化对象** |
| [UL-subprocess-environment-allowlist](terms/grounding-and-isolation.md#ul-subprocess-environment-allowlist--子进程环境变量名单--subprocess-environment-allowlist) | 子进程环境变量名单 | Subprocess Environment Allowlist | 只从父进程复制名单内且存在的变量，不自动继承其余变量 |
| [UL-credential-custodian](terms/grounding-and-isolation.md#ul-credential-custodian--凭据保管方--credential-custodian) | 凭据保管方 | Credential Custodian | 拿着凭据本体的那一方，**只按条件交出、不拿别的顶上**，落地只以密文；**只保管，不决定配哪一把**；本版只在据点 |
| [UL-package-source](terms/grounding-and-isolation.md#ul-package-source--skill-包来源--skill-package-source) | Skill 包来源 | Skill Package Source | 按内容摘要交出 Skill 包字节的那一方；**不是资产来源，也不是来源层**，不判定用哪一份、谁能读；已发布版本由包的读口经适配担任 |
| [UL-human-seat](terms/grounding-and-isolation.md#ul-human-seat--人的座位--human-seat) | 人的座位 | Human Seat | 一台机器上只有一份、归坐在它前面的人用的东西的**总称**：指针、焦点、剪贴板、前台与看得见的窗口、人正在用的窗口；动了任何一样就叫占座，**立刻复原也算** |
| [UL-window-holder](terms/grounding-and-isolation.md#ul-window-holder--窗口归属--window-holder) | 窗口归属 | Window Holder | 一个应用窗口此刻归哪个会话还是归人，**至多归一方**；归人只指接手或交接，那时 agent 不能看也不能动 |
| [UL-graphical-interface-facility](terms/grounding-and-isolation.md#ul-graphical-interface-facility--图形界面设施--graphical-interface-facility) | 图形界面设施 | Graphical-Interface Facility | 读取和操作这台机器上真实应用的窗口的那种环境设施，键是 `desktop`；**不是工具 `Computer`，也不是桌面客户端** |
| [UL-application-exclusion-list](terms/grounding-and-isolation.md#ul-application-exclusion-list--应用禁用名单--application-exclusion-list) | 应用禁用名单 | Application Exclusion List | 图形界面设施不看也不动的应用；每项带是谁给的与一句「改用什么」；**放行越不过它**，租户能放开装配给的项 |
| [UL-agent-display](terms/grounding-and-isolation.md#ul-agent-display--agent-屏--agent-display) | agent 屏 | Agent Display | 在人的登录会话里为 agent 多接的一块虚拟显示器，有 agent 用到时才有；**指针、焦点与剪贴板仍和人共用** |
| [UL-browser-identity](terms/grounding-and-isolation.md#ul-browser-identity--浏览器身份--browser-identity) | 浏览器身份 | Browser Identity | 浏览器设施里的一组登录状态与站点存储；范围是会话（只在内存）或租户（落盘共用）；**不代表谁** |
| [UL-browser-tab](terms/grounding-and-isolation.md#ul-browser-tab--浏览器标签--browser-tab) | 浏览器标签 | Browser Tab | 浏览器设施里的一个页面，归打开它的调用所在的作用域；不落盘；**不是人自己浏览器里的标签页** |
| [UL-tab-holder](terms/grounding-and-isolation.md#ul-tab-holder--标签归属--tab-holder) | 标签归属 | Tab Holder | 一个浏览器标签此刻归 agent 还是人，**只归其一**；归人时 agent 的操作被拒，读取也一样 |
| [UL-tab-lock](terms/grounding-and-isolation.md#ul-tab-lock--标签锁--tab-lock) | 标签锁 | Tab Lock | 人加在一个浏览器标签上的锁：agent 和人都不能操作，也不会被收回；**只有人能上能解** |
| [UL-desktop-lock](terms/grounding-and-isolation.md#ul-desktop-lock--桌面锁--desktop-lock) | 桌面锁 | Desktop Lock | 人加在一个窗口、一个应用或全部应用上的锁：agent 看与动都不行，人照常用；**只有人能上能解** |

## [取用与可用性](terms/reach-and-availability.md)

**一样能力此刻够不够得着、做不做得了。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-residency](terms/reach-and-availability.md#ul-residency--常驻--residency) | 常驻 | Residency | 能力身份始终对 agent 可见；**是引用上的一项偏好类设置，不是资产的属性**；可见时展示什么归装配策略；可以是工具、Skill 简介或常驻 MCP 接入点的动作；会话里的常驻工具组成常驻工具集合 |
| [UL-residency-holder](terms/reach-and-availability.md#ul-residency-holder--常驻持有者--residency-holder) | 常驻持有者 | Residency Holder | 保存首次 shape 并在采用点供给它的角色，会话是一种；不另建身份或生命周期 |
| [UL-resident-tool-set](terms/reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set) | 常驻工具集合 | Resident Tool Set | 常驻持有者的全部常驻工具及各自首次 shape；**只增不减，名字与参数形状在持有者存续期间不变**；不是主会话的「常驻」 |
| [UL-tool-entry](terms/reach-and-availability.md#ul-tool-entry--工具条目--tool-entry) | 工具条目 | Tool Entry | 工具入口里可发现、可调用的一项；**是视图**，按主体此刻的事实现算 |
| [UL-tool-entry-source](terms/reach-and-availability.md#ul-tool-entry-source--工具条目来源--tool-entry-source) | 工具条目来源 | Tool Entry Source | 另一个领域向工具入口登记、按需交出工具条目的那个角色；MCP 是一个；**不登记工具** |
| [UL-current-availability](terms/reach-and-availability.md#ul-current-availability--当下可用性--current-availability) | 当下可用性 | Current Availability | **依赖解析的结果，不是开关**；每一次执行尝试开始前重算。**可见但用了一定失败**，与禁用不同 |
| [UL-invocation-condition](terms/reach-and-availability.md#ul-invocation-condition--调用条件--invocation-condition) | 调用条件 | Invocation Condition | 命令声明的、会话此刻必须成立的事实；不成立时调到它不运行并说明原因，**不是权限** |
| [UL-stand-in](terms/reach-and-availability.md#ul-stand-in--替换件--stand-in) | 替换件 | Stand-in | 不可用时占在原位的**同形呈现**：只换说明，调用必得「不可用」；常驻工具的形状取首次定义 |
| [UL-same-shape](terms/reach-and-availability.md#ul-same-shape--同形--same-shape) | 同形 | Same Shape | 两份工具定义的名字、种类、参数契约与命令表都相等；说明、返回、声明、版本与执行者不参与 |
| [UL-dependency-declaration](terms/reach-and-availability.md#ul-dependency-declaration--依赖声明--dependency-declaration) | 依赖声明 | Dependency Declaration | **一串必需项的抽象名字**，种类不限；**只有且，只有必需** |
| [UL-session-asset-registry](terms/reach-and-availability.md#ul-session-asset-registry--会话资产注册表--session-asset-registry) | 会话资产注册表 | Session Asset Registry | 会话里一类资产此刻认得的那一批，**经它取**；reload 只重填对应那一张；权限收回不等 reload——**命令即时去掉，装进运行的资产自下一次运行起**；常驻工具的名字与参数形状在会话内不变 |
| [UL-governance-center-health-check](terms/reach-and-availability.md#ul-governance-center-health-check--治理中心体检--governance-center-health-check) | 治理中心体检 | Governance Center Health Check | 中心「我在不在、能不能答」的自述；公开部分恰三样、登录前可读，**不含治理事实与秘密** |
| [UL-governance-center-reachability](terms/reach-and-availability.md#ul-governance-center-reachability--治理中心可达性--governance-center-reachability) | 治理中心可达性 | Governance Center Reachability | 据点对所属中心**此刻在不在应答**的观察，答复说什么不影响它；**不作任何准入依据**，不可达时开着的会话照常干活 |
| [UL-protocol-availability](terms/reach-and-availability.md#ul-protocol-availability--协议可用性--protocol-availability) | 协议可用性 | Protocol Availability | 一个部署此刻挂着哪些公开协议，加只增不减的修订号；**和调用者无关、不需要登录**；只说存在，不说允不允许；不是当下可用性 |
| [UL-canvas-renderable](terms/reach-and-availability.md#ul-canvas-renderable--可画布渲染--canvas-renderable) | 可画布渲染 | Canvas-Renderable | 一类对象的性质：拥有它的领域此刻声明着，这一类才摆得上画布；**是「一类」的，不是允许** |
| [UL-mcp-connection](terms/reach-and-availability.md#ul-mcp-connection--mcp-连接--mcp-connection) | MCP 连接 | MCP Connection | 接入点为一个租户、以一个对端账号与对端的接通，是协商得到的一组结果，不带进程；**按租户与账号分开，不是连接件** |
| [UL-mcp-action-catalog](terms/reach-and-availability.md#ul-mcp-action-catalog--mcp-动作清单--mcp-action-catalog) | MCP 动作清单 | MCP Action Catalog | 按租户、对端账号与接入点持有保存的最近合法动作集合；对端不再提供的动作从中消失；**整份更新，不是动作空间** |
| [UL-mcp-known-action](terms/reach-and-availability.md#ul-mcp-known-action--mcp-已知动作--mcp-known-action) | MCP 已知动作 | MCP Known Action | 动作清单里由合法发现取得的一个对端动作，在工具入口里是它的接入点那一个工具条目的一个命令；**不可用在接入点这一级说明**，只有常驻接入点的动作有同形替换件 |
| [UL-mcp-event-type](terms/reach-and-availability.md#ul-mcp-event-type--mcp-事件类型--mcp-event-type) | MCP 事件类型 | MCP Event Type | 一个 MCP 接入点的对端声明的、它会发生的一类事件：类型名、说明、订阅参数与内容的形状；**不是连接件事件类型，也不是通知事件类型** |
| [UL-mcp-event-subscription](terms/reach-and-availability.md#ul-mcp-event-subscription--mcp-事件订阅--mcp-event-subscription) | MCP 事件订阅 | MCP Event Subscription | 本系统向一个接入点的对端要一类事件的一条耐久记录，带着收到的位置；正本在本系统；**不是事件订阅，也不是通知订阅** |
| [UL-mcp-skill](terms/reach-and-availability.md#ul-mcp-skill--mcp-技能--mcp-skill) | MCP 技能 | MCP Skill | 一个接入点的对端经连接提供的一个技能，随接入点来去；**不是资产**，名字带接入点的前缀 |
| [UL-skill-entry-source](terms/reach-and-availability.md#ul-skill-entry-source--技能条目来源--skill-entry-source) | 技能条目来源 | Skill Entry Source | 另一个领域向 `Skills` 入口登记、按需交出不在资产里的技能的那个角色；MCP 是一个 |
| [UL-command-entry](terms/reach-and-availability.md#ul-command-entry--入口项--command-entry) | 入口项 | Command Entry | 一个会话此刻能用名字点名的一项：引用型、提示词命令、系统命令；位置由种类定；**是视图**，现算不存 |
| [UL-command-entry-source](terms/reach-and-availability.md#ul-command-entry-source--入口来源--command-entry-source) | 入口来源 | Command Entry Source | 向命令登记、按需交出入口项的角色；被点名时连参数收到，答内容、操作请求或参数不对；Skill、资产、各流程各是一个；一个来源一个名字空间 |
| [UL-device-port](terms/reach-and-availability.md#ul-device-port--设备口--device-port) | 设备口 | Device Port | 桌面应用借给一份 Plugin 的界面代码的一样设备能力，例如连续看一个窗口 |
| [UL-observation-lend](terms/reach-and-availability.md#ul-observation-lend--观测出借--observation-lend) | 观测出借 | Observation Lend | 让一份 Plugin 的界面连续看一个目标的一份许可；目标只由人指定，外沿一直有标记，人能收回 |
| [UL-isolated-page](terms/reach-and-availability.md#ul-isolated-page--隔离页--isolated-page) | 隔离页 | Isolated Page | 桌面应用借给一份 Plugin 的界面代码的一个框，画一段不是它自己写的 HTML；边写边画，读不到应用与登录 |

## [执行与收场](terms/execution-and-outcome.md)

**一件事怎么跑、跑时跟外面说什么、跑偏了谁接手、最后怎么了结。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-tool-definition](terms/execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition) | 工具定义 | Tool Definition | 一个工具在模型与执行面前的完整表示，**装载时由资产与实现派生**，是视图 |
| [UL-read-only-command](terms/execution-and-outcome.md#ul-read-only-command--只读命令声明--read-only-command-declaration) | 只读命令声明 | Read-only Command Declaration | 作者对一个命令的声明：它不改变别的调用看得到的东西，所以同一批动作里可以与别的动作同时进行 |
| [UL-tool-programmability](terms/execution-and-outcome.md#ul-tool-programmability--工具可编程调用许可--tool-programmability) | 工具可编程调用许可 | Tool Programmability | 工具定义的 `programmable` 属性，只有显式 true 允许 Agent 脚本组合或编排调用 |
| [UL-tool-execution](terms/execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution) | 工具执行 | Tool Execution | 一次执行，**计算资源，绑会话不绑实例** |
| [UL-call-acceptance](terms/execution-and-outcome.md#ul-call-acceptance--调用受理--call-acceptance) | 调用受理 | Call Acceptance | Tool 收下一次调用：核参数、可用、资格与环境，写受理记录；**不判许不许**，那是放行判断 |
| [UL-background-execution](terms/execution-and-outcome.md#ul-background-execution--后台执行--background-execution) | 后台执行 | Background Execution | 不占当前这一轮地跑，**不声明就是不能** |
| [UL-call-intent](terms/execution-and-outcome.md#ul-call-intent--调用意图--call-intent) | 调用意图 | Call Intent | 发起一次工具调用时写的一句「为什么」；**只用来辨认，不参与任何裁决**；可能转后台的调用必须带 |
| [UL-foreground-time-limit](terms/execution-and-outcome.md#ul-foreground-time-limit--前台上限--foreground-time-limit) | 前台上限 | Foreground Time Limit | 一次执行在前台最多跑多久，**等待态不算**；到点允许后台的转后台、不许的被中断，**不是失败** |
| [UL-tool-concurrency-limit](terms/execution-and-outcome.md#ul-tool-concurrency-limit--工具并发上限--tool-concurrency-limit) | 工具并发上限 | Tool Concurrency Limit | 同一会话里同一工具同时执行的次数上限，前后台一起算；**超出的排队不拒绝** |
| [UL-model-call](terms/execution-and-outcome.md#ul-model-call--一次模型调用--model-call) | 一次模型调用 | Model Call | 发出请求到真实收场；结果确认后清理模型副本，原身份与账保留；**与工具执行是兄弟** |
| [UL-upstream-send](terms/execution-and-outcome.md#ul-upstream-send--一次发出--upstream-send) | 一次发出 | Upstream Send | 调用里经**一家**供应商发出的那一次；失败的每次留痕、不进方程；**一次调用可多次发出、只有一份回复** |
| [UL-first-token](terms/execution-and-outcome.md#ul-first-token--首-token--first-token) | 首 token | First Token | 回复交出的**第一样内容**，不论模态；它之后一律不重发、不回在途 |
| [UL-model-response](terms/execution-and-outcome.md#ul-model-response--模型响应体--model-response) | 模型响应体 | Model Response | 每份已确认模型请求责任的收场记录；**记录存在不证明已发送**，进日志不进上下文；**裸写「响应体」不作数** |
| [UL-output-token-budget](terms/execution-and-outcome.md#ul-output-token-budget--输出-token-预算--output-token-budget) | 输出 token 预算 | Output Token Budget | 一次模型请求允许上游产出的 token 数：显式带了取显式的，没带取档案的输出上限；**不是档案的输出上限本身** |
| [UL-reply-buffer-budget](terms/execution-and-outcome.md#ul-reply-buffer-budget--回复缓冲预算--reply-buffer-budget) | 回复缓冲预算 | Reply Buffer Budget | 输出 token 预算乘每 token 字节上界，解码一次回复时本地最多缓冲的字节总数；推理、参数、字符串、单帧共用这一个数 |
| [UL-reply-capacity](terms/execution-and-outcome.md#ul-reply-capacity--回复容量--reply-capacity) | 回复容量 | Reply Capacity | 一套装配沿途每一层都收得下的一次回复的最大字节数；回复缓冲预算超过它时 Model 显式带上折成的输出 token 数；**不是回复缓冲预算** |
| [UL-tool-wait-state](terms/execution-and-outcome.md#ul-tool-wait-state--工具等待态--tool-wait-state) | 工具等待态 | Tool Wait State | 一次工具执行停下来等一个应答，**「谁来应答」不是它的一部分** |
| [UL-frame-emission](terms/execution-and-outcome.md#ul-frame-emission--发帧--frame-emission) | 发帧 | Frame Emission | 跑的过程中交出「我正在干什么」，**不承诺任何事** |
| [UL-execution-frame](terms/execution-and-outcome.md#ul-execution-frame--执行帧--execution-frame) | 执行帧 | Execution Frame | **一条 `ToolInternalMessage` 的到达增量**，走与模型回复同一套到达语法 |
| [UL-tool-output](terms/execution-and-outcome.md#ul-tool-output--工具产出--tool-output) | 工具产出 | Tool Output | 三部分，**读者不同**；帧只给人看，agent 看不到 |
| [UL-call-account](terms/execution-and-outcome.md#ul-call-account--调用账目--call-account) | 调用账目 | Call Account | 一次调用或执行花了什么、产出多少的账；**进日志不进上下文**，费用拿不到记未知 |
| [UL-usage-fact](terms/execution-and-outcome.md#ul-usage-fact--用量事实--usage-fact) | 用量事实 | Usage Fact | 一次发出或一次工具执行给统计看的那一面；**只有数与标识**，由产生方保管，清理后仍在 |
| [UL-context-occupancy](terms/execution-and-outcome.md#ul-context-occupancy--上下文占比--context-occupancy) | 上下文占比 | Context Occupancy | 最近一次主循环请求的全部输入占模型窗口的比例；**是读数不是用量**，不求实时 |
| [UL-attachment](terms/execution-and-outcome.md#ul-attachment--附件--attachment) | 附件 | Attachment | 存进存储、不进对话，agent 自己去取 |
| [UL-result-offloading](terms/execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading) | 结果卸载 | Result Offloading | 另存模型正文，首次消息呈现作者摘要或机械预览和有限期读回引用 |
| [UL-offloaded-result](terms/execution-and-outcome.md#ul-offloaded-result--被卸载的原始结果--offloaded-result) | 被卸载的原始结果 | Offloaded Result | 卸载后另存的完整模型正文，不含程序值与原生资源目标 |
| [UL-offloading-threshold](terms/execution-and-outcome.md#ul-offloading-threshold--卸载触发阈值--offloading-threshold) | 卸载触发阈值 | Offloading Threshold | 正文可直接呈现给模型的最大字节数，作者上限与系统上限取小；**只决定是否卸载**；裸写「触发阈值」不作数 |
| [UL-offload-preview-budget](terms/execution-and-outcome.md#ul-offload-preview-budget--卸载预览预算--offload-preview-budget) | 卸载预览预算 | Offload Preview Budget | 卸载后首次给模型的预览部分的上限，作者预览上限、系统预览上限与触发阈值的 1/k 取最小；**描述头是元信息，不计入，另有固定上限**；**与正文大小无关** |
| [UL-mechanical-preview](terms/execution-and-outcome.md#ul-mechanical-preview--机械预览--mechanical-preview) | 机械预览 | Mechanical Preview | 作者无摘要时系统按格式算出的预览：描述头加对齐节选，JSON 文档给大纲；**不给截断的 JSON** |
| [UL-read-expiry-window](terms/execution-and-outcome.md#ul-read-expiry-window--读回到期窗口--read-expiry-window) | 读回到期窗口 | Read Expiry Window | 到期时间前后各 ε 的时间段，窗口内读回可能成功也可能被拒；**跨过到期答找不到，不答损坏** |
| [UL-body-entry](terms/execution-and-outcome.md#ul-body-entry--正文条目--body-entry) | 正文条目 | Body Entry | 账本对一份卸载正文的权威记录：意图、封存、关联恰好一个结果、回收；**不存字节，也不存期限** |
| [UL-output-body](terms/execution-and-outcome.md#ul-output-body--输出正文--output-body) | 输出正文 | Output Body | 一次工具执行运行中写下的输出；**结束前就能按位置读**，结束后是结果的卸载原文 |
| [UL-body-bytes](terms/execution-and-outcome.md#ul-body-bytes--正文字节--body-bytes) | 正文字节 | Body Bytes | 正文存储保存的一份正文的不可变字节；**存储没有业务状态，有字节不等于可读** |
| [UL-due-index](terms/execution-and-outcome.md#ul-due-index--到期索引--due-index) | 到期索引 | Due Index | 账本按租户与到期时间为回收排期、撤销排期的原语；**回收唯一的调度来源** |
| [UL-write-permit](terms/execution-and-outcome.md#ul-write-permit--写入许可--write-permit) | 写入许可 | Write Permit | 正文条目耐久开启后账本签发的有时限写入授权，绑定租户、调用、正文、执行代次与截止时间；**存储自己校验签名和截止时间** |
| [UL-delivery-release](terms/execution-and-outcome.md#ul-delivery-release--交付责任解除--delivery-release) | 交付责任解除 | Delivery Release | 生产方（一次模型调用或一次工具执行）对已收场结果所负交付责任的解除，消费方处理完成或可靠保管后成立，只有两条路径；**模型一侧叫 ACK**；**读到、展示、开始处理都不够**；**不是事件流确认** |
| [UL-consumption-position](terms/execution-and-outcome.md#ul-consumption-position--消费位置--consumption-position) | 消费位置 | Consumption Position | 一次调用的结果要交回的那一处；发起时确定，换推进者、重建、恢复都不改；**结果不变成新输入** |
| [UL-execution-outcome](terms/execution-and-outcome.md#ul-execution-outcome--执行收场--execution-outcome) | 执行收场 | Execution Outcome | 六种，**非完成的四种里只有一种是失败** |
| [UL-truncated-reply](terms/execution-and-outcome.md#ul-truncated-reply--截断的回复--truncated-reply) | 截断的回复 | Truncated Reply | 以「完成、到上限」收尾的回复，带截断来源：上游的输出 token 预算或本地的回复缓冲预算；半截的调用不执行；**不是被打断，不是故障** |
| [UL-consecutive-veto-limit](terms/execution-and-outcome.md#ul-consecutive-veto-limit--连续否决上限--consecutive-veto-limit) | 连续否决上限 | Consecutive Veto Limit | **已弃用**：现行规则下连续拒收不设次数上限，不因此使 Run 失败；**不是试尽** |
| [UL-open-work](terms/execution-and-outcome.md#ul-open-work--未结工作--open-work) | 未结工作 | Open Work | 一条工作线里已发起或已受理、还没了结的工作，从日志算出；**结局未知的执行仍算未结** |
| [UL-nominal-path](terms/execution-and-outcome.md#ul-nominal-path--主路径--nominal-path) | 主路径 | Nominal Path | 一层没出非常态时本该的样子，**推进式或稳态式** |
| [UL-off-nominal](terms/execution-and-outcome.md#ul-off-nominal--非常态--off-nominal) | 非常态 | Off-Nominal | 某层此刻不在主路径上，**是状态不是一类事，与报错无关** |
| [UL-escalation](terms/execution-and-outcome.md#ul-escalation--上交--escalation) | 上交 | Escalation | 了结不了就把处置权交给外面一层，**交身份与分类不交正文** |
| [UL-retry-exhaustion](terms/execution-and-outcome.md#ul-retry-exhaustion--试尽--retry-exhaustion) | 试尽 | Retry Exhaustion | 模型调用这一层**不再有可试的手段**，是拓展件的判断；**只管故障** |
| [UL-model-call-escalation-cause](terms/execution-and-outcome.md#ul-model-call-escalation-cause--模型调用上交成因--model-call-escalation-cause) | 模型调用上交成因 | Model-Call Escalation Cause | 上交时带的**恰八个**分类，答「谁能让它不再发生」；状态码另外原样带着 |
| [UL-terminal-disposition](terms/execution-and-outcome.md#ul-terminal-disposition--终局--terminal-disposition) | 终局 | Terminal Disposition | 交到头也回不去了；**落终局的是那件事，不是那一层** |
| [UL-unit-busy](terms/execution-and-outcome.md#ul-unit-busy--单元在办--unit-busy) | 单元在办 | Unit Busy | 会话单元此刻有一轮开着或有请求在持有者上处理；由持有者陈述，只用来给持有者的倒下记账；**不是未结工作，不是肇事判断** |
| [UL-unit-pause](terms/execution-and-outcome.md#ul-unit-pause--单元暂停--unit-pause) | 单元暂停 | Unit Pause | 在办的工作连续到上限次数被持有者的倒下打断后不再自动重放：在途一轮以它为原因失败、会话等人；**挡推进不挡读**；弃用 ~~毒单元~~ |
| [UL-unit-isolation](terms/execution-and-outcome.md#ul-unit-isolation--单元隔离--unit-isolation) | 单元隔离 | Unit Isolation | 只写结局时持有者又倒下，daemon 不再把单元交给任何进程、前门直接作答；**「暂停不挡读」唯一的例外**；不是沙箱的隔离 |
| [UL-schedule](terms/execution-and-outcome.md#ul-schedule--日程--schedule) | 日程 | Schedule | 包含一份工作例程描述的日程安排，同时持有一次性或重复的时间规则、边界与补跑／重叠声明；每次实际形成的工作以定时作业区分。 |
| [UL-system-schedule](terms/execution-and-outcome.md#ul-system-schedule--系统日程--system-schedule) | 系统日程 | System Schedule | 系统自身拥有、只触发机械操作的日程；不归账号、组织或租户，不启动 agent 会话。 |
| [UL-job](terms/execution-and-outcome.md#ul-job--作业--job) | 作业 | Job | 人、agent 或系统调度器发起并经准入接受的单次工作，具有独立身份、冻结要求、来源和结果。 |
| [UL-scheduled-job](terms/execution-and-outcome.md#ul-scheduled-job--定时作业--scheduled-job) | 定时作业 | Scheduled Job | 系统调度器按日程有效时刻接受的作业变体，保留安排作者及来源，沿用作业身份与生命周期。 |
| [UL-schedule-subscription](terms/execution-and-outcome.md#ul-schedule-subscription--日程订阅--schedule-subscription) | 日程订阅 | Schedule Subscription | 一名 owner 对系统日程定义的独立采用关系，具有可指认身份、所选定义版本、参数、管理状态和接受历史。取消阻止该订阅的新接受，已有 Job 保持各自责任。 |
| [UL-scheduled-execution](terms/execution-and-outcome.md#ul-scheduled-execution--定时执行--scheduled-execution) | 定时执行 | Scheduled Execution | 履行已接受定时作业中执行部分的过程，按冻结意图调用已注册程序，或将指令交给新建或指定的已有 agent 会话。 |
| [UL-scheduled-notification](terms/execution-and-outcome.md#ul-scheduled-notification--定时通知--scheduled-notification) | 定时通知 | Scheduled Notification | 日程到期工作中向目标租户发送通知的过程，可由纯通知作业承担，也可与执行组合在同一个作业中；通知动作本身不另建 agent 工作会话。 |
| [UL-schedule-date-policy](terms/execution-and-outcome.md#ul-schedule-date-policy--日程日期处理策略--schedule-date-policy) | 日程日期处理策略 | Schedule Date Policy | 基础候选遇非工作日时保持、跳过或向前／向后移到工作日。 |
| [UL-schedule-catch-up-policy](terms/execution-and-outcome.md#ul-schedule-catch-up-policy--日程补跑策略--schedule-catch-up-policy) | 日程补跑策略 | Schedule Catch-up Policy | 日程声明是否补跑及当前时刻前最近最多补多少次；不重跑已有 Job。 |
| [UL-schedule-overlap-policy](terms/execution-and-outcome.md#ul-schedule-overlap-policy--日程重叠策略--schedule-overlap-policy) | 日程重叠策略 | Schedule Overlap Policy | 同一日程的新工作遇到先前未结束动作时，选择跳过、停止先前后执行、独立并行或等待执行。 |
| [UL-job-notification-policy](terms/execution-and-outcome.md#ul-job-notification-policy--作业通知策略--job-notification-policy) | 作业通知策略 | Job Notification Policy | **已弃用**：作业的每个实际事件都交给通知，提醒谁、多急归通知订阅与注意力策略 |
| [UL-output-generation](terms/execution-and-outcome.md#ul-output-generation--输出代--output-generation) | 输出代 | Output Generation | 工程遥测提供者里整体准备、启用、排空、关闭的一组输出实现；**不是 Cordis 插件换代**；形态未定 |
| [UL-drb-release](terms/execution-and-outcome.md#ul-drb-release--drb-的释放--drb-release) | DRB 的释放 | DRB Release | 结束一份 DRB 的在用：之后不能经它做事、收东西，订了的会话各收一次释放通知；保留为已释放；**不删除，不连带成员，不是放行** |


## [交互与派发](terms/interaction-and-dispatch.md)

**agent 跟人、跟别的 agent 怎么来往，外面怎么进来，人从哪一面碰到它。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-agent-dispatch](terms/interaction-and-dispatch.md#ul-agent-dispatch--agent-派发--agent-dispatch) | agent 派发 | Agent Dispatch | `spawn` / `delegate` / `handoff` 三种，是一个命令的三种方式，**五维取值不同** |
| [UL-inter-agent-communication](terms/interaction-and-dispatch.md#ul-inter-agent-communication--agent-间通信--inter-agent-communication) | agent 间通信 | Inter-Agent Communication | **一条规则**：同租户、未归档、此刻许发就通；不要求派发关系 |
| [UL-subagent](terms/interaction-and-dispatch.md#ul-subagent--子-agent--subagent) | 子 agent | Subagent | 会话是当前会话之**子会话**的那个；**`handoff` 与第三方 harness 不算** |
| [UL-dispatch-report](terms/interaction-and-dispatch.md#ul-dispatch-report--派发报告--dispatch-report) | 派发报告 | Dispatch Report | **终结这次派发，不是那个会话**；只来一次 |
| [UL-dispatch-record](terms/interaction-and-dispatch.md#ul-dispatch-record--派发记录--dispatch-record) | 派发记录 | Dispatch Record | 一次派发留下的耐久记录；**不住在会话日志里，也不住在那次调用里** |
| [UL-dynamic-workflow](terms/interaction-and-dispatch.md#ul-dynamic-workflow--动态工作流--dynamic-workflow) | 动态工作流 | Dynamic Workflow | agent 把一件铺得开的活编排成一张环图一次交出去，后台跑完，结局回到对话；问不到人，人和发起者都能中断 |
| [UL-carrier-session](terms/interaction-and-dispatch.md#ul-carrier-session--承载会话--carrier-session) | 承载会话 | Carrier Session | 承载一次动态工作流的子会话：无人值守，只收一份输入，只跑一次，收口处置是撤回；人能点进去看图 |
| [UL-hitl](terms/interaction-and-dispatch.md#ul-hitl--人在回路--human-in-the-loop) | 人在回路 | Human in the Loop | 停下来等人，**没有上限** |
| [UL-run-wait-state](terms/interaction-and-dispatch.md#ul-run-wait-state--运行等待态--run-wait-state) | 运行等待态 | Run Wait State | 系统算出来的、**直接把 run 停住**的那种等 |
| [UL-decision-card](terms/interaction-and-dispatch.md#ul-decision-card--决策卡片--decision-card) | 决策卡片 | Decision Card | 让人**当场**就能判断；**一张只能答一次**；来源三种：agent / 系统 / 拓展件 |
| [UL-release-detail](terms/interaction-and-dispatch.md#ul-release-detail--放行详情--release-detail) | 放行详情 | Release Detail | 放行卡片上讲这一次调用具体要做什么的那一块；由能力的实现方算；条目必有，带种类的值可选 |
| [UL-release-target](terms/interaction-and-dispatch.md#ul-release-target--放行目标--release-target) | 放行目标 | Release Target | 一次要放行的动作落在哪里；实现方读出的一个可逐字比较的值；判断、卡片与执行用同一个；读不出就是没有 |
| [UL-card-batch](terms/interaction-and-dispatch.md#ul-card-batch--一批卡片--card-batch) | 一批卡片 | Card Batch | 一次停下来产生的那批卡片，全了才解除阻塞 |
| [UL-decision-pool](terms/interaction-and-dispatch.md#ul-decision-pool--决策池--decision-pool) | 决策池 | Decision Pool | 租户内所有等着的卡片，**是陈列不是主体** |
| [UL-admission-decision](terms/interaction-and-dispatch.md#ul-admission-decision--放行判断--admission-decision) | 放行判断 | Admission Decision | 一个函数，**既是判官也是撰稿人**；权限设置、会话授权、运行模式合起来判 |
| [UL-inquiry](terms/interaction-and-dispatch.md#ul-inquiry--问询--inquiry) | 问询 | Inquiry | agent 主动问人，**一次问全** |
| [UL-approval-request](terms/interaction-and-dispatch.md#ul-approval-request--请示--approval-request) | 请示 | Approval Request | **已弃用**：agent 不向人要授权；许不许由放行判断对真正的动作决定，需要人点头时系统出放行卡片 |
| [UL-session-authorization-context](terms/interaction-and-dispatch.md#ul-session-authorization-context--会话授权上下文--session-authorization-context) | 会话授权上下文 | Session Authorization Context | 工作线承载的一次或本会话授权表达，**按序保存**；**是数据不是结论**，归档不丢 |
| [UL-authorization-expression](terms/interaction-and-dispatch.md#ul-authorization-expression--授权表达--authorization-expression) | 授权表达 | Authorization Expression | 可指认的授权表达：来源 × 方向 × 作用域；一次/本会话追加流水，全局按资格写设置；「决策记录」是弃用说法 |
| [UL-carried-permission](terms/interaction-and-dispatch.md#ul-carried-permission--沿用许可--carried-permission) | 沿用许可 | Carried Permission | 派发时带给子会话的一条引用：派发者哪条工作线、哪项权限、哪个放行目标；**派发者那一侧放不行它就不算数**，可用多次 |
| [UL-let-through-request](terms/interaction-and-dispatch.md#ul-let-through-request--免问请求--let-through-request) | 免问请求 | Let-through Request | Agent 定义里写的「这一项想不用问」；**只是请求，人打开才算数**；打开之后是限定到这份定义的权限挑选 |
| [UL-grant-reference](terms/interaction-and-dispatch.md#ul-grant-reference--授权引用--grant-reference) | 授权引用 | Grant Reference | 一次放行点名它凭的那一份授权：哪一层、归谁、哪一笔或哪一次裁定；**只记在放行判断的记录里**，寿命跟着那一层 |
| [UL-action-review](terms/interaction-and-dispatch.md#ul-action-review--动作审查--action-review) | 动作审查 | Action Review | `auto_permission` 下对一件本该问人的事的一次独立判断；**不授权，不替人答卡** |
| [UL-action-reviewer](terms/interaction-and-dispatch.md#ul-action-reviewer--动作审查者--action-reviewer) | 动作审查者 | Action Reviewer | 替放行判断看一件本该问人的事的那一方，至多一个；**不授权** |
| [UL-review-conclusion](terms/interaction-and-dispatch.md#ul-review-conclusion--审查结论--review-conclusion) | 审查结论 | Review Conclusion | 放、不放、交给人、没审成，恰四种；**没审成不当成放** |
| [UL-persons-own-words](terms/interaction-and-dispatch.md#ul-persons-own-words--人的原话--persons-own-words) | 人的原话 | Person's Own Words | 人亲手输入的话与人写的作业目的；agent 写的、程序替人送的不算 |
| [UL-inbound-arrival](terms/interaction-and-dispatch.md#ul-inbound-arrival--入站到达--inbound-arrival) | 入站到达 | Inbound Arrival | 外面送进一条工作线、会成为会话消息、**被受理之后**的那条事实；**不含卡片答复与控制指令**，**不是消息本身**，**裸写「到达」不作数** |
| [UL-background-result-eligibility](terms/interaction-and-dispatch.md#ul-background-result-eligibility--后台结果投递资格--background-result-eligibility) | 后台结果投递资格 | Background Result Eligibility | 转了后台的执行，真实结局还能不能作为入站到达进入它的工作线；只有归档撤销，关上发起它的会话、单独停止与取消 Run 都不撤销 |
| [UL-non-waking-input](terms/interaction-and-dispatch.md#ul-non-waking-input--不叫醒的输入--non-waking-input) | 不叫醒的输入 | Non-waking Input | 已受理、但**不能单独使会话开始一轮**的入站到达；停止提醒与被停调用的结局 |
| [UL-input-source](terms/interaction-and-dispatch.md#ul-input-source--输入来源--input-source) | 输入来源 | Input Source | 一个业务向会话登记的声明：这类输入是谁、凭什么送来；不写作者角色；登记不等于许可 |
| [UL-input-fate](terms/interaction-and-dispatch.md#ul-input-fate--输入的去向--input-fate) | 输入的去向 | Input Fate | 一条已受理的输入现在在哪一步、属于哪一轮、那一轮怎样结束；只从工作线日志算，换没换过会话答法一样 |
| [UL-history-search](terms/interaction-and-dispatch.md#ul-history-search--搜历史--history-search) | 搜历史 | History Search | 在一个租户全部会话的历史里按范围、类型与内容找到具体的消息；如实说明找全了没有 |
| [UL-history-index](terms/interaction-and-dispatch.md#ul-history-index--历史索引--history-index) | 历史索引 | History Index | 给搜历史加速的投影；可重建、可落后；命中以日志原文为准 |
| [UL-background-call-number](terms/interaction-and-dispatch.md#ul-background-call-number--后台调用短号--background-call-number) | 后台调用短号 | Background Call Number | 工作线给一项后台执行的编号，接续交接之后不变，**不是调用的身份** |
| [UL-inbound-target](terms/interaction-and-dispatch.md#ul-inbound-target--投递目标--inbound-target) | 投递目标 | Inbound Target | 连接件两种投递方式里 ①「已有会话开口接收」那一路的配置：进哪个会话，**本版只指一个已有的会话**；落点与身份类，**不是交付面** |
| [UL-business-flow-extension-point](terms/interaction-and-dispatch.md#ul-business-flow-extension-point--业务流程拓展点--business-flow-extension-point) | 业务流程拓展点 | Business Flow Extension Point | 拦得住请求，**碰不到已经落定的事实**；**与 Loop 拓展点并列的另一类** |
| [UL-control-command](terms/interaction-and-dispatch.md#ul-control-command--控制指令--control-command) | 控制指令 | Control Command | 对正在发生的事或队列本身的直接处置，**不是内容、不排队**，**不是入站到达** |
| [UL-queue-jump](terms/interaction-and-dispatch.md#ul-queue-jump--插队--queue-jump) | 插队 | Queue Jump | 「这句话我要现在就被看到」，**插的是时间不是位置**；**不终止运行** |
| [UL-delivery-surface](terms/interaction-and-dispatch.md#ul-delivery-surface--交付面--delivery-surface) | 交付面 | Delivery Surface | 把日志投影给人看、把人做的事送进受理的那一面，**不持有领域事实、没有自己的领域语义**；有命令行应用与桌面应用两种 |
| [UL-presentation-form](terms/interaction-and-dispatch.md#ul-presentation-form--呈现形式--presentation-form) | 呈现形式 | Presentation Form | 同一份事实交给读者的形式，**恰两种**：人读 / 机读；**别混会话运行模式** |
| [UL-look-and-feel-preference](terms/interaction-and-dispatch.md#ul-look-and-feel-preference--观感偏好--look-and-feel-preference) | 观感偏好 | Look-and-Feel Preference | 只影响好不好看、顺不顺手的那些选择，**loop 内三个角色都不消费它**；个人 context 的一部分，不是 agent 要感知的界面偏好 |
| [UL-public-observation](terms/interaction-and-dispatch.md#ul-public-observation--公开观察--public-observation) | 公开观察 | Public Observation | 公开协议里与操作并列的一类成员：一次建立，服务端一帧一帧送出进行中的投影，带原因结束；**不另存，断了重建**；不是实时媒体的通道 |
| [UL-app-shell](terms/interaction-and-dispatch.md#ul-app-shell--界面外壳--app-shell) | 界面外壳 | App Shell | 一种应用形态自己的界面代码：窗口、导航与它声明的界面插入位置；**不含任何领域的代码**；不是 Shell 工具 |
| [UL-ui-module](terms/interaction-and-dispatch.md#ul-ui-module--界面模块--ui-module) | 界面模块 | UI Module | 一个领域在客户端的界面部分，客户端装配树上的插件；**随它依赖的协议在协议可用性里出现与消失而加载与卸载** |
| [UL-ui-slot](terms/interaction-and-dispatch.md#ul-ui-slot--界面插入位置--ui-slot) | 界面插入位置 | UI Slot | 界面外壳声明的、界面模块可以往里放东西的具名位点；**设计时列出，不在运行期创建**；只放一个或放一列 |
| [UL-ui-part](terms/interaction-and-dispatch.md#ul-ui-part--界面部位--ui-part) | 界面部位 | UI Part | 界面上一种有名字、可以被指认的东西，由画它的界面模块声明；**同一种可以在屏幕上画好几处** |
| [UL-interface-inspection](terms/interaction-and-dispatch.md#ul-interface-inspection--界面检视--interface-inspection) | 界面检视 | Interface Inspection | agent 问一个连着的客户端：点名的一页在点名的模式下会是什么样，或人此刻看到的是什么样；答图与结构，**没有效果，没有客户端时答不在** |
| [UL-interface-tryout](terms/interaction-and-dispatch.md#ul-interface-tryout--界面试用--interface-tryout) | 界面试用 | Interface Tryout | agent 在这个租户自己持有的 plugin 画的那一块里点、输入、按键，答做完之后的样子或出错的原因；在另画的页上做，**别的界面只能检视** |
| [UL-ui-developer-mode](terms/interaction-and-dispatch.md#ul-ui-developer-mode--界面开发模式--ui-developer-mode) | 界面开发模式 | UI Developer Mode | 图形交付面上的一个开关；开着时人可以选取界面部位，随消息交给 agent；**关着时与没有它相同** |
| [UL-ui-selection](terms/interaction-and-dispatch.md#ul-ui-selection--界面选择--ui-selection) | 界面选择 | UI Selection | 一条输入里的一部分：人选中的一组界面部位的各一处，带序号；**受理之后不变，与人写的字分开** |
| [UL-asset-page](terms/interaction-and-dispatch.md#ul-asset-page--资产页--asset-page) | 资产页 | Asset Page | 桌面应用里人管理本租户各类资产的那一部分；按类别在左边的栏里切换；资产自己的设置在这里改 |
| [UL-asset-category-page](terms/interaction-and-dispatch.md#ul-asset-category-page--资产类别页面--asset-category-page) | 资产类别页面 | Asset Category Page | 一类资产在资产页里自己的那一页；由这一类的界面模块带来，没带来时用通用的页面；**不存事实** |
| [UL-asset-governance-port](terms/interaction-and-dispatch.md#ul-asset-governance-port--资产治理口--asset-governance-port) | 资产治理口 | Asset Governance Port | 资产的界面模块交给一类资产的界面模块的口：这一类的资产、设置项与改它们的操作；**规则不由它判** |
| [UL-agent-figure](terms/interaction-and-dispatch.md#ul-agent-figure--agent-形--agent-figure) | Agent 形 | Agent Figure | 桌面应用里代表 agent 的那一个墨圆，**屏幕上同一时刻只有一个**；用笔画说状态，口外写待答数；可以被拿出窗口留在桌面上；**不存事实** |
| [UL-figure-seat](terms/interaction-and-dispatch.md#ul-figure-seat--形座位--figure-seat) | 形座位 | Figure Seat | 界面里给 Agent 形留出的固定位置：登录门与正面上的门、家、对话头，反面上画布放的一个；**自己不画东西**，收起的一面不给座位 |
| [UL-figure-port](terms/interaction-and-dispatch.md#ul-figure-port--形口--figure-port) | 形口 | Figure Port | 界面外壳交给界面模块的口：报会话在做什么与待答数；**只交数据，没有结果** |
| [UL-awaiting-answer-count](terms/interaction-and-dispatch.md#ul-awaiting-answer-count--待答数--awaiting-answer-count) | 待答数 | Awaiting-Answer Count | 决策池里此刻等着人回答的决策卡片的张数；用琥珀写，没了结的通知不算 |
| [UL-ink-bubble](terms/interaction-and-dispatch.md#ul-ink-bubble--墨框--ink-bubble) | 墨框 | Ink Bubble | Agent 形展开的内容外面的墨边，浓淡两种；**应用自己的菜单与浮层不是墨框** |
| [UL-told-note](terms/interaction-and-dispatch.md#ul-told-note--告知笺--told-note) | 告知笺 | Told Note | 形在自己身边用浓墨框写的一句话，形在哪写在哪，同时只有最新一条；**不按时间消失，写过不等于看到** |
| [UL-companion-entry](terms/interaction-and-dispatch.md#ul-companion-entry--随身入口--companion-entry) | 随身入口 | Companion Entry | 浮在整个窗口与两面之上、能拖到任何地方的一处，在哪一面、哪一页都能对 agent 说一句话；**不是形** |
| [UL-ink-motes](terms/interaction-and-dispatch.md#ul-ink-motes--墨点--ink-motes) | 墨点 | Ink Motes | 随身入口默认的样子：同一支笔点出的几粒墨，落在一个不画出来的圆上；**只会点与干，不算一个形** |
| [UL-desk-layer](terms/interaction-and-dispatch.md#ul-desk-layer--桌面层--desk-layer) | 桌面层 | Desk Layer | 桌面应用在自己窗口之外的一块画面：透明、在所有窗口之上、点得穿，只画被拿出窗口的形与它身边写出的东西，样子和窗口里是同一套；**不存事实，界面模块放不进东西** |
| [UL-desktop-widget](terms/interaction-and-dispatch.md#ul-desktop-widget--桌面小组件--desktop-widget) | 桌面小组件 | Desktop Widget | 一份 plugin 放在桌面上的一块常驻小窗口：在所有窗口之上，标题栏由应用画并写明来源，数据经服务端；**位置与关没关掉只记在设备上，不是它的事实** |
| [UL-say-note](terms/interaction-and-dispatch.md#ul-say-note--说话笺--say-note) | 说话笺 | Say Note | 随身入口或桌面上的形写出的一张笺：选说给谁、写一句话、发出去，回的话与看过的窗口的图也在这里；**应用里只有一张，同一刻至多开着一处** |
| [UL-observation-frame](terms/interaction-and-dispatch.md#ul-observation-frame--观测框--observation-frame) | 观测框 | Observation Frame | 拿着形按住 ⌘ 时围住光标下那个别的应用窗口的一笔墨；**框的是哪个读的就是哪个，没有框就不读** |
| [UL-size-tier](terms/interaction-and-dispatch.md#ul-size-tier--字号档--size-tier) | 字号档 | Size Tier | 整个界面一起放大缩小的档位，**恰四档**：小楷、中楷、大楷、老花；不是窗口缩放 |
| [UL-application-face](terms/interaction-and-dispatch.md#ul-application-face--应用的面--application-face) | 应用的面 | Application Face | 桌面应用登录之后的正面或反面，反面是画布；**翻面只换露着的那一面**；不是交付面 |
| [UL-file-view](terms/interaction-and-dispatch.md#ul-file-view--文件画法--file-view) | 文件画法 | File View | 把一个文件来源画给人看的一种做法，登记进来；同类文件可以有几种，由人选 |
| [UL-file-source](terms/interaction-and-dispatch.md#ul-file-source--文件来源--file-source) | 文件来源 | File Source | 交给文件画法的一份内容：名字、版本、怎样读、能不能存；**不说来自哪里** |
| [UL-canvas](terms/interaction-and-dispatch.md#ul-canvas--画布--canvas) | 画布 | Canvas | 一个租户恰一张的有边的纸，人和 agent 共用；**只记什么摆在哪，不存被摆的对象** |
| [UL-canvas-item](terms/interaction-and-dispatch.md#ul-canvas-item--画布项--canvas-item) | 画布项 | Canvas Item | 画布上指着别处一个对象、带着摆法的一条记录，一个对象至多一条；**拿走不是删除** |
| [UL-canvas-arrangement](terms/interaction-and-dispatch.md#ul-canvas-arrangement--摆法--canvas-arrangement) | 摆法 | Canvas Arrangement | 一个画布项在画布上的位置、大小、上下、在哪一叠、锁没锁与最近是谁摆的；**不是落点，不是布局** |
| [UL-canvas-pile](terms/interaction-and-dispatch.md#ul-canvas-pile--一叠--canvas-pile) | 一叠 | Canvas Pile | 叠在一起的几个画布项，**只由「叠成一叠」产生**，压着不算；最后一项离开就没有了 |
| [UL-notification](terms/interaction-and-dispatch.md#ul-notification--通知--notification) | 通知 | Notification | 一个收件人的收件箱里的一条 |
| [UL-notification-source](terms/interaction-and-dispatch.md#ul-notification-source--通知来源--notification-source) | 通知来源 | Notification Source | 一个会产生通知事件的东西，在通知这里登记过 |
| [UL-notification-event-type](terms/interaction-and-dispatch.md#ul-notification-event-type--通知事件类型--notification-event-type) | 通知事件类型 | Notification Event Type | 一个通知来源声明的一类事 |
| [UL-notification-event](terms/interaction-and-dispatch.md#ul-notification-event--通知事件--notification-event) | 通知事件 | Notification Event | 一个通知来源交来的一次性事件的一次发生 |
| [UL-standing-item](terms/interaction-and-dispatch.md#ul-standing-item--持续事项--standing-item) | 持续事项 | Standing Item | 一个通知来源那边一件还没了结、要收件人处理的事，例如一张等人决定的卡、一条被挡住的安排 |
| [UL-notification-recipient](terms/interaction-and-dispatch.md#ul-notification-recipient--通知收件人--notification-recipient) | 通知收件人 | Notification Recipient | 通知交给的一方 |
| [UL-notification-inbox](terms/interaction-and-dispatch.md#ul-notification-inbox--收件箱--notification-inbox) | 收件箱 | Notification Inbox | 一个通知收件人的全部通知 |
| [UL-notification-subscription](terms/interaction-and-dispatch.md#ul-notification-subscription--通知订阅--notification-subscription) | 通知订阅 | Notification Subscription | 一个通知收件人对一类通知事件、在一个范围里的选择：不收、弱或强 |
| [UL-notification-level](terms/interaction-and-dispatch.md#ul-notification-level--通知强度--notification-level) | 通知强度 | Notification Level | 通知订阅的取值，也是一条通知上定下的值 |
| [UL-delivery-destination](terms/interaction-and-dispatch.md#ul-delivery-destination--投递去处--delivery-destination) | 投递去处 | Delivery Destination | 一个通知收件人的一个接收点：一个投递渠道、这个渠道认得的地址、它最低收哪种强度、启用与否 |
| [UL-delivery-channel](terms/interaction-and-dispatch.md#ul-delivery-channel--投递渠道--delivery-channel) | 投递渠道 | Delivery Channel | 一种把通知推给收件人的办法，在通知这里登记过 |
| [UL-delivery-unit](terms/interaction-and-dispatch.md#ul-delivery-unit--投递单元--delivery-unit) | 投递单元 | Delivery Unit | 一次投递的单位：为一个投递去处定下的一组通知 |
| [UL-notification-delivered](terms/interaction-and-dispatch.md#ul-notification-delivered--通知送达--notification-delivered) | 通知送达 | Notification Delivered | 一条通知在收件人的收件箱里，收件人随时取得回 |
| [UL-replace-key](terms/interaction-and-dispatch.md#ul-replace-key--替换键--replace-key) | 替换键 | Replace Key | 发送通知事件时可带的一个键 |
| [UL-notification-beat](terms/interaction-and-dispatch.md#ul-notification-beat--通知节拍--notification-beat) | 通知节拍 | Notification Beat | 缺省注意力策略里的那一个批：按固定间隔到点，箱里有该提醒的才合成一份摘要 |
| [UL-attention-strategy](terms/interaction-and-dispatch.md#ul-attention-strategy--注意力策略--attention-strategy) | 注意力策略 | Attention Strategy | 一个收件人决定命中的通知什么时候、怎样提醒的设定：策略种类加参数；**只管提醒，不管收不收**；机械的 |
| [UL-attention-strategy-kind](terms/interaction-and-dispatch.md#ul-attention-strategy-kind--注意力策略种类--attention-strategy-kind) | 注意力策略种类 | Attention Strategy Kind | `notification.strategies` 上的一项：参数形状、校验与纯的「此刻提醒哪些、下一次何时再看」；Plugin 能带来 |
| [UL-notification-batch](terms/interaction-and-dispatch.md#ul-notification-batch--通知批--notification-batch) | 通知批 | Notification Batch | 官方策略里的一组通知：名字、时刻表、提醒上界；**不是投递单元** |
| [UL-reminder-bound](terms/interaction-and-dispatch.md#ul-reminder-bound--提醒上界--reminder-bound) | 提醒上界 | Reminder Bound | 待提醒的一条最晚何时必须提醒：入箱或换策略起再过这段时长；不小于叫醒上界的窗口 |
| [UL-wake-ceiling](terms/interaction-and-dispatch.md#ul-wake-ceiling--叫醒上界--wake-ceiling) | 叫醒上界 | Wake Ceiling | owner 给 agent 收件人定的一个窗口里至多提醒几次；agent 自配的策略越不过它 |
| [UL-quiet-hours](terms/interaction-and-dispatch.md#ul-quiet-hours--安静时段--quiet-hours) | 安静时段 | Quiet Hours | 策略里的一段时间：只有点名的与能突破的立刻提醒，其余到段末 |
| [UL-snooze](terms/interaction-and-dispatch.md#ul-snooze--稍后再提醒--snooze) | 稍后再提醒 | Snooze | 收件人让箱里的一条到某个时刻再提醒；仍在箱里，**不算了结** |
| [UL-command-name](terms/interaction-and-dispatch.md#ul-command-name--全名与短名--command-name) | 全名与短名 | Command Name | 全名「空间:名字」不相撞；短名按位置解析：开头命令先于 Skill，句中只认 Skill |
| [UL-slash-reference](terms/interaction-and-dispatch.md#ul-slash-reference--斜杠引用--slash-reference) | 斜杠引用 | Slash Reference | 一句话里绑到一份 Skill 的 `/名字`；人的话原样一块，正文另成一块带来路标记 |
| [UL-sender-view](terms/interaction-and-dispatch.md#ul-sender-view--发送方所见--sender-view) | 发送方所见 | Sender View | 提交时随输入带上的识别结果；受理侧再认，不等就整条不受理 |
| [UL-mention](terms/interaction-and-dispatch.md#ul-mention--点名--mention) | 点名 | Mention | 输入框里用 `@` 把一个对象指给 agent 的一处标记；**给指针不给全文，不放宽权限，不是附件** |
| [UL-mention-source](terms/interaction-and-dispatch.md#ul-mention-source--点名来源--mention-source) | 点名来源 | Mention Source | 登记一种点得到的对象的角色：按片段搜、受理时核、写成给模型的一小段 |
| [UL-shell-action](terms/interaction-and-dispatch.md#ul-shell-action--外壳动作--shell-action) | 外壳动作 | Shell Action | 客户端动作表里按名字登记的一件事；键、面板、按钮只引用名字；裸写「动作」不作术语 |
| [UL-key-binding](terms/interaction-and-dispatch.md#ul-key-binding--键位绑定--key-binding) | 键位绑定 | Key Binding | 「哪一层、哪个键、哪个外壳动作」；缺省随应用，改动跟账号 |
| [UL-live-call](terms/interaction-and-dispatch.md#ul-live-call--通话--live-call) | 通话 | Live Call | 人和一个会话的 agent 用声音实时说话的一段，由一次 `live` 类型的模型调用承载，由这个会话的通话前台发起；**不是另一个会话** |
| [UL-call-leg](terms/interaction-and-dispatch.md#ul-call-leg--接听--call-leg) | 接听 | Call Leg | 一台设备对一通通话的一次接入；只在运行期存在；它没了设备就收线，**通话的结局不由它定** |
| [UL-live-delegation](terms/interaction-and-dispatch.md#ul-live-delegation--通话委托--live-delegation) | 通话委托 | Live Delegation | 通话中 `live` 类型的模型把一件它凭手里的上下文答不了或办不了的事交出来的一次交出，带编号，由通话前台转给所接的会话；**不是派发的 `delegate` 模式** |
| [UL-live-front](terms/interaction-and-dispatch.md#ul-live-front--通话前台--live-front) | 通话前台 | Live Front | 一通通话里替人和一个会话传话的子会话：只听、说、转交，没有工具，一通一个，收场就归档；**办事的是所接的那个会话** |
| [UL-live-intake-source](terms/interaction-and-dispatch.md#ul-live-intake-source--通话输入来源--live-intake-source) | 通话输入来源 | Live Intake Source | 往一通开着的通话里添内容的一项登记，每条有给通话用的模型的文字与零到几份给会话的 agent 的原件，原件跟着下一件委托走；例：共享屏幕 |
| [UL-speech-span](terms/interaction-and-dispatch.md#ul-speech-span--说话段--speech-span) | 说话段 | Speech Span | 一通通话里设备听到一方在说的一段，起止取设备自己的钟；没有字 |
| [UL-page-handoff](terms/interaction-and-dispatch.md#ul-page-handoff--页面交接--page-handoff) | 页面交接 | Page Handoff | 把一个浏览器标签交给人操作再收回，是标签归属的两次翻转；**裸写「交接」不指它** |
| [UL-take-over](terms/interaction-and-dispatch.md#ul-take-over--接管--take-over) | 接管 | Take Over | 人按专门的按钮把一个浏览器标签或一个应用窗口拿到自己手里，在画面里操作；**在画面上点或滚不算** |
| [UL-breaker](terms/interaction-and-dispatch.md#ul-breaker--熔断--breaker) | 熔断 | Breaker | 人发现 agent 在一个标签、窗口或应用里失控时按下：那里当场上锁，agent 被打断并得到说明；**不取消这一轮** |
| [UL-window-handoff](terms/interaction-and-dispatch.md#ul-window-handoff--窗口交接--window-handoff) | 窗口交接 | Window Handoff | 把一个窗口、一个应用的全部窗口，或系统弹的框交给人操作再收回，是窗口归属的两次翻转；收回后先前看到的全部作废；**裸写「交接」不指它** |
| [UL-form-card](terms/interaction-and-dispatch.md#ul-form-card--表单卡--form-card) | 表单卡 | Form Card | 决策卡片的一种：工具一次列出几个字段让人填，字段可以加密；答复逐字段是值、秘密引用或没填 |
| [UL-notice-place](terms/interaction-and-dispatch.md#ul-notice-place--通知归处--notice-place) | 通知归处 | Notice Place | 来源写明一条通知或一件持续事项归在哪一处，面板照它聚成块；**不影响送给谁、多急** |
| [UL-im-exchange](terms/interaction-and-dispatch.md#ul-im-exchange--im-往来--im-exchange) | IM 往来 | IM Exchange | 助理在公司 IM 上与同事谈的一件事，至多由一段对话来答；**不是会话** |
| [UL-im-reply-brief](terms/interaction-and-dispatch.md#ul-im-reply-brief--代答说明--reply-brief) | 代答说明 | Reply Brief | 人写给助理的、对一个群或一个人怎样答；**不是权限** |
| [UL-im-account](terms/interaction-and-dispatch.md#ul-im-account--im-账号--im-account) | IM 账号 | IM Account | 租户持有的、助理在一家 IM 平台上的应用身份与密钥；**不是本人的平台账号** |
| [UL-im-provider](terms/interaction-and-dispatch.md#ul-im-provider--im-收发--im-provider) | IM 收发 | IM Provider | 一家 IM 平台的收与发，附能力表；**不是通知的投递渠道** |
| [UL-secret-field](terms/interaction-and-dispatch.md#ul-secret-field--加密字段--secret-field) | 加密字段 | Secret Field | 表单卡字段上的标记：值进秘密保管，答复里只留引用；**人只能加，不能去掉出卡方标的** |
| [UL-secret-reference](terms/interaction-and-dispatch.md#ul-secret-reference--秘密引用--secret-reference) | 秘密引用 | Secret Reference | 代替秘密值出现在答复与工具参数里的不透明记号；持有者读不出值 |
| [UL-secret-destination](terms/interaction-and-dispatch.md#ul-secret-destination--秘密去处--secret-destination) | 秘密去处 | Secret Destination | 一个秘密值可以被用在哪，登记时定下并写在卡上；**只收紧，不替代放行判断** |
| [UL-result-view](terms/interaction-and-dispatch.md#ul-result-view--结果界面--result-view) | 结果界面 | Result View | 跟在一次工具调用下面、用现成样子显示它那份结果的界面，**不抄值、不进模型**；弃用 ~~结果卡片~~ |

## [记录与上下文](terms/record-and-context.md)

**留下了什么，以及怎么把它组装给读的人或模型。**

| ID | 中文 | English | 一句话 |
|---|---|---|---|
| [UL-occurrence](terms/record-and-context.md#ul-occurrence--发生的事--occurrence) | 发生的事 | Occurrence | 留下记录之前的那个东西，**判断打在它身上** |
| [UL-record-entry](terms/record-and-context.md#ul-record-entry--记录条目--record-entry) | 记录条目 | Record Entry | 一条不可变条目，**产出多条只有两个原因** |
| [UL-entry-standing](terms/record-and-context.md#ul-entry-standing--条目效力--entry-standing) | 条目效力 | Entry Standing | 丢了会怎样——**依据 / 留痕 / 瞬态** |
| [UL-session-log](terms/record-and-context.md#ul-session-log--会话日志--session-log) | 会话日志 | Session Log | **只增不改的流水账**，消息是某一类事实记录里的字段 |
| [UL-work-thread-log](terms/record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log) | 工作线日志 | Work Thread Log | 记一条工作线该怎样：输入的去处、设置与授权、归档、走到第几个会话；**与会话日志同域不同本** |
| [UL-session-log-projection](terms/record-and-context.md#ul-session-log-projection--会话日志投影--session-log-projection) | 会话日志投影 | Session Log Projection | 从日志派生的视图，**不是第二份权威**；重算必得同一答案 |
| [UL-message](terms/record-and-context.md#ul-message--消息--message) | 消息 | Message | 事实记录里的消息字段，**七种，按谁在说话分**；除 `SystemMessage` 外都落日志 |
| [UL-interruption-reminder](terms/record-and-context.md#ul-interruption-reminder--中断提醒--interruption-reminder) | 中断提醒 | Interruption Reminder | 回复流断在半路后**不分情形都补**的那条提醒；本身不取得待处理资格，不重开工作 |
| [UL-truncation-reminder](terms/record-and-context.md#ul-truncation-reminder--截断提醒--truncation-reminder) | 截断提醒 | Truncation Reminder | 回复成为截断的回复后 Agent 在下一次模型调用之前写进历史的系统提醒：停在上限处、哪些调用没执行、长内容分几次写进文件；**不是中断提醒** |
| [UL-placeholder-message](terms/record-and-context.md#ul-placeholder-message--占位消息--placeholder-message) | 占位消息 | Placeholder Message | 交不出真实结果时放在调用位置上的 `ToolMessage`，**必须写明原因**；不是失败 |
| [UL-placeholder-reason](terms/record-and-context.md#ul-placeholder-reason--占位原因--placeholder-reason) | 占位原因 | Placeholder Reason | 占位上写的「为什么此刻没有结果」；**是原因不是收场** |
| [UL-source-tag](terms/record-and-context.md#ul-source-tag--来源标记--source-tag) | 来源标记 | Source Tag | 入站到达与提醒上的「谁捎来的」，**是属性不是另一类**；**不是资产来源、不是来路标记** |
| [UL-origin-tag](terms/record-and-context.md#ul-origin-tag--来路标记--origin-tag) | 来路标记 | Origin Tag | 一块文字上「这段字不是人打的，它来自哪一份」：引用装进来的 Skill 正文；**是块上的属性，不是来源标记** |
| [UL-content-block](terms/record-and-context.md#ul-content-block--内容块--content-block) | 内容块 | Content Block | 一条消息装的是若干个块，**不是一段文本**；分八类 |
| [UL-reasoning-state](terms/record-and-context.md#ul-reasoning-state--推理续接状态--reasoning-state) | 推理续接状态 | Reasoning State | 上游续接推理要的残余（签名、加密段、项的身份与格式），单独成块、存成 JSON 值，只在模型回复里；可读文字只在配对的思考块里，回放时两者组装成原生项；**不是思考块**，不给人看 |
| [UL-reasoning-replay](terms/record-and-context.md#ul-reasoning-replay--推理回放--reasoning-replay) | 推理回放 | Reasoning Replay | 每次发出只把能消费的推理续接状态交给这一家，其余略去并留诊断；历史不改；**不是 Agent 接续时的回放** |
| [UL-reasoning-replay-scope](terms/record-and-context.md#ul-reasoning-replay-scope--推理回放范围--reasoning-replay-scope) | 推理回放范围 | Reasoning Replay Scope | 回复上标明其推理续接状态能交给哪些模型的不透明值；默认是同一接收方的同一模型 |
| [UL-derived-rendering](terms/record-and-context.md#ul-derived-rendering--派生表示--derived-rendering) | 派生表示 | Derived Rendering | 转换件做出、挂在原块上的一组别的模态的块；原块不动，进日志前写好不变；转出来了也可以没有它 |
| [UL-transcript](terms/record-and-context.md#ul-transcript--transcript--transcript) | transcript | Transcript | 转换件为一个块做出的纯文本兜底，转出来了就有；有它的块不再把模型挡在合法目标外 |
| [UL-modality](terms/record-and-context.md#ul-modality--模态--modality) | 模态 | Modality | 一类内容的形态，**恰四种**：文本 · 图 · 语音 · 视频；档案上与块上两处必须对得上；**块的模态看媒体类型**，视频装在文件块里；**档案的收得下里没有视频**，视频块要模型收图 |
| [UL-video-read](terms/record-and-context.md#ul-video-read--视频读取--video-read) | 视频读取 | Video Read | 模型用 Files 打开一份视频，要元数据或某一段的帧与声音；**是一次普通的工具调用**，所有模型同一种，读出的帧与声音存成媒体切片记进历史；**视频字节不进模型请求** |
| [UL-media-type](terms/record-and-context.md#ul-media-type--媒体类型--media-type) | 媒体类型 | Media Type | 块里内容的具体格式，**块的模态看它**；四种之外的文件只给档案写明读得了它的模型原件 |
| [UL-modality-projection](terms/record-and-context.md#ul-modality-projection--模态投影--modality-projection) | 模态投影 | Modality Projection | 会话历史里给模型看的块中出现过哪几种**没有 transcript** 的模态与文件媒体类型；从日志派生、只增不减；合法目标的输入 |
| [UL-media-object](terms/record-and-context.md#ul-media-object--媒体对象--media-object) | 媒体对象 | Media Object | 一份不可变的非文字内容，属于一个租户；日志里只放引用，凭引用取到的始终是当初那一份 |
| [UL-media-staging](terms/record-and-context.md#ul-media-staging--媒体暂存--media-staging) | 媒体暂存 | Media Staging | 媒体对象上传完成、还没人引用的状态；到期清掉 |
| [UL-media-hold](terms/record-and-context.md#ul-media-hold--媒体持有--media-hold) | 媒体持有 | Media Hold | 引用方对媒体对象的声明：我的事实引用了它；被持有的不到期，**不是资产持有** |
| [UL-media-slice](terms/record-and-context.md#ul-media-slice--媒体切片--media-slice) | 媒体切片 | Media Slice | 从另一个媒体对象按一段时间切出来的媒体对象，记着切自哪一个、哪一段；**能照原样再切一次**；视频读取读出的帧与声音 |
| [UL-media-note](terms/record-and-context.md#ul-media-note--媒体说明--media-note) | 媒体说明 | Media Note | 请求里代替一块工具交回的媒体的一行文字：是什么、这个模型为什么没拿到它；切片另写切自哪里、可以再读；听过的声音另写可以点名再听；**每次组装现算，不进日志** |
| [UL-representation-snapshot](terms/record-and-context.md#ul-representation-snapshot--表示快照--representation-snapshot) | 表示快照 | Representation Snapshot | 块进日志时写在块上的、这份媒体当时的表示；之后不变，请求只读它 |
| [UL-request-version](terms/record-and-context.md#ul-request-version--请求版本--request-version) | 请求版本 | Request Version | 同一模态下按模型限额从原件做的适配版，如缩小的图；仍算原件，可重做 |
| [UL-block-annotation](terms/record-and-context.md#ul-block-annotation--块标注--block-annotation) | 块标注 | Block Annotation | 给人看吗、给模型看吗——**标在块上不在消息上** |
| [UL-incremental-arrival](terms/record-and-context.md#ul-incremental-arrival--增量到达--incremental-arrival) | 增量到达 | Incremental Arrival | 分次到达，**能长的只有四样**；半条不是消息 |
| [UL-in-flight-arrival](terms/record-and-context.md#ul-in-flight-arrival--在途状态--in-flight-arrival) | 在途状态 | In-Flight Arrival | 收尾之前拼到一半的那份，**运行时持有，不进日志、不是消息** |
| [UL-arrival-grammar](terms/record-and-context.md#ul-arrival-grammar--到达语法--arrival-grammar) | 到达语法 | Arrival Grammar | 开块（说明怎么填）→ 填 → 封口 → 记一次账 → 收尾；**模型回复与执行帧同一套** |
| [UL-arrival-assembly](terms/record-and-context.md#ul-arrival-assembly--到达装配--arrival-assembly) | 到达装配 | Arrival Assembly | 把增量照到达语法拼成完整块与消息的那件事；**不是 Agent 装配、不是上下文组装**；旧说法 ~~流装配器~~ |
| [UL-increment-throttling](terms/record-and-context.md#ul-increment-throttling--增量节流--increment-throttling) | 增量节流 | Increment Throttling | 可以合并相邻增量，**不许默默丢**，砍了要说 |
| [UL-todo-item](terms/record-and-context.md#ul-todo-item--待办条目--todo-item) | 待办条目 | Todo Item | agent 记给自己看的一条待办，归一条工作线 |
| [UL-body-chunk](terms/record-and-context.md#ul-body-chunk--正文分片--body-chunk) | 正文分片 | Body Chunk | 大内容为让每条存储命令与内容大小无关而切成的一片；分次提交，全部分片都在的那次提交才引用；**不是内容块**；弃用 ~~正文块~~ |
| [UL-context-assembly](terms/record-and-context.md#ul-context-assembly--上下文组装--context-assembly) | 上下文组装 | Context Assembly | 从日志拼出给某一方看的那份，**只读不写** |
| [UL-user-facing-context](terms/record-and-context.md#ul-user-facing-context--给用户看的上下文--user-facing-context) | 给用户看的上下文 | User-Facing Context | 两个动作，**方向相反、锚点不同** |
| [UL-model-facing-context](terms/record-and-context.md#ul-model-facing-context--给模型看的上下文--model-facing-context) | 给模型看的上下文 | Model-Facing Context | 两块分别组装，**只有第二块压得动** |
| [UL-system-prompt](terms/record-and-context.md#ul-system-prompt--系统提示词--system-prompt) | 系统提示词 | System Prompt | 按当前合法输入逐请求生成，**压缩碰不到它**；不落日志，本版只含文本 |
| [UL-prefix-consistency](terms/record-and-context.md#ul-prefix-consistency--前缀一致--prefix-consistency) | 前缀一致 | Prefix Consistency | 开头那段与上一次逐字相同，**尽可能最大化** |
| [UL-context-compaction](terms/record-and-context.md#ul-context-compaction--上下文压缩--context-compaction) | 上下文压缩 | Context Compaction | **三个目标两两相冲**；定范围、写摘要、点保留名单 |
| [UL-compaction-record](terms/record-and-context.md#ul-compaction-record--压缩记录--compaction-record) | 压缩记录 | Compaction Record | `CompactionMessage`；模型看到保留名单 ‖ 它 ‖ 范围之后 |
| [UL-handoff-baton](terms/record-and-context.md#ul-handoff-baton--接续交接棒--handoff-baton) | 接续交接棒 | Handoff Baton | 压缩越界建议接续交接时交出的经预算核验的交接材料，是新会话的开篇，从新会话成立起就在；不混入缺省全文搜索 |
| [UL-compacted-range](terms/record-and-context.md#ul-compacted-range--压缩覆盖范围--compacted-range) | 压缩覆盖范围 | Compacted Range | 一条压缩记录摘要的那段历史，从日志起点到压缩点之前 |
| [UL-retained-set](terms/record-and-context.md#ul-retained-set--保留名单--retained-set) | 保留名单 | Retained Set | 覆盖范围内仍原样给模型的消息引用；弃用 ~~排除名单~~ |
| [UL-request-context](terms/record-and-context.md#ul-request-context--请求-context--request-context) | 请求 context | Request Context | 一次模型请求输入的**派生计算与装入保证**；不拥有事实、不发请求、不写历史；不是 runtime context |
| [UL-request-candidate](terms/record-and-context.md#ul-request-candidate--请求候选--request-candidate) | 请求候选 | Request Candidate | 对一组组装输入算出的可交给模型的输入，带覆盖证据；**装得下才成候选** |
| [UL-coverage-evidence](terms/record-and-context.md#ul-coverage-evidence--覆盖证据--coverage-evidence) | 覆盖证据 | Coverage Evidence | 随候选逐项记录这次用了哪些输入与修订、锚点、前缀为何变；不是压缩覆盖范围 |
| [UL-fit-verdict](terms/record-and-context.md#ul-fit-verdict--装入裁定--fit-verdict) | 装入裁定 | Fit Verdict | 装得下 · 固定部分超限 · 需要压缩 · 限额未知，四选一；**限额未知不是失败** |
| [UL-representation-choice](terms/record-and-context.md#ul-representation-choice--表示决定--representation-choice) | 表示决定 | Representation Choice | 每个内容块依次取原件、派生表示、transcript 的选择；表示读自块上的表示快照；都取不到就点名这一块 |
| [UL-prompt-contribution](terms/record-and-context.md#ul-prompt-contribution--提示词贡献--prompt-contribution) | 提示词贡献 | Prompt Contribution | 登记进系统提示词组装的一条材料，**只有有序段与变量两类**；弃用 ~~动态事实段~~ |
| [UL-context-snapshot-reminder](terms/record-and-context.md#ul-context-snapshot-reminder--上下文快照提醒--context-snapshot-reminder) | 上下文快照提醒 | Context Snapshot Reminder | 持有者写进会话日志的全部可读块完整值，写入之后位置不变 |
| [UL-compaction-plan](terms/record-and-context.md#ul-compaction-plan--压缩计划--compaction-plan) | 压缩计划 | Compaction Plan | 提供者内部的有界计划，不是 Agent 消费协议 |
| [UL-compaction-plan-progress](terms/record-and-context.md#ul-compaction-plan-progress--压缩计划进度--compaction-plan-progress) | 压缩计划进度 | Compaction Plan Progress | 提供者保管和恢复的内部计划位置 |
| [UL-compaction-step-request](terms/record-and-context.md#ul-compaction-step-request--压缩步请求--compaction-step-request) | 压缩步请求 | Compaction Step Request | 提供者内部步骤的请求，不交 Agent 驱动 |
| [UL-pruning-step](terms/record-and-context.md#ul-pruning-step--修剪步--pruning-step) | 修剪步 | Pruning Step | 提供者内部缩短摘要材料，不改原历史 |
| [UL-summary-step](terms/record-and-context.md#ul-summary-step--摘要步--summary-step) | 摘要步 | Summary Step | 提供者内部模型调用，调用与恢复归提供者 |
| [UL-business-calendar](terms/record-and-context.md#ul-business-calendar--业务日历--business-calendar) | 业务日历 | Business Calendar | 具有明确适用范围、可被指认与选用的一份日期分类知识，逐日回答工作日、假日等问题，由可追溯的业务日历版本承载。 |
| [UL-business-calendar-version](terms/record-and-context.md#ul-business-calendar-version--业务日历版本--business-calendar-version) | 业务日历版本 | Business Calendar Version | 某份业务日历经过校验发布的一份不可变数据，带可区分的版本、覆盖范围、信息截至时点与权威出处；修订通过新版本表达。 |
| [UL-engineering-telemetry](terms/record-and-context.md#ul-engineering-telemetry--工程遥测--engineering-telemetry) | 工程遥测 | Engineering Telemetry | 为工程诊断留下的工程日志、链路与指标的总称；**不是面向用户的观察**，不替代账目、授权依据或恢复事实 |
| [UL-telemetry-record](terms/record-and-context.md#ul-telemetry-record--遥测记录--telemetry-record) | 遥测记录 | Telemetry Record | 交给工程遥测端口的一条事件、一个指标测量值或一个遥测段的开始或结束；**准入不是送达**，单条没有系统身份 |
| [UL-telemetry-segment](terms/record-and-context.md#ul-telemetry-segment--遥测段--telemetry-segment) | 遥测段 | Telemetry Segment | 工程遥测里一段有起止的工作记录，可被因果链接引用；**结局不是业务终态**；形态未定 |
| [UL-session-diagnostics-projection](terms/record-and-context.md#ul-session-diagnostics-projection--会话诊断投影--session-diagnostics-projection) | 会话诊断投影 | Session Diagnostics Projection | 一个会话的只读组合视图：以会话日志为骨架，读各拥有者的只读记录，读不到写缺口；**不是会话日志投影**，不是工程遥测 |
| [UL-session-observation](terms/record-and-context.md#ul-session-observation--会话观察--session-observation) | 会话观察 | Session Observation | 一条工作线的进行中视图，以公开观察送出：当前一轮、历史修订、模型调用阶段、模型输出的快照与增量；**历史是权威**，它不另存 |
| [UL-drb-record](terms/record-and-context.md#ul-drb-record--drb-经手记录--drb-record) | DRB 经手记录 | DRB Record | 一份 DRB 只追加的一条记录：谁、何时、做了什么；操作只指向调用，结局以调用为准；**不是会话日志** |

| [UL-model-adaptation-binding](terms/capabilities-and-composition.md#ul-model-adaptation-binding--模型适配绑定--model-adaptation-binding) | 模型适配绑定 | Model Adaptation Binding | 调用所持有的精确适配版本与配置属性，更新不改变旧绑定 |
| [UL-model-prefix-cache-policy](terms/capabilities-and-composition.md#ul-model-prefix-cache-policy--模型前缀缓存策略--model-prefix-cache-policy) | 模型前缀缓存策略 | Model Prefix Cache Policy | 绑定内的缓存配置属性，不代表真实缓存命中 |
| [UL-base-file](terms/record-and-context.md#ul-base-file--底本--base-file) | 底本 | Base File | 交付的文件从哪一份改来，精确到那一版的字节；**不是媒体的原件** |
| [UL-live-call-opening-view](terms/record-and-context.md#ul-live-call-opening-view--通话开场视图--live-call-opening-view) | 通话开场视图 | Live Call Opening View | 接通一通通话时为 `live` 类型的模型准备的那一份上下文：定义的指令加模型可读的历史，只含文字、不超型号上限，装不下时是一段系统算出的短交接加最近的原话，接通时固定；**不是那个模型自己的上下文** |

返回[统一语言入口](README.md)

## 现行词义

本节保存不归单一 topic 的具名词义裁决。词条定义仍在各卷，索引行只供定位。

### UL-D-04 常驻持有者

PanQiWei 的 D-04 裁决（2026-10-24，由获授权的 reduce 会话记录，[裁决输入](https://github.com/nemori-ai/omne-harness-lite/issues/675#issuecomment-6392857690)）采用跨持有者的 Tool 常驻规则。常驻持有者是已有对象在保存常驻工具首次 shape、提供采用点输入及承担引用保留义务时扮演的角色。会话是其中一种。这个角色不引入新的身份、实例或生命周期。首次 shape 的持久事实及状态转换仍由具体持有者拥有，Tool 只拥有常驻规则、同形判据与纯判定。词条见[常驻持有者](terms/reach-and-availability.md#ul-residency-holder--常驻持有者--residency-holder)。
