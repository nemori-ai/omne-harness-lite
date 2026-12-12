"""数值平衡（我们造的）：五个模板家族，各 21 个种子，题由 worlds/game-balance/generator.py 确定地生成。

语言照种子轮转：LANGS[seed % 7]（en、zh、fr、ru、ar、ja、ko），每个家族每种语言 3 道。

没有可执行、按状态判分的公开来源（S-source-plan 第 2 节的空白）；任务类型取 G 路第 2 节排第 4 的「数值平衡」。
交代是用户写给通用助手的话，只带用户知道的事（哪个游戏、哪次补丁之后、玩家的感受、数据与文档在哪），
目标区间与锁住的字段写在工作目录的设计文档里。参考解是生成器先造好的平衡数据，由模拟器验过全部指标在区间里。
"""

import importlib.util
import pathlib

SEEDS = range(1, 22)
HERE = pathlib.Path(__file__).resolve().parent
SUBJECT = {
    "ttk": "FPS weapon time-to-kill: per-weapon damage against class TTK bands",
    "economy": "RPG gold economy: faucet and sink amounts against sink/faucet ratio, quest share and days-to-afford targets",
    "progression": "RPG XP curve: XP-to-next-level table against hours-to-milestone-level targets",
    "loot": "loot chest weights against published drop-rate ranges, with a hard-pity rule",
    "waves": "tower-defense enemy HP against per-segment wave pressure bands",
}


def _generator():
    spec = importlib.util.spec_from_file_location("otu_game_balance_generator",
                                                  HERE.parent.parent / "worlds/game-balance/generator.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def candidates():
    gen = _generator()
    out = []
    for family in gen.FAMILIES:
        for seed in SEEDS:
            made = gen.instance(family, seed)
            sample_id = f"game-balance/{family}/{seed:02d}-{made['language']}"
            out.append({
                "id": sample_id,
                "group": sample_id,
                "family": f"game-balance/{family}",
                "domain": "game-dev",
                "subdomain": "balance",
                "language": made["language"],
                "source": {"name": "game-balance", "dataset": "constructed (official-tools-use)",
                           "version": f"generator v{made['generator_version']}", "license": "constructed",
                           "terms": "open", "real_people": False, "row": f"{family}/{seed}"},
                "world": {"name": "game-balance", "params": {"family": family, "seed": seed,
                                                             "generator_version": made["generator_version"]}},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "solution", "steps": made["oracle"]},
                "construction": {
                    "built": "A game project's balance data (data/), a design document with target ranges and locked "
                             "fields (docs/), and a deterministic balance simulator (tools/balance_sim.py) that "
                             "computes the metrics; grading runs the world's own copy of the simulator.",
                    "subject": SUBJECT[family],
                    "material": "No external dataset. Metric definitions follow common game-design practice: TTK from "
                                "shots to kill, rate of fire and reloads; faucet and sink accounting; XP-per-level "
                                "curves; drop rates as weight shares, with hard pity as one per expected opens of a "
                                "truncated geometric distribution; wave pressure as HP to clear over damage available.",
                    "task_type": "G-commercial-products section 2, rank 4: numeric balance (数值平衡)",
                    "generator": f"worlds/game-balance/generator.py:{family}",
                    "generator_version": made["generator_version"],
                    "seed": seed,
                    "language": f"{made['language']} (LANGS[seed % 7]); written in that language by the model, no native "
                                "human review",
                    "oracle": "the balanced data the generator made before breaking it; every target metric verified "
                              "in range by the simulator",
                },
            })
    return out, {}
