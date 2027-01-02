# Office 文件

## 范围与边界

这个领域回答三个问题：一份 Word、Excel 或 PPT 里有什么、在哪；两份之间差在哪；有没有毛病。它拥有把包拆开来看的知识：部件怎样连在一起，位置怎样写，一处改动会牵连哪些地方，什么算毛病。它也拥有教 agent 做得好的那份材料。

它没有自己的状态，不存任何事实。去掉它，别的领域照旧。

| 事实 | 归谁 |
| --- | --- |
| 文件的字节与版本 | 工作区里的归[工作区](../workspaces/README.md)与[执行环境](../execution-environments/README.md)，附件与交付的归[媒体](../media/README.md) |
| 收不收一种文件、转出来的文字存多久 | [媒体](../media/README.md) |
| 打开、查找、交付这几个动作，交不交得出去，与它们的回执 | [工具执行](../tool-execution/README.md) |
| 给人看的样子 | [文件画法](../file-views/README.md) |
| 公司的模板与规矩 | 公司自己的工作区与 Skill |
| 技能里的脚本在哪里跑、碰得到什么 | [执行环境](../execution-environments/README.md) |
| 活办没办成 | [目标](../goals/README.md)的查验。它可以跑这里的查法 |

## 模块角色与事实归属

| 模块角色 | 责任 |
| --- | --- |
| 读 | 从包里得出带位置的文字，与没读的清单 |
| 改 | 只换点名的那几处，别的原字节放回 |
| 比 | 两份之间改了哪几处、哪几处是牵连的、哪些部件动了 |
| 查 | 一份文件有哪些毛病，分成有、没有、没查 |
| 排版 | 起外部的排版程序，重算与画图；守住它不联网、不跑宏、停得掉 |
| 说明书 | 一份 Skill：会悄悄弄坏什么、动手前先答哪三问、六种场合的标准与样张 |

前四样是纯函数：收字节，交结果。

## 协作与依赖

```mermaid
flowchart LR
  subgraph of["Office 文件"]
    core["读、改、比、查"]
    engine["重算与画图"]
    skill["说明书与脚本"]
    tool["工具 Office"]
  end
  media[("media.engines")]
  cmp[("tool.file-comparers")]
  files["工具 Files"]
  exec["执行环境"]
  agent["任何 agent"]

  core -.->|"放一个引擎：读成文字"| media
  core -.->|"放一份比法"| cmp
  files -->|"交付时按扩展名取"| cmp
  files -->|"按内容找"| exec
  exec -.->|"声明端口：这种文件读成文字"| wire["应用的装配"]
  wire -->|"借引擎，就地转"| media
  agent -->|"读说明书，用 Shell 跑脚本"| skill
  agent --> tool
  tool --> engine
  skill -.->|"打包自"| core
```

实线是调用，虚线是往拓展点上放一项，或声明一个由装配接上的端口。媒体、工具执行与执行环境都不认识 Office 文件。

## 主路径与交接

1. 人拖来一份文件，或 agent 打开工作区里的一份。媒体照转换件的规则，用这里放的转换引擎转成带位置的文字。
2. agent 按内容找文件。执行环境走到一份读不成文字的文件，经端口问它的文字；装配拿打开时用的同一个转换引擎去答，所以两边写法相同。
3. agent 改，只换几处的经 Shell 跑脚本；经工具 `Office` 重算、看图与查。
4. agent 交付，写明[底本](../../../.meta_harness/design/ubiquitous_language/terms/record-and-context.md#ul-base-file--底本--base-file)与想改的几处。工具 Files 取这种文件的比法，比过再交。

精确规则见[包组规格](../../../packages/office-files/SPEC.md)。
