"""给「需要程度」标注准备输入（标注指南的「需要程度」一节，覆盖规格第 7 节）。

用法：python3 -I need_inputs.py <标注目录> <输出目录> [--world <世界>...] [--batch 20] [--bytes 150000] [--ids <编号文件>]

标注目录是 `label_inputs.py` 写过的那个（`labeling/`）：按世界读 `inputs-<世界>.jsonl`、`world-<世界>.json`
与 `workspaces/<编号>/`。同一个世界在几轮里各备过一份时，同一个编号只取改动时刻最新的那一份。按世界分批写出：
  <输出目录>/<世界>/batch-N.world.md  这个世界的业务接入点、每个业务工具，与这一批里不止一条样本有的工作目录文档（写一次）
  <输出目录>/<世界>/batch-N.md   这一批每条样本：交代、用户场景、工作目录的文件与规则文档正文、要改动多少条业务记录
  <输出目录>/<世界>/batch-N.ids  这一批的编号，一行一个
**金标准路径不写进去**：需要程度按「一个能干的 agent 从起点把这件事做好」判，不按金标准判（指南）。
规模只给必经点的**形状与条数**（`product/*/price ×2`），不给记录的编号与值：`Code`、`TodoItems`、`Ask` 的判据带数量门槛
（二十次以上同类调用、十件以上分别交付、改价超过十个要批准），没有这个数就判不出来，试标时两个标注者都卡在这里。
"""

import argparse
import collections
import json
import pathlib
import re

DOC_BYTES = 6000
LIST_MAX = 30  # 工作目录的文件清单最多逐个列这么多；再多就按一级目录归并，照「索引而非倾倒」
ID_LIKE = re.compile(r"\d|^[A-Z][A-Z0-9_.-]*$")  # 像编号的段：含数字，或整段大写
VENDORED = ("dbt_packages", "node_modules", ".venv", "venv", "site-packages", "vendor", "target",
            ".git", "dist", "build", "__pycache__", ".mypy_cache", ".pytest_cache")
UNIQUE_DOC_BYTES = 1200  # 只有一条样本有的文档：开头够看出它定了哪些规则；共用的写全文
DOC_SUFFIXES = (".md", ".txt", ".rst")


def read_jsonl(path):
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def world_page(world, described, shared):
    out = [f"# 业务系统：{world}", ""]
    if described:
        out += ["agent 不知道这些工具叫什么，要先用 `Tools` 的 `search` 找到接入点，再用 `execute` 调。", ""]
    else:  # 没有业务接入点的世界照常写「先搜」，标注者会照它判 Tools 需要（台账 r01 第 8 节，spider2-dbt 12 条）
        out += ["**这个世界没有业务系统接入点。** 要做的事都在工作目录里，用常驻的官方工具做。", ""]
    for endpoint, spec in described.items():
        out.append(f"## `{spec['name_in_harness']}`")
        out.append(spec.get("purpose", ""))
        out.append("")
        for tool in spec["tools"]:
            fields = list((tool.get("parameters") or {}).get("properties", {}))
            out.append(f"- `{tool['name']}({', '.join(fields)})` — {(tool.get('description') or '').strip().splitlines()[0] if tool.get('description') else ''}")
        out.append("")
    if shared:
        out.append("# 不止一条样本有的工作目录文档")
        out.append("")
        out.append("下面这些文件在这一批的几条样本里一字不差。各条样本只列文件名并指到这里的编号，正文看这里。")
        out.append("")
        for (name, text), key in sorted(shared.items(), key=lambda item: item[1]):
            out.append(f"<details><summary>{key}　{name}（{len(text.encode())} 字节）</summary>\n\n```\n{cut_to(text)}\n```\n\n</details>")
            out.append("")
    return "\n".join(out)


def cut_to(text, limit=DOC_BYTES):
    return text if len(text) <= limit else f"{text[:limit]}\n…（这个文件还有 {len(text) - limit} 字节没显示）"


def vendored(name):
    return any(part in VENDORED for part in pathlib.PurePosixPath(name).parts[:-1])


