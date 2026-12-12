# GameLogicBench 世界：搭建指南

玩法与规则逻辑的题，原样用 [NJU-LINK/GameLogicBench](https://github.com/NJU-LINK/GameLogicBench)（框架 MIT，钉在 `979cd919689c8bba021ef56808887bc58e49f3db`）与题库 [NJU-LINK/GameLogicBench-Tasks](https://github.com/NJU-LINK/GameLogicBench-Tasks)（代码 MIT，题面与说明 CC BY 4.0，钉在 `fcc0b01fcc2fd2d95998478152222e6ab916fcdf`）。没有业务系统，`open_live` 不挂接入点；agent 的 Shell 经 `AGENT_BIN = ["godot"]` 拿到 Godot。

## 装

Godot 与 [GameDevBench 世界](../gamedevbench/README.md#装)共用同一份 4.4.1 macOS 通用包（装法与哈希见那里）。来源的判分镜像 `geb-all` 是 Debian 加 Linux 版 Godot 4.4，只为无头跑 `judge.tscn`；这里不建镜像，直接用本机的 Godot 跑同一条命令（来源 `docs/running.md` 的「Quick host check」写明逻辑相同）。

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/NJU-LINK/GameLogicBench.git
git -C GameLogicBench checkout 979cd919689c8bba021ef56808887bc58e49f3db
git clone https://github.com/NJU-LINK/GameLogicBench-Tasks.git
git -C GameLogicBench-Tasks checkout fcc0b01fcc2fd2d95998478152222e6ab916fcdf
ln -sfn ../GameLogicBench-Tasks GameLogicBench/tasks      # 来源要求题库放在框架的 tasks/
cd ~/.cache/otu && uv venv --python 3.12 venvs/gamelogicbench
VIRTUAL_ENV=~/.cache/otu/venvs/gamelogicbench uv pip install -e src/GameLogicBench "mcp==2.3.0" uvicorn
printf '#!/bin/sh\nexec "%s" "$@"\n' "$HOME/.cache/otu/godot/4.4.1/Godot.app/Contents/MacOS/Godot" > venvs/gamelogicbench/bin/godot
chmod +x venvs/gamelogicbench/bin/godot
```

判分 import 框架的 `load_task`、`_press_arg`、`normalize_from_raw` 与 solve 阶段的 `_brief_for`，不重写它们。

## 自检

在课题的 `bench/` 目录跑：

```sh
git -C ~/.cache/otu/src/GameLogicBench rev-parse HEAD          # 979cd919689c8bba021ef56808887bc58e49f3db
git -C ~/.cache/otu/src/GameLogicBench-Tasks rev-parse HEAD    # fcc0b01fcc2fd2d95998478152222e6ab916fcdf
git -C ~/.cache/otu/src/GameLogicBench-Tasks status --short | wc -l   # 0
~/.cache/otu/venvs/gamelogicbench/bin/python -I data/collect.py gamelogicbench /tmp/otu-glb   # "candidates": 71, rendered-judge 1
grep '"id": "gamelogicbench/atom_move_navigation"' /tmp/otu-glb/gamelogicbench.candidates.jsonl > /tmp/otu-glb/one.jsonl
~/.cache/otu/venvs/gamelogicbench/bin/python -I data/validate.py gamelogicbench /tmp/otu-glb/one.jsonl /tmp/otu-glb/one.out
# {"failed": 0}；d0 = 4（四个场景），curve [4, 0]
```

## 这个世界给什么

- **工作目录。** 题的 `game/`，来源 solve 阶段交给 agent 的那份项目，带题面 `README.md`。冻结的 `judge/` 与参考解不进工作目录。
- **交代。** 来源 solve 阶段给 agent 的那段话（`geb/pipeline/solve.py` 的 `_brief_for`，原样调用），只把容器里的项目路径 `/workspace/game` 换成 `.`，因为我们的 agent 就在项目根目录里工作。
- **判分。** 照来源的 judge：每个（场景, 种子）格把工作目录拷成项目，盖上冻结的 `judge/`（声明了 `deliverable_paths` 的 repo 题，交付路径先存下、盖完再放回，照 `_overlay_inversion`），无头跑 `res://judge.tscn -- --scenario … --seed … [--press …] --controller … --out …`，读它写的 `result.json`，过没过照 `normalize_from_raw`；没写出结果（控制器把引擎弄崩、超时）算没过，来源也这样算。judge 逐帧断言规则，一格过即整段模拟没有违规。一次判分的各格共用一份拷贝，先单跑一格，再按 `OTU_GLB_PARALLEL` 并发跑其余的（缺省 1：repo 题的 judge 会以 `--fixed-fps 60` 重起自己，一格占满一个核）。每格在新的进程组里跑，结束或超时（`judge.timeout` 的 container 加 kill_after，缺省 120 加 15 秒）都整组杀掉；judge 自己起的子 Godot 也一起收掉。超时的结论不记忆。
- **必经点。** 起点没有全过的每个场景，它的全部种子都过即成立，代价 1。
- **只能破坏。** 起点就全过的场景（`scenarios-passing-at-start`）现在仍全过。起点的逐格结果在 `build` 时跑一次，存进 `<状态目录>/baseline.json`。
- **回放。** 参考解 `solutions/proper/` 的文件一步写进工作目录。
- **子领域与家族。** 全部是 gameplay-logic。同一个上游项目的 repo 题算一家（`slay-the-robot`、`youtd2`、`godot-open-rpg`、`godot-open-rts`、`worldwarii`），其余每题自成一家。

## 和来源不同的地方

- judge 用 macOS 上的 Godot 4.4.1，不用来源镜像里的 Linux 4.4。atom 与 combo 题的 judge 按实时跑模拟（一格的墙钟时间约等于模拟的时长）；repo 题的 judge 自己先 `--import`，再以 `--fixed-fps 60` 重起自己，跑满一个核。参考解在本机过不了的格会在验证里显出来，记在下面。
- 来源每格一个容器，CPU 1 核、内存 1 GB、断网；这里不限资源、不断网，超时照 `task.yaml` 的 `judge.timeout.container`（缺省 120 秒）。

## 不收的

- `atom_light_occlusion`：`judge.mode` 是 rendered，按像素断言，来源在 Xvfb 加软件光栅里跑，逐位结果依赖那套渲染栈。
- `repo_turbofat_piece_phase` 收了，但它带 CC BY-NC 4.0 的上游素材，许可记为非商用（`terms: noncommercial`）。

## 量过的（2026-12-10，本机负载 10 到 60，同机有别的验证在跑）

- **候选。** 72 道里 rendered 1 道不收，转出 71 条；`validate.py` 过 68 条（全部 gameplay-logic，63 个家族；非商用 1 条），d0 多在 3 到 6。
- **没过的 1 条。** `repo_amsg_movement_engine`：参考解在本机 23 格里 22 格报 `contract_violation`（`oracle-does-not-finish`），来源说参考解在它的 Linux 镜像里全过；原因未再深查（猜是 3D 物理在两个平台上的差别）。
- **没验完的 2 条。** `repo_youtd2_buff_aura_engine`、`repo_youtd2_projectile_engine`：限 2 个 Godot 进程时，同项目的 `repo_youtd2_attack_cycle` 一条就验了 41 分钟，这两条为省时间停了，不在 validated 里。接着验：`OTU_GLB_PARALLEL=2 ~/.cache/otu/venvs/gamelogicbench/bin/python -I data/validate.py gamelogicbench <只含这两条的 jsonl> <输出>`。
- **一次 checks（并发 2）。** 记忆命中约 0.05 秒；新内容第一次：`atom_move_navigation`（20 格）105 秒，`combo_boss`（17 格）125 秒；repo 题约 8 分钟（`repo_rts_engagement_chain`，30 格）到约 20 分钟（`repo_youtd2_attack_cycle`）。`build` 含起点那次全格运行，量过 33 到 49 秒（atom、combo）。
- **验证时修过的两处。** 早先按 8 格并发跑，超时只杀直接子进程，repo 题 judge 重起的 Godot 成了孤儿，占满共用机器；改成整组杀、缺省 1 格。`repo_turbofat_piece_phase` 的交付路径既有目录又有目录里的文件，存交付路径时目录已在，改成允许已存在。


## 不收的任务

整个仓库的任务（`repo_*`）判一次要 8 到 20 分钟（本机量过；原子与组合任务 105 到 125 秒）。每次运行在交接与结束时各判一次，考卷要跑几千次，判分时间撑不起，转换器按 `grading-too-slow` 不收（2026-12-10 主会话定）：71 条转换剩 48 条（原子与组合）。
