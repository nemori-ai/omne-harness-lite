import type { SessionAccessOperation } from '@omne-harness/session-contract'
import { cell, row, type DeclarationKind, type PolicyRow } from './cells.ts'

const { member, tenantRead, matrix, deny } = cell

const OUTSIDE_MATRIX = '矩阵外（AU-12 第 2 步）'
const NO_SOURCE = '无放行出处'
const NO_SYSTEM_READ = 'DA4 §5.6 普通读取没有系统分支'
const SYSTEM_ONLY = 'DA4 §4.7 第 1 步只接受系统主体'
// What a login declares about its own session; an authorization expression is not among them.
const LOGIN_DECLARATIONS = [
  'permission-assignment',
  'permission-mode',
  'collaboration-mode',
  'environment-mode',
  'workspace',
  'model',
  'loop',
  'title',
  'pinned',
  'declaration',
  'context-registration',
  'context-step-commit',
  'recovery-input',
] as const satisfies readonly Exclude<DeclarationKind, 'authorization-expression'>[]

const SYSTEM_PARTS =
  'packages/identity/SPEC.md「系统动作授权」：别的领域的系统部件在一个租户的分区里办自己已经成立的事，ID-56'
const NOT_IN_MATRIX_A2 = '矩阵没有这一行，见候选第 7 节 A-2'

