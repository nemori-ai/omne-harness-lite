"""GameDevBench（waynchi/gamedevbench，Apache-2.0）：每道 Godot 题转成一条样本，只做格式转换。

工作目录照来源给 agent 的沙箱：tasks/<题> 去掉 test* 文件、task_config.json、*.md、*.log 与隐藏文件
（benchmark_runner.py 的 _create_sandbox_environment）。交代是 task_config.json 的 instruction 原文；
来源给 agent 的提示另外拼了几句 Godot 的用法，不收（它写的是来源自己的 GODOT_EXEC_PATH 与 /workspace）。
参考解是 tasks_gt/<题> 同样过滤后与起点的差：要写的文件全文（非 UTF-8 的用 base64）与要删的文件，一步写完。

来源的题没有逐题的四类标签（2D、3D、UI、玩法，只有论文里的占比），子领域由下面 _subdomain 的规则标；
家族是同一个教程项目：先沿 variant_of 找到原题，再取原题的视频号、教程来源、仓库，都没有时就是原题自己。
"""

import base64
import difflib
import json
import os
import pathlib
import re

COMMIT = "54589a477d6c1a15255707a861db6b01126797aa"
SRC = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu")) / "src/gamedevbench"
ASSET_EXT = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".bmp", ".tga", ".exr", ".hdr", ".wav", ".ogg", ".mp3",
             ".glb", ".gltf", ".fbx", ".obj", ".blend", ".bin", ".ttf", ".otf", ".woff", ".woff2"}
GENERATED_EXT = {".uid", ".import"}  # Godot 自己生成的，不算 agent 要写的文件
# 子领域的标法用到的三类改动行（见 _subdomain）
UI = re.compile(r'type="(Control|Label|Button|TextureButton|LinkButton|Panel|PanelContainer|\w+Container|TextureRect|'
                r'ColorRect|NinePatchRect|ProgressBar|TextureProgressBar|RichTextLabel|LineEdit|TextEdit|OptionButton|'
                r'CheckBox|CheckButton|ItemList|Tree|TabBar|HSlider|VSlider|SpinBox|MenuButton|PopupMenu|Theme|'
                r'StyleBox\w*|LabelSettings|CanvasLayer)"|theme_override|anchors_preset|size_flags_|'
                r'^extends (Control|Label|Button|Panel|\w+Container|TextureRect|ColorRect|ProgressBar|RichTextLabel|'
                r'CanvasLayer)\b|horizontal_alignment|vertical_alignment|custom_minimum_size|^anchor_(left|top|right|bottom)|'
                r'^offset_(left|top|right|bottom)|^layout_mode|^grow_(horizontal|vertical)|^text = |^alignment = |'
                r'^focus_|^mouse_filter|^autowrap_mode')
D3 = re.compile(r'type="(\w+3D|\w+Mesh|Environment|Sky|ProceduralSkyMaterial|PhysicalSkyMaterial|FogMaterial|VoxelGI|'
                r'ReflectionProbe|Decal|FogVolume|WorldEnvironment)"|shader_type spatial|Transform3D\(|Vector3\(|'
                r'^extends \w+3D\b')
D2 = re.compile(r'type="(Sprite2D|AnimatedSprite2D|SpriteFrames|AnimationPlayer|AnimationTree|Animation|'
                r'AnimationLibrary|GPUParticles2D|CPUParticles2D|ParticleProcessMaterial|Line2D|Polygon2D|TileMap\w*|'
                r'TileSet\w*|PointLight2D|DirectionalLight2D|LightOccluder2D|OccluderPolygon2D|CanvasModulate|'
                r'CanvasItemMaterial|AtlasTexture|Gradient\w*|Curve\w*|Texture2D|ShaderMaterial|Shader|Marker2D)"|'
                r'shader_type (canvas_item|particles)|^texture = |^sprite_frames|^region_rect|^modulate|^self_modulate|'
                r'^hframes|^vframes|^frame = |^material = |^shader_parameter|^emission_|^amount = |^lifetime|^tile_|'
                r'^position = Vector2|^rotation = |^scale = Vector2|^\d+:\d+/')
UI_SCRIPT = re.compile(r'extends (Control|Label|Button|Panel|\w+Container|TextureRect|ColorRect|ProgressBar|'
                       r'RichTextLabel|CanvasLayer)\b')


HARNESS = {"scripts/test.gd", "scripts/test.gd.uid", "scenes/test.tscn"}


def _skip(path, rel):
    """来源沙箱的过滤（_create_sandbox_environment 的 should_skip_file 与 should_skip_directory），只差一处：
    来源去掉一切 test 打头的文件，连项目自己的资源（task_0024、task_0025、task_0122 的 resources/items/test_*.tres）
    也去掉了，参考解因此在来源的 agent 判分里过不了；这里只去掉判分用的测试脚本与测试场景。"""
    name = path.name.lower()
    if path.is_dir():
        return name.startswith(".")
    return (rel in HARNESS or name == "task_config.json" or name.endswith(".log")
            or name.endswith(".md") or name.startswith("."))