def docs_of(row):
    """要给标注者看正文的文档：依赖目录里的不算，那是第三方的随包文件，不是这件事的规则。"""
    out = {}
    for name in row["workspace"].get("files") or []:
        path = pathlib.Path(row["workspace"]["path"]) / name
        if path.exists() and path.suffix.lower() in DOC_SUFFIXES and not vendored(name):
            out[name] = path.read_text(encoding="utf-8", errors="replace")
    return out


def listing(files, workspace, shared, here):
    """文件少就逐个列；多了按一级目录归并成一行，依赖目录永远归并。要的是「这里有什么」，不是全部路径。"""
    size = lambda name: (workspace / name).stat().st_size if (workspace / name).exists() else 0
    flat = [f for f in files if not vendored(f)]
    if len(flat) <= LIST_MAX and len(files) == len(flat):
        return [f"- `{name}`（{size(name)} 字节）"
                + (f"，正文见 world.md 的 {shared[(name, here[name])]}" if (name, here.get(name)) in shared else "")
                for name in files]
    groups, loose = collections.defaultdict(list), []
    for name in files:
        parts = pathlib.PurePosixPath(name).parts
        (loose if len(parts) == 1 else groups[parts[0]]).append(name)
    out = []
    for name in loose[:LIST_MAX]:
        out.append(f"- `{name}`（{size(name)} 字节）"
                   + (f"，正文见 world.md 的 {shared[(name, here[name])]}" if (name, here.get(name)) in shared else ""))
    if len(loose) > LIST_MAX:
        out.append(f"- 根下另有 {len(loose) - LIST_MAX} 个文件")
    for folder, inside in sorted(groups.items()):
        total = sum(size(name) for name in inside)
        note = "，第三方依赖" if folder in VENDORED else ""
        out.append(f"- `{folder}/`：{len(inside)} 个文件，合计 {total // 1024} KB{note}")
    return out


def shared_docs(rows):
    """不止一条样本有、内容一字不差的文档：按内容写一次，省得一批里重复十几遍。键是 (文件名, 内容)。"""
    seen = collections.Counter()
    for row in rows:
        seen.update(docs_of(row).items())
    return {key: f"doc-{number}" for number, key in enumerate(sorted(k for k, n in seen.items() if n > 1), 1)}


def milestone_parts(mid):
    """必经点的编号按 `/` 分段。段里像编号的（含数字或全大写，例如 `BT-6388`、`INV-27012`、`T-659`）当这一样东西的身份，
    前面的段是它的种类，后面的段是它上面的哪一处。整条都不像编号时，整条就是一样东西。"""
    parts = [x for x in str(mid).split("/") if x]
    at = next((i for i, x in enumerate(parts) if ID_LIKE.search(x)), None)
    if at is None:
        return "/".join(parts) or "?", "/".join(parts) or "?", ""
    return "/".join(parts[:at]) or "item", "/".join(parts[:at + 1]), "/".join(parts[at + 1:])


def scale_lines(row):
    """报两个数：动到几个对象、改了几条记录。数量门槛说的是要处理多少个对象，不是业务调用几次：
    一次调用可以改一个对象的几条记录。"""
    shapes, objects = collections.Counter(), collections.defaultdict(set)
    for milestone in row["task"].get("milestones") or []:
        kind, identity, field = milestone_parts(milestone.get("id", ""))
        shapes[f"{kind}/*/{field}" if field else (f"{kind}/*" if identity != kind else kind)] += 1
        objects[kind].add(identity)
    if not shapes:
        return []
    counted = "、".join(f"`{kind}` {len(ids)} 个" for kind, ids in sorted(objects.items(), key=lambda item: -len(item[1])))
    return ["**这件事的规模**（只给条数，不给是哪一条、改成什么）", "",
            f"- 要动的对象：合计 {sum(len(ids) for ids in objects.values())} 个（{counted}）　←　`Code`、`TodoItems` 的数量门槛按这个数判",
            f"- 要改的记录：合计 {sum(shapes.values())} 条，" + "、".join(f"`{shape}` {count}" for shape, count in shapes.most_common(6)),
            "", "一个对象可以有几条记录一起变（发一张订单会同时动它的状态、运单与库存），所以记录数比对象数多。", ""]