export const SESSION_POLICY = Object.freeze({
  addTodo: row(
    deny(NO_SOURCE),
    member('Session Todo work access, session-contract SPEC'),
    deny(OUTSIDE_MATRIX),
  ),
  removeTodo: row(
    deny(NO_SOURCE),
    member('Session Todo work access, session-contract SPEC'),
    deny(OUTSIDE_MATRIX),
  ),
  markTodoComplete: row(
    deny(NO_SOURCE),
    member('Session Todo work access, session-contract SPEC'),
    deny(OUTSIDE_MATRIX),
  ),
  listTodos: row(
    deny(NO_SOURCE),
    member('Session Todo work access, session-contract SPEC'),
    deny(OUTSIDE_MATRIX),
  ),
  accept: row(
    member(
      'SW:221、223 J-SW02，SW:241、243 J-SW04，PC:450 `send-input`，SS:551。`business` 分支拒绝：SW:223 把它写成系统业务输入，没有用户发起的出处',
      { kind: 'routed', kinds: ['ordinary', 'card-decision'] },
    ),
    member(
      'SS:551 业务输入分支，DA4 §4.1、§4.7。`ordinary` 与 `card-decision` 分支拒绝：SS:551 对它们只列 intake',
      { kind: 'routed', kinds: ['business'] },
    ),
    matrix('session-input', `${SYSTEM_PARTS}。只有 \`ordinary\` 分支`, {
      kind: 'routed',
      kinds: ['ordinary'],
    }),
  ),
  startRun: row(
    deny(`${NO_SOURCE}。登录门由 Session 核对首条输入保存的 origin，不经主体（SS:554，R2-D198）`),
    member('SS:554，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  claim: row(deny(NO_SOURCE), member('SS:555，DA4 §4.1'), deny(OUTSIDE_MATRIX)),
  reload: row(
    member(
      'packages/session/SPEC.md「重装由人显式要求」：登录的人对自己有继续资格的会话能重装；会话协议的 `reload-session` 与会话带来的 `/reload`（产品正文「会话与工作」的显式 reload，卡 #1630 授权改这一格）',
    ),
    member('SS:556，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  recordMessage: row(
    deny(NO_SOURCE),
    member('SS:557，SAC「已接入的执行边界」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  preserveResult: row(
    deny(NO_SOURCE),
    member('SS:558，SAC「已接入的执行边界」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  completeConsumption: row(
    deny(NO_SOURCE),
    member('SS:559，SAC「已接入的执行边界」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  completeExternalConsumption: row(
    deny(NO_SOURCE),
    member('SS:560，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  bindExternalCall: row(deny(NO_SOURCE), member('SS:561，DA4 §4.1'), deny(OUTSIDE_MATRIX)),
  commitDerived: row(
    deny(NO_SOURCE),
    member('SS:562，SAC「已接入的执行边界」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  release: row(deny(NO_SOURCE), member('SS:563，DA4 §4.1'), deny(OUTSIDE_MATRIX)),
  control: row(
    member('SW:265 J-SW06，SW:273、277 J-SW07 归档与撤销归档，SS:564'),
    member('SS:564，SCC maintainer「控制重放」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  finishRun: row(deny(NO_SOURCE), member('SS:565，DA4 §4.1'), deny(OUTSIDE_MATRIX)),
  create: row(
    member(
      'SW:211 J-SW01，PC:448、485 `create-session`，SS:607，DA4 §4.1「首次 create 使用本次登录请求的 identity-login 工作关系」',
    ),
    deny('DA4 §4.1：create 之前没有 Session 记录，`forSession` 答 denied，不签发 W'),
    matrix('session-create', SYSTEM_PARTS),
  ),
  completeInitialization: row(
    deny(`用户不是初始化项的负责方，${NO_SOURCE}`),
    deny(`${NO_SOURCE}。负责方以什么主体提交未写明，见候选待定项 P-3 与输入需求 Q-2`),
    deny(OUTSIDE_MATRIX),
  ),
  change: row(
    member(
      'SS:609「本会话租户」，SS:89，SW:129、253 三个模式，SW:61 模型，packages/session/SPEC.md「模型与环的选择」的选环，同一份规格讲会话目录的那一段里人给会话起的名字与置顶。逐权限配值还需具名登录写资格，见会话逐权限配值的直接登录政策。授权表达不在内：它只由人在卡上的答复产生',
      { kind: 'declaration', kinds: LOGIN_DECLARATIONS },
    ),
    member(
      'packages/session/SPEC.md「权限配值与待办」：会话授权上下文的追加要专属的写资格。只有这个会话的这一轮能写，并且只凭卡上那一个答复（准入的适配在答复之后写，访问检查回读卡）。工作区的更换见 apps/harness-server/SPEC.md「SwitchWorkspace 的绑定」：这个会话的这一轮用切换工具提交，目标先由工作区核验，不取得会话租户本来没有的资格。逐权限配值只在一种情形：人在放行卡上选了「本会话禁止」，凭那一个答复写一道禁止，见应用规格「权限的接线」。选环见 apps/harness-server/SPEC.md「Loops 的绑定」：这个会话的这一轮用 Loops 提交，名字先由租户的各层核过，只影响之后的运行。会话自己的设置只在一种情形：发行清单写明的那一项、那一个值，凭人刚放行的那件工具的那次调用，见应用规格「权限的接线」，人放没放行由会话在同一次提交里核。别的声明照 SW:129：Agent 不能直接写模式',
      {
        kind: 'declaration',
        kinds: [
          'authorization-expression',
          'permission-assignment',
          'workspace',
          'loop',
          'declaration',
        ],
      },
    ),
    deny(OUTSIDE_MATRIX),
  ),
  recordCommand: row(
    member(
      '会话规格「受理流水线」：操作请求由 Session 留下命令名、参数与结果摘要；只有成员本人经交付面发的输入走到这一步（命令规格「解析：受理的解析一步」）',
    ),
    deny(NO_SOURCE),
    deny(OUTSIDE_MATRIX),
  ),
  requestCompaction: row(
    member(
      'packages/session/SPEC.md「压缩采用与有效历史」的压缩要求：登录的人对自己有继续资格的会话提出；会话协议的 `compact-session` 与会话带来的 `/compact`',
    ),
    member(
      'packages/session/SPEC.md「压缩采用与有效历史」的压缩要求：agent 在一轮里调同一条命令时身份是它代表的会话',
    ),
    deny(OUTSIDE_MATRIX),
  ),
  startCompaction: row(
    deny(NO_SOURCE),
    member(
      'packages/session/SPEC.md「压缩采用与有效历史」：没有在跑的一轮而要求还在时，以系统主体开一个只做压缩的 Run。协调者提交，会话在同一次提交里派生那条系统来源的输入',
    ),
    deny(OUTSIDE_MATRIX),
  ),
  endCompaction: row(
    deny(NO_SOURCE),
    member(
      '与 `completeConsumption` 相同：SS:559，SAC「已接入的执行边界」，DA4 §4.1。没采用的压缩结束时与 Agent 的记录同一次提交',
    ),
    deny(OUTSIDE_MATRIX),
  ),
  noteHandoffLimit: row(
    deny(NO_SOURCE),
    member(
      'packages/session/docs/specs/work-thread.md「交接几次」：到了上限的会话在原处压缩之后，以推进这一轮的系统主体写一条给人看的说明',
    ),
    deny(OUTSIDE_MATRIX),
  ),
  setResident: row(
    member(
      'R2-D204（P-1，qiwei.pan 裁定）：租户是（组织，账号），只有该账号的登录能取得代该租户行事的主体，「只有本人」由主体的签发保证，不需要具名资格。SW:187、SS:610 至 611',
    ),
    deny(NO_SOURCE),
    deny(OUTSIDE_MATRIX),
  ),
  configureAutoArchive: row(
    member(
      'R2-D204（P-1，qiwei.pan 裁定）：租户是（组织，账号），只有该账号的登录能取得代该租户行事的主体，「只有本人」由主体的签发保证，不需要具名资格。SW:187、SS:610 至 611',
    ),
    deny(NO_SOURCE),
    deny(OUTSIDE_MATRIX),
  ),
  considerAutoArchive: row(
    deny(NO_SOURCE),
    member('SS:612，SCC maintainer「自动归档」，DA4 §4.1。成员失效后为拒绝，见候选限制 K-3'),
    deny(NOT_IN_MATRIX_A2),
  ),
  recordIdle: row(
    deny(NO_SOURCE),
    member('SS:606，SCC maintainer「空闲取证」，DA4 §4.1'),
    deny(NOT_IN_MATRIX_A2),
  ),
  interrupt: row(
    member('SW:263 J-SW06 插队，SS:613'),
    deny(NO_SOURCE),
    matrix(
      'session-interrupt',
      '产品正文「交给人操作」：人接管、锁住或关掉 agent 正在用的一页时，浏览器立刻告诉开这一页的会话；「叫停」：人从菜单栏熔断桌面操作时，桌面立刻告诉拿着窗口的会话',
    ),
  ),
  cancelRun: row(
    member('SW:265 J-SW06，PC:453 `cancel-run`，SS:588'),
    member('SS:588，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  retryRun: row(
    member('与 `cancelRun` 相同：SW:265 J-SW06，`session/v3` 的 `retry-run`，SS:588'),
    member('与 `cancelRun` 相同：SS:588，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  stopCall: row(
    member('SW:265 J-SW06，PC:454 `stop-call`，SS:588'),
    member('SS:588，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  freeze: row(
    deny(NO_SOURCE),
    member('SS:614，SCC coordinator「Tool 冻结判定」，DA4 §4.1'),
    deny(OUTSIDE_MATRIX),
  ),
  receive: row(
    deny(NO_SOURCE),
    member('SS:633，DA4 §4.1'),
    matrix(
      'scope-release-receive',
      'AU:267，DA4 §4.5、§4.7 第 2 步，SS:1872。参数为该事实的 `effectiveArgumentsOf`。其他事实种类拒绝',
      { kind: 'fact', kinds: ['scope-release'] },
    ),
  ),
  readWork: row(
    member(
      '`session/v3` 的 `read-permission-mode` 与 `change-permission-mode`：本人读本会话的当前模式与权限修订，packages/session/SPEC.md「协议、接入与界面」',
    ),
    member('SS:552，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  readCurrentScope: row(deny(NO_SOURCE), member('SS:95，当前作用域窄读'), deny(NO_SYSTEM_READ)),
  readWaiting: row(
    member('`session/v3` 的 `read-waiting`，packages/session/SPEC.md「等人」'),
    deny(NO_SOURCE),
    deny(NO_SYSTEM_READ),
  ),
  readPending: row(
    member('`session/v3` 的 `read-pending`，packages/session/SPEC.md「读取与投影」'),
    deny(NO_SOURCE),
    deny(NO_SYSTEM_READ),
  ),
  readWaitingCalls: row(
    member('`session/v3` 的 `read-waiting-calls`，packages/session/SPEC.md「读取与投影」'),
    deny(NO_SOURCE),
    deny(NO_SYSTEM_READ),
  ),
  readInputFate: row(
    member('`session/v3` 的 `read-input-fate`，packages/session/SPEC.md「读取与投影」，SE-33'),
    deny(NO_SOURCE),
    matrix('input-fate', SYSTEM_PARTS),
  ),
  readBackgroundCalls: row(
    member('`session/v3` 的 `list-background-calls`，packages/session/SPEC.md「协议、接入与界面」'),
    member('BkgToolCalls 的绑定读本会话的后台调用，#1329 C23'),
    deny(NO_SYSTEM_READ),
  ),
  resolveBackgroundCall: row(
    member('短号解成调用引用，packages/session/SPEC.md「协议、接入与界面」'),
    member('BkgToolCalls 的绑定按短号认一项，#1329 C23'),
    deny(NO_SYSTEM_READ),
  ),
  withdrawInput: row(
    member(
      'packages/session/SPEC.md「受理与输入」撤回一条输入；协议 `withdraw-input` 的身份是登录',
    ),
    deny(NO_SOURCE),
    deny(NO_SOURCE),
  ),
  takeBackInput: row(
    member(
      'packages/session/SPEC.md「受理与输入」收回还没被读到的话；协议 `take-back-input` 的身份是登录',
    ),
    deny(NO_SOURCE),
    deny(NO_SOURCE),
  ),
  readInput: row(
    deny(NO_SOURCE),
    member('SS:553，AD:446 AD-14 读输入，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  queryOperation: row(
    member('PC「结果」表 `query-create-session`、`query-send-input`，SS:566'),
    member('SS:566，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  readModelSelection: row(
    member('SS:588，SW:57 至 61 选择和切换模型'),
    member('SS:588，LP「readModelSelection 的调用方类是 maintainer」，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  queryControlOperation: row(
    member('SS:588 原控制回执的认回，SW:265'),
    member('SS:588，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  loadRecovery: row(deny(NO_SOURCE), member('SS:567，DA4 §4.1'), deny(NO_SYSTEM_READ)),
  inspectIdle: row(
    deny(NO_SOURCE),
    member('SS:605，SCC maintainer「空闲取证」，DA4 §4.1'),
    deny(`${NO_SYSTEM_READ}，见 A-2`),
  ),
  'history.begin': row(
    member('SW:297、299 J-SW09，PC:631 观察的日志读取，PC「结果」表 `read-history`，SS:651'),
    tenantRead(
      'SS:651，SCC reader「Request Context 的历史源对接插件」，DA4 §4.1；工具 `Sessions` 读同租户别的会话，发行应用规格「授权」，#1427 C9',
    ),
    deny(NO_SYSTEM_READ),
  ),
  'history.next': row(
    member('SW:299 每页核对当前资格，PC「结果」表 `read-history`，SS:652'),
    tenantRead('SS:652，SCC reader，DA4 §4.1；工具 `Sessions` 续读同租户别的会话，#1427 C9'),
    deny(NO_SYSTEM_READ),
  ),
  'history.since': row(
    member('SW:297、299，SS:653'),
    member('SS:653，SCC reader，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  'history.readEntry': row(
    member('SS「读取与投影」按原条目的查询检查当前资格，PC「结果」表 `read-history-entry`'),
    member('SS「读取与投影」按原条目的查询检查当前资格，SCC reader，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  'history.readModelView': row(
    deny(`模型视图不是用户的阅读面，${NO_SOURCE}`),
    member('SS:654，SCC reader「含 epoch 视图读取 readModelView」，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  'history.readCompactionInput': row(
    deny(`冻结的压缩输入不是用户的阅读面，${NO_SOURCE}`),
    member(
      'Agent 规格「上下文压缩服务」：任务只带冻结输入的引用，提供者按引用读；输入由来源里的租户、会话与摘要绑定，读的一方核对',
    ),
    deny(NO_SYSTEM_READ),
  ),
  'history.readAdoptedRequest': row(
    member(
      '#1450 C36，设计稿 I-9：诊断页逐块说明模型读的是哪一份；记录只有引用、摘要与表示的选择，不含内容；登录的人本就能读这个会话的历史（history.begin）',
    ),
    member('SS:654，SCC reader「含 epoch 视图读取 readModelView」，DA4 §4.1'),
    deny(NO_SYSTEM_READ),
  ),
  'history.readCompactionContext': row(
    deny(`压缩判断窗口不是用户的阅读面，${NO_SOURCE}`),
    member('SS「压缩采用与有效历史」，SCC reader，DA4 §4.1；当前模型视图、配对与未结工作'),
    deny(NO_SYSTEM_READ),
  ),
  pending: row(
    deny(NO_SOURCE),
    member('SS:634，DA4 §4.7 第 3 步。只核租户，不核工作绑定'),
    matrix('pending-sessions', 'AU:266，DA4 §4.5、§4.7 第 2 步，AA:308。目标为租户分支'),
  ),
  'directory.list': row(
    member('RFC-0015 §8「列出会话」：登录的人按租户成员放行，不看租户角色。目标为租户分支'),
    member('工具 `Sessions` 列同租户的会话，发行应用规格「授权」，#1427 C9。目标为租户分支'),
    matrix(
      'session-directory',
      'DRB 的使用者端口列一个租户没归档的会话，packages/session/SPEC.md「所选资源是一份 DRB 时另守几条」，#1816。目标为租户分支',
    ),
  ),
  references: row(
    deny(SYSTEM_ONLY),
    deny(SYSTEM_ONLY),
    matrix('resident-references', 'AU:263，DA4 §4.5，AA:90、273'),
  ),
  releasedScopes: row(
    deny(SYSTEM_ONLY),
    deny(SYSTEM_ONLY),
    matrix('released-scopes', 'AU:264，DA4 §4.5，SS:1872'),
  ),
}) satisfies Readonly<Record<SessionAccessOperation, PolicyRow>>