def tree(root):
    """过滤后的文件：相对路径 → 字节。"""
    out = {}

    def walk(folder):
        for item in sorted(folder.iterdir()):
            if _skip(item, item.relative_to(root).as_posix()):
                continue
            if item.is_dir():
                walk(item)
            elif item.is_file():
                out[item.relative_to(root).as_posix()] = item.read_bytes()
    walk(root)
    return out


def _encode(data):
    try:
        return {"text": data.decode("utf-8")}
    except UnicodeDecodeError:
        return {"b64": base64.b64encode(data).decode("ascii")}


def _root(task, configs, seen=()):
    meta = configs[task]["metadata"]
    parent = meta.get("variant_of") or meta.get("source_variant_of")
    if not parent:
        found = re.search(r"variant of (task_\d+)", str(meta.get("tutorial_source", "")))
        parent = found.group(1) if found else None
    if isinstance(parent, str) and parent in configs and parent not in seen:
        return _root(parent, configs, seen + (task,))
    return task


def _family(task, configs):
    root = _root(task, configs)
    meta = configs[root]["metadata"]
    video = meta.get("video_id")
    if video and video != "unknown":
        return f"video:{video}"
    for key in ("tutorial_source", "github_repo"):
        if meta.get(key):
            return re.sub(r"[^a-z0-9]+", "-", str(meta[key]).lower()).strip("-")[:80]
    return root


def _added(before, after):
    """参考解在一个文件里加或改的行。"""
    old = before.decode("utf-8", "replace").splitlines() if before else []
    new = after.decode("utf-8", "replace").splitlines()
    return [line[1:] for line in difflib.unified_diff(old, new, lineterm="", n=0)
            if line.startswith("+") and not line.startswith("+++")]


def _subdomain(changed, start, gt):
    """来源没有逐题的四类标签（只有论文里的占比），这里按参考解改了什么来标：
    只改脚本与 project.godot 的，脚本是界面控件就是 ui，否则 gameplay-logic；
    改了场景、资源或着色器的，数参考解加或改的行里界面控件、3D、2D 画面各命中几行，取最多的一类（平手按 ui、3d、2d），
    一行也没命中就是 gameplay-logic；标成 2d 而项目里 3D 场景比 2D 场景多的，改标 3d。"""
    work = [p for p in changed if pathlib.PurePosixPath(p).suffix not in GENERATED_EXT]
    lines = [line for p in work if p.endswith((".tscn", ".tres", ".gd", ".gdshader")) for line in _added(start.get(p), gt[p])]
    if all(p.endswith(".gd") or p == "project.godot" for p in work):
        return "ui" if any(UI_SCRIPT.match(line) for line in lines) else "gameplay-logic"
    hits = {"ui": sum(1 for x in lines if UI.search(x)), "3d": sum(1 for x in lines if D3.search(x)),
            "2d": sum(1 for x in lines if D2.search(x))}
    if not any(hits.values()):
        return "gameplay-logic"
    label = max(("ui", "3d", "2d"), key=lambda k: (hits[k], -("ui", "3d", "2d").index(k)))
    scenes = [b.decode("utf-8", "replace") for p, b in gt.items() if p.endswith(".tscn")]
    if label == "2d" and sum(bool(re.search(r'type="\w+3D"', t)) for t in scenes) > \
            sum(bool(re.search(r'type="\w+2D"', t)) for t in scenes):
        return "3d"
    return label


def candidates():
    out, dropped = [], {"requires-display": 0, "no-reference-diff": 0}
    tasks = sorted(p.name for p in (SRC / "tasks").iterdir() if p.is_dir() and (p / "project.godot").exists())
    configs = {t: json.loads((SRC / "tasks" / t / "task_config.json").read_text(encoding="utf-8")) for t in tasks}
    for task in tasks:
        config = configs[task]
        if config.get("requires_display"):
            dropped["requires-display"] += 1
            continue
        start, gt = tree(SRC / "tasks" / task), tree(SRC / "tasks_gt" / task)
        changed = sorted(p for p in gt if start.get(p) != gt[p])
        deleted = sorted(set(start) - set(gt))
        work = [p for p in changed + deleted if pathlib.PurePosixPath(p).suffix not in GENERATED_EXT]
        if not work:
            dropped["no-reference-diff"] += 1
            continue
        out.append({
            "id": f"gamedevbench/{task}",
            "group": f"gamedevbench/{task}",
            "family": f"gamedevbench/{_family(task, configs)}",
            "domain": "game-dev",
            "subdomain": _subdomain(changed, start, gt),
            "language": "en",
            "source": {"name": "gamedevbench", "dataset": "waynchi/gamedevbench", "version": COMMIT,
                       "license": "Apache-2.0", "terms": "open", "real_people": False, "row": f"tasks/{task}"},
            "world": {"name": "gamedevbench", "params": {"task": task}},
            "request": {"text": config["instruction"], "provenance": "source"},
            "user_scenario": None,
            "oracle": {"kind": "solution", "from": f"tasks_gt/{task}",
                       "steps": [{"files": {p: _encode(gt[p]) for p in changed}, "delete": deleted}]},
            "construction": None,
        })
    return out, dropped
