// 规则在共享预设里维护：@omne-harness/repo-config 的 dependency-cruiser.cjs，版本由 pnpm-workspace.yaml 的 catalog 钉住。
// 这里只加本仓库应用独有的几条：发行的服务端装配不导入模拟时间源（apps/harness-server/SPEC.md HS-50），不导入实验装配与评测装配；换官方行的那一段只由本机的控制口导入（HS-58）。
// 另把预设的 capability-not-assembly 收窄一处：装配组自己的 Cordis 绑定 assembly-cordis 依赖 assembly（packages/assembly/SPEC.md「总体架构」），它不是业务能力。预设下一版带上这一处之后删掉。
const { readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const preset = require('@omne-harness/repo-config/dependency-cruiser.cjs')

// 再把 view-module-only-assembly-frontend-and-own-protocol 放宽一处：界面模块认识文件来源的接口（docs/domains/file-views/README.md「协作与依赖」），它是纯数据，不认识任何领域。预设下一版带上之后删掉。
const FILE_SOURCE = '^packages/file-view/file-view-contract/'
const ASSEMBLY_GROUP = '^packages/assembly/(assembly|assembly-cordis)/'

// 一个成员是不是一份官方 Plugin 的包，看它的 package.json：运行时依赖 plugin-official 的就是。新增一份不用改这里。
const PLUGIN_OFFICIAL = '@omne-harness/plugin-official'
const membersIn = directory =>
  readdirSync(join(__dirname, directory), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => `${directory}/${entry.name}`)
const OFFICIAL_PLUGINS = membersIn('packages')
  .flatMap(membersIn)
  .filter(member => {
    try {
      const { dependencies = {} } = JSON.parse(
        readFileSync(join(__dirname, member, 'package.json'), 'utf8'),
      )
      return PLUGIN_OFFICIAL in dependencies
    } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
  })
if (OFFICIAL_PLUGINS.length === 0) throw new Error(`no member depends on ${PLUGIN_OFFICIAL}`)

module.exports = {
  ...preset,
  forbidden: [
    ...preset.forbidden.map(rule => {
      if (rule.name === 'capability-not-assembly')
        return { ...rule, from: { ...rule.from, pathNot: ASSEMBLY_GROUP } }
      if (rule.name === 'view-module-only-assembly-frontend-and-own-protocol')
        return { ...rule, to: { ...rule.to, pathNot: `${rule.to.pathNot}|${FILE_SOURCE}` } }
      return rule
    }),
    {
      name: 'no-generic-to-browser',
      comment:
        'Generic members know no browser: only the browser members import a browser package; the rows of the browser tool and the tool-hitl row are generic too. docs/architecture/layers-and-dependencies.md「领域语义依赖与模型边界」',
      severity: 'error',
      from: {
        path: '^packages/|^apps/harness-server/src/rows/tool-hitl/',
        pathNot: '^packages/execution/browser',
      },
      to: { path: '^packages/execution/browser' },
    },
    {
      name: 'browser-core-stays-contract-only',
      comment:
        'The browser contract is pure data, pure functions and a scripted double: it depends only on the execution-environment contract, the shared rule of who has a tab, and its own files. docs/architecture/layers-and-dependencies.md「领域语义依赖与模型边界」',
      severity: 'error',
      from: { path: '^packages/execution/browser-contract/src/' },
      to: {
        path: '^packages/|(^|/)node_modules/|^(node:)?(assert|buffer|child_process|constants|crypto|dgram|dns|domain|events|fs|http|http2|https|inspector|module|net|os|path|perf_hooks|process|punycode|querystring|readline|repl|stream|string_decoder|timers|tls|trace_events|tty|url|util|v8|vm|wasi|worker_threads|zlib)$',
        pathNot:
          '^packages/execution/browser-contract/|^packages/execution/execution-environment-contract/|^packages/tool/tool-contract/|^packages/context/runtime-context-contract/|^packages/common/handover/|^(node:)?(assert|zlib)$',
      },
    },
    {
      name: 'confinement-knows-no-agent',
      comment:
        'A sandbox and its way out serve whoever starts a program: they know no Agent, no Session, no identity, no tool and no model. packages/execution/docs/specs/sandbox-and-egress.md',
      severity: 'error',
      from: { path: '^packages/execution/(execution-environment-sandbox|egress-proxy)/src/' },
      to: {
        path: '^(packages|apps|tools)/',
        pathNot: '^packages/(execution|common)/|^packages/context/runtime-context-contract/',
      },
    },
    {
      name: 'a-login-knows-no-outside-account',
      comment:
        'An account a person bound elsewhere is no login: what issues or recognizes one imports nothing of it. Only the governance port and the writer of the records do. packages/identity/SPEC.md ID-65',
      severity: 'error',
      from: {
        path: '^packages/identity/(identity|identity-sql|identity-access)/src/',
        pathNot:
          '^packages/identity/identity/src/(index|cordis)\\.ts$|^packages/identity/identity/src/testing/|^packages/identity/identity-access/src/handlers\\.ts$|^packages/identity/identity-sql/src/(governance\\.ts|worker/(participant|read-outside-accounts)\\.ts)$',
      },
      to: {
        path: '^packages/identity/(identity|identity-sql|identity-access)/src/(worker/)?(read-)?outside-accounts\\.ts$',
      },
    },
    {
      name: 'one-way-in-from-outside',
      comment:
        'An answer to a card from outside the application is signed for in one place, which only the IM of this release is given: without the IM nothing leads there. apps/harness-server/docs/specs/im.md HS-93',
      severity: 'error',
      from: { pathNot: '^apps/harness-server/src/official-plugins/im\\.ts$' },
      to: { path: '^apps/harness-server/src/official-plugins/im-cards\\.ts$' },
    },
    {
      name: 'nobody-knows-computer',
      comment:
        'The computer group is to leave for a repository of its own: outside it, only its row and the lists of what is assembled and released import it. packages/computer/SPEC.md「领域边界」',
      severity: 'error',
      from: {
        path: '^(packages|apps|tools|benchmarks)/',
        pathNot:
          '^packages/computer/|^apps/harness-server/(src/rows/(computer/|host-facilities\\.ts$)|src/entry/tool-release-manifest\\.ts$|tests/)|^apps/desktop/src/(page/assembly\\.tsx|shared/protocols\\.ts)$',
      },
      to: { path: '^packages/computer/' },
    },
    {
      name: 'nobody-reaches-into-the-computer-row',
      comment:
        'The row of the computer group only connects ports; the rest of the server knows it by the list of rows alone. packages/computer/SPEC.md「领域边界」',
      severity: 'error',
      from: {
        path: '^apps/harness-server/src/',
        pathNot:
          '^apps/harness-server/src/((cordis|release-plugins)\\.ts$|rows/(computer/|storage/production-catalog\\.ts$|(host-devices|tool-companions)\\.ts$))',
      },
      to: { path: '^apps/harness-server/src/rows/computer/' },
    },
    {
      name: 'computer-knows-public-contracts-only',
      comment:
        'What the computer group may import of this repository: public contracts, and three members still owed (tool-definitions, image, screen). packages/computer/SPEC.md「原则与约束」',
      severity: 'error',
      // Its cases run on what the server runs on.
      from: { path: '^packages/computer/', pathNot: '^packages/computer/[^/]+/tests/' },
      to: {
        path: '^(packages|apps|tools)/',
        pathNot:
          '^packages/(computer|common)/|^packages/execution/(execution-environment-contract|execution-environment-cordis-contract|image|screen)/|^packages/tool/(tool-contract|tool-definitions)/|^packages/human-intervention/human-intervention-tool/|^packages/access/(public-contract|access-cordis-contract|sdk)/|^packages/frontend/(shell-contract|ui-kit)/|^packages/context/runtime-context-contract/',
      },
    },
    {
      name: 'file-view-knows-no-domain',
      comment:
        'A file is seen without knowing where it is from: the file view group imports no member of another domain, only the shared leaves and the interface kit. packages/file-view/SPEC.md FV-8',
      severity: 'error',
      from: { path: '^packages/file-view/' },
      to: { path: '^(packages|apps|tools)/', pathNot: '^packages/(file-view|common|frontend)/' },
    },
    {
      name: 'file-view-contract-is-shape-only',
      comment:
        'The shape of a file source depends on no React, no Cordis and no domain: of this repository only on the shared leaves. packages/file-view/SPEC.md「总体架构」',
      severity: 'error',
      from: { path: '^packages/file-view/file-view-contract/src/' },
      to: { pathNot: '^packages/(file-view/file-view-contract/src|common)/' },
    },
    {
      name: 'one-place-lists-official-plugins',
      comment:
        'The application names the official Plugins it brings in one place, so one can be taken away: nothing else imports the package of one, but for what a package gives to the cases of the application. packages/plugin/docs/specs/official-plugins.md「一份官方 Plugin 的定义」',
      severity: 'error',
      from: {
        path: '^(packages|apps|tools|benchmarks)/([^/]+/[^/]+)/',
        pathNot: '^apps/harness-server/src/official-plugins(\\.ts$|/)',
      },
      to: { path: `^(${OFFICIAL_PLUGINS.join('|')})/`, pathNot: '^$1/$2/|/(src|dist)/testing\\.' },
    },
    {
      name: 'only-the-control-port-swaps',
      comment:
        'The swap of an official row is reached through the local control port only: no row and no other part of the server imports it. packages/assembly/SPEC.md「两层与权限」; apps/harness-server/SPEC.md HS-58',
      severity: 'error',
      from: {
        path: '^apps/harness-server/src/',
        pathNot:
          '^apps/harness-server/src/(serve-watch|daemon|swap|control-port|bin)\\.ts$|^apps/harness-server/src/local/(swap|external|status)-command\\.ts$|^apps/harness-server/src/rows/plugin-access/operator-rows\\.ts$',
      },
      to: { path: '^apps/harness-server/src/(swap|control-port)\\.ts$' },
    },
    {
      name: 'only-the-control-port-adds-external-rows',
      comment:
        'An external row is added to or removed from a running process through the local control port only: the process builds the handler, the control port and the daemon reach it. packages/assembly/SPEC.md「外部行」; apps/harness-server/SPEC.md HS-58',
      severity: 'error',
      from: {
        path: '^apps/harness-server/src/',
        pathNot:
          '^apps/harness-server/src/(run|serving-of|serve-watch|daemon|daemon-external|external-live)\\.ts$',
      },
      to: { path: '^apps/harness-server/src/external-live\\.ts$' },
    },
    {
      name: 'release-server-not-simulated-time',
      comment:
        'The release assembly of the server builds only the system time source; the simulated one is for the lab entry (src/lab). apps/harness-server/SPEC.md HS-50',
      severity: 'error',
      from: { path: '^apps/harness-server/src/', pathNot: '^apps/harness-server/src/lab/' },
      to: { path: '^packages/assembly/time-source/(src|dist)/simulated' },
    },
    {
      name: 'release-server-not-simulated-cache',
      comment:
        'The release assembly of the server does not import the simulation of the upstream prefix cache: it is for the scripted model gateway of the lab entry (src/lab). apps/harness-server/SPEC.md HS-64',
      severity: 'error',
      from: { path: '^apps/harness-server/src/', pathNot: '^apps/harness-server/src/lab/' },
      to: { path: '^packages/model/pi-ai-transport/(src|dist)/simulated' },
    },
    {
      name: 'release-server-not-lab',
      comment:
        'The release assembly of the server does not import the lab assembly: the scripted model gateway and the lab rows are for the lab entry (src/lab). apps/harness-server/SPEC.md 实验装配',
      severity: 'error',
      from: { path: '^apps/harness-server/src/', pathNot: '^apps/harness-server/src/lab/' },
      to: { path: '^apps/harness-server/src/lab/' },
    },
    {
      name: 'release-server-not-eval',
      comment:
        'The release assembly of the server does not import the eval assembly: the shorter row table and the unattended creation are for the eval entry (src/eval). apps/harness-server/SPEC.md HS-81',
      severity: 'error',
      from: { path: '^apps/harness-server/src/', pathNot: '^apps/harness-server/src/eval/' },
      to: { path: '^apps/harness-server/src/eval/' },
    },
  ],
}
