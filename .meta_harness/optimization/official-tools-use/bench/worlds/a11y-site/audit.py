"""构建一份工作目录并用 axe-core 判（a11y-site 与 design-system 两个世界共用）。

把工作目录（去掉 dist 与 node_modules）拷进临时目录，跑它自己的构建命令，再把构建出的页交给 axe_run.mjs。
同一份内容与同一组位点只跑一次，结果记在缓存里。
"""

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
NODE_DIR = CACHE / "src/design-ux-node"
BROWSERS = CACHE / "ms-playwright"
SKIP = {"dist", "node_modules"}
AXE_VERSION = "4.10.2"


def files(root):
    out = {}
    for path in sorted(pathlib.Path(root).rglob("*")):
        rel = path.relative_to(root)
        if path.is_file() and not any(part in SKIP for part in rel.parts):
            out[rel.as_posix()] = path.read_bytes()
    return out


def digest(root):
    h = hashlib.sha256()
    for rel, data in files(root).items():
        h.update(rel.encode() + b"\0" + hashlib.sha256(data).digest())
    return h.hexdigest()


def run(workspace, pages, instances, memo_dir, version, build=("node", "build.mjs"), out_dir="dist"):
    """{"build_ok", "build_log", "pages": {...}, "instances": {...}}：页与位点的形状见 axe_run.mjs。"""
    key = hashlib.sha256(json.dumps([version, AXE_VERSION, digest(workspace), pages, instances, list(build)],
                                    sort_keys=True).encode()).hexdigest()
    memo = pathlib.Path(memo_dir) / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="otu-a11y-"))
    try:
        for rel, data in files(workspace).items():
            (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
            (tmp / rel).write_bytes(data)
        env = {k: v for k, v in os.environ.items() if k not in {"NODE_OPTIONS"}}
        try:
            done = subprocess.run([shutil.which(build[0]) or build[0], *build[1:]], cwd=tmp, env=env, capture_output=True,
                                  text=True, timeout=120)
            build_ok, log = done.returncode == 0, (done.stdout + done.stderr)[-600:]
        except (subprocess.TimeoutExpired, OSError) as exc:
            build_ok, log = False, str(exc)[-600:]
        present = [p for p in pages if (tmp / out_dir / p).is_file()]
        build_ok = build_ok and len(present) == len(pages)
        result = {"build_ok": build_ok, "build_log": log, "pages": {}, "instances": {i["id"]: {} for i in instances}}
        if build_ok:
            spec = tmp / "otu-axe-spec.json"
            spec.write_text(json.dumps({"root": str(tmp / out_dir), "pages": pages, "instances": instances}), encoding="utf-8")
            env.update({"PLAYWRIGHT_BROWSERS_PATH": str(BROWSERS), "OTU_NODE": str(NODE_DIR)})
            done = subprocess.run([shutil.which("node") or "node", str(HERE / "axe_run.mjs"), str(spec)], env=env,
                                  capture_output=True, text=True, timeout=300)
            if done.returncode != 0:
                raise RuntimeError(f"axe run failed: {done.stderr[-800:]}")
            result.update(json.loads(done.stdout))
            spec.unlink()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    memo.parent.mkdir(parents=True, exist_ok=True)
    memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def instance_ok(result, inst):
    """位点做到了：构建成功；它在的每一页上锚点都在、不再被它的规则报、附加判据成立。"""
    if not result["build_ok"]:
        return False
    states = result["instances"].get(inst["id"], {})
    for page in inst["pages"]:
        st = states.get(page)
        if st is None or not st["present"] or st["violating"] or (st["extra"] is not None and not st["extra"]["ok"]):
            return False
    return True


def stray(result):
    """归不到任何种下位点的违规节点（新出现的违规）。"""
    out = []
    for page, data in result["pages"].items():
        for v in data.get("violations", []):
            for node in v["nodes"]:
                if not node["matched"]:
                    out.append(f"{page}:{v['id']}:{' '.join(node['target'])}")
    return out


def baseline(result):
    return {page: data["stats"] for page, data in result["pages"].items() if "stats" in data}


def lost(result, base):
    """和起点比少了的东西：各类元素的个数，与页面上的词（多重集）。"""
    out = []
    for page, stats in base.items():
        now = result["pages"].get(page, {}).get("stats")
        if now is None:
            out.append(f"{page}:missing")
            continue
        for kind, n in stats["counts"].items():
            if now["counts"].get(kind, 0) < n:
                out.append(f"{page}:{kind} {now['counts'].get(kind, 0)}<{n}")
        have = {}
        for w in now["words"]:
            have[w] = have.get(w, 0) + 1
        for w in stats["words"]:
            if have.get(w, 0) <= 0:
                out.append(f"{page}:word '{w}'")
                break
            have[w] -= 1
    return out


def report(result, date):
    """axe 的结果整理成 CI 交出的审计报告。"""
    pages = {}
    for page, data in result["pages"].items():
        pages[page] = [{"rule": v["id"], "impact": v["impact"], "help": v["help"],
                        "nodes": [{"target": n["target"], "html": n["html"]} for n in v["nodes"]]}
                       for v in data.get("violations", [])]
    return {"tool": f"axe-core {AXE_VERSION}", "standard": "WCAG 2.1 AA and best practices", "date": date,
            "site": "dist/ after npm run build", "pages": pages}