def sample_page(row, index, shared):
    task = row["task"]
    request = (task.get("request") or {}).get("text")
    workspace = pathlib.Path(row["workspace"]["path"])
    out = [f"## {index}. `{row['id']}`", "",
           f"- 语言：{row['language']}　领域：{row['domain']} / {row.get('subdomain', '')}",
           f"- 工作目录里有 {row['workspace']['file_count']} 个文件"]
    out.append("")
    if request:
        out.append("**用户的第一句话**"); out.append(""); out.append("> " + request.replace("\n", "\n> ")); out.append("")
    out += scale_lines(row)
    if task.get("user_scenario"):
        out.append("**用户的情景（对话型来源，模拟用户照它答话）**"); out.append("")
        out.append("```"); out.append(json.dumps(task["user_scenario"], ensure_ascii=False, indent=1)[:4000]); out.append("```"); out.append("")
    files = row["workspace"].get("files") or []
    if files:
        out.append("**工作目录**"); out.append("")
        here = docs_of(row)
        out += listing(files, workspace, shared, here)
        out.append("")
        for name, text in here.items():
            if (name, text) in shared:
                continue
            out.append(f"<details><summary>{name}</summary>\n\n```\n{cut_to(text, UNIQUE_DOC_BYTES)}\n```\n\n</details>")
            out.append("")
    return "\n".join(out)


def batches(rows, count, limit):
    """一批至多 count 条，而且写出来不超过 limit 字节：工作目录是代码仓的世界，一条就能占十几万字节。"""
    batch, size = [], 0
    for row in rows:
        here = sum(min(len(text), DOC_BYTES) for text in docs_of(row).values()) + 2000  # 按渲染时的上限估，不按原文
        if batch and (len(batch) >= count or size + here > limit):
            yield batch
            batch, size = [], 0
        batch.append(row)
        size += here
    if batch:
        yield batch


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("labeling", type=pathlib.Path)
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--world", action="append", default=[])
    ap.add_argument("--batch", type=int, default=20)
    ap.add_argument("--bytes", type=int, default=150_000, help="一批的上限；写满就换一批，代码仓那种大工作目录一批装不下 20 条")
    ap.add_argument("--ids", type=pathlib.Path)
    args = ap.parse_args()
    wanted = set(args.ids.read_text().split()) if args.ids else None
    written = []
    newest = {}
    for inputs_path in sorted(args.labeling.glob("*/inputs-*.jsonl")):
        world = inputs_path.name[len("inputs-"):-len(".jsonl")]
        if args.world and world not in args.world:
            continue
        when = inputs_path.stat().st_mtime
        for row in read_jsonl(inputs_path):
            if wanted is not None and row["id"] not in wanted:
                continue
            known = newest.get(row["id"])
            if known is None or known[0] < when:
                newest[row["id"]] = (when, world, inputs_path, row)
    for world in sorted({v[1] for v in newest.values()}):
        picked = [v for v in newest.values() if v[1] == world]
        inputs_path = max(picked, key=lambda v: v[0])[2]
        rows = [v[3] for v in sorted(picked, key=lambda v: v[3]["id"])]
        described = json.loads((inputs_path.parent / f"world-{world}.json").read_text(encoding="utf-8"))
        folder = args.out / world
        folder.mkdir(parents=True, exist_ok=True)
        for number, batch in enumerate(batches(rows, args.batch, args.bytes), 1):
            shared = shared_docs(batch)
            pages = [sample_page(row, index, shared) for index, row in enumerate(batch, 1)]
            (folder / f"batch-{number}.md").write_text(
                f"# {world} 第 {number} 批：{len(batch)} 条\n\n" + "\n".join(pages), encoding="utf-8")
            (folder / f"batch-{number}.ids").write_text("\n".join(r["id"] for r in batch) + "\n", encoding="utf-8")
            (folder / f"batch-{number}.world.md").write_text(world_page(world, described, shared), encoding="utf-8")
            written.append({"world": world, "batch": number, "rows": len(batch)})
    print(json.dumps({"batches": len(written), "rows": sum(b["rows"] for b in written),
                      "worlds": sorted({b["world"] for b in written})}, ensure_ascii=False))


if __name__ == "__main__":
    main()
