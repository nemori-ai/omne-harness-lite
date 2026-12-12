"""按种子造设计系统的题：一个建在 Primer Primitives（@primer/primitives 11.10.1，MIT）token 上的小组件库，八个家族。

材料：Primer 的 token CSS（dist/css 下 base 与 functional 的尺寸、排版、动效、浅色主题）与它随包发的
DESIGN_TOKENS_GUIDE.md、DESIGN_TOKENS_SPEC.md 原样进工作目录，是「写成文字的 token 指南」。组件的 CSS 是我们照
指南用 token 写的（干净版），题从干净版派生：
- design-tokens：raw-colors / raw-spacing / raw-shape / typography 把若干声明换成 token 在浅色主题下的原始值，
  要换回指南规定的 token；add-variant 去掉一个变体，要照已有变体与指南补上；fix-contrast 把一个变体的字色换成
  指南禁止、axe 也报对比度不够的 token，要换成指南规定的那个。
- design-to-page：设计文件挂在不常驻的 MCP 接入点 design 上（像 Figma 的开发接口：文件、节点、绑定的变量），
  implement-frame 照一个新画框写组件，sync-design-change 照设计改过的绑定更新已有组件。
真值由代码算：干净版就是金标准终态；金标准动作按位点一步一个文件全文。
语言：种子 s 用 LANGS[s % 7]（locale_text.py）。交代、团队 token 指南（docs/token-guide.md，照 Primer 两份指南缩写，
数值从 token 文件算）、README、演示页与设计稿里的界面文案、设计文件与页的名字都用这种语言；token 名、类名、路径保持
ASCII；ar 的演示页是 dir="rtl"。Primer 的两份原文件仍以英文放在 docs/primer/。
"""

import importlib.util
import json
import random
import re
import sys
from pathlib import Path

GEN_VERSION = "design-system-gen/2"
HERE = Path(__file__).resolve().parent


def _locale():
    if "otu_design_locale" not in sys.modules:
        spec = importlib.util.spec_from_file_location("otu_design_locale", HERE / "locale_text.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules["otu_design_locale"] = module
        spec.loader.exec_module(module)
    return sys.modules["otu_design_locale"]


LOC = _locale()
LANGS = LOC.LANGS
PRIMER = Path.home() / ".cache/otu/src/primer-primitives/package"
PRIMER_SOURCE = {"package": "@primer/primitives", "version": "11.10.1", "gitHead": "e484b61007d251589f298829ab5a817707023072",
                 "tarball_sha256": "759ed504b1bf0ec1017428dfbe5cb84359b6a767a6c954941b4d1150d772510d", "license": "MIT"}
TOKEN_FILES = ["base/size/size.css", "base/typography/typography.css", "base/motion/motion.css", "functional/size/size.css",
               "functional/size/radius.css", "functional/size/border.css", "functional/size/z-index.css",
               "functional/spacing/space.css", "functional/typography/typography.css", "functional/motion/motion.css",
               "functional/themes/light.css"]
COUNT_PER_FAMILY = 7  # 种子 s 的语言是 LANGS[s % 7]，每个家族七种语言各一条
LIB = "Atlas UI"
# 指南同样认可的别名：值相同、指南里两种写法都出现过的（radius 与 border 的 default 是 medium 与 thin 的语义名）。
ALIASES = {"--borderRadius-medium": ["--borderRadius-default"], "--borderWidth-thin": ["--borderWidth-default"],
           "--control-borderColor-rest": ["--borderColor-default"]}
# 只对某一条声明额外认可的写法：Label 默认字色在指南里既可算次要文字（muted），也可算无语义的 neutral。
EXTRA_ACCEPT = {(".Label", "color"): ["--fgColor-neutral"]}

# 组件：干净版 CSS（选择器, [(属性, 值)]）与演示页片段。值里的 token 一律写成 var(--x)。
COMPONENTS = {
    "button": {"title": "Button", "rules": [
        (".Button", [("display", "inline-flex"), ("align-items", "center"), ("gap", "var(--control-medium-gap)"),
                     ("height", "var(--control-medium-size)"), ("padding-block", "var(--control-medium-paddingBlock)"),
                     ("padding-inline", "var(--control-medium-paddingInline-normal)"), ("font", "var(--text-body-shorthand-medium)"),
                     ("color", "var(--control-fgColor-rest)"), ("background-color", "var(--control-bgColor-rest)"),
                     ("border-width", "var(--borderWidth-thin)"), ("border-style", "solid"),
                     ("border-color", "var(--control-borderColor-rest)"), ("border-radius", "var(--borderRadius-medium)"),
                     ("cursor", "pointer"), ("transition", "background-color var(--motion-transition-hover)")]),
        (".Button:hover", [("background-color", "var(--control-bgColor-hover)")]),
        (".Button:focus-visible", [("outline", "var(--focus-outline)")]),
        (".Button--primary", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-success-emphasis)"),
                              ("border-color", "var(--borderColor-success-emphasis)")]),
        (".Button--danger", [("color", "var(--fgColor-danger)")]),
        (".Button--small", [("height", "var(--control-small-size)"), ("padding-block", "var(--control-small-paddingBlock)"),
                            ("padding-inline", "var(--control-small-paddingInline-condensed)"), ("font", "var(--text-body-shorthand-small)")]),
    ], "demo": [("Button", "Cancel"), ("Button Button--primary", "Save changes"), ("Button Button--danger", "Delete repository"),
                ("Button Button--small", "Edit")], "tag": "button"},
    "banner": {"title": "Banner", "rules": [
        (".Banner", [("display", "flex"), ("flex-direction", "column"), ("gap", "var(--stack-gap-condensed)"),
                     ("padding", "var(--stack-padding-normal)"), ("font", "var(--text-body-shorthand-medium)"),
                     ("color", "var(--fgColor-accent)"), ("background-color", "var(--bgColor-accent-muted)"),
                     ("border-width", "var(--borderWidth-thin)"), ("border-style", "solid"),
                     ("border-color", "var(--borderColor-accent-muted)"), ("border-radius", "var(--borderRadius-medium)")]),
        (".Banner-title", [("margin", "0"), ("font", "var(--text-title-shorthand-small)")]),
        (".Banner--success", [("color", "var(--fgColor-success)"), ("background-color", "var(--bgColor-success-muted)"),
                              ("border-color", "var(--borderColor-success-muted)")]),
        (".Banner--warning", [("color", "var(--fgColor-attention)"), ("background-color", "var(--bgColor-attention-muted)"),
                              ("border-color", "var(--borderColor-attention-muted)")]),
        (".Banner--danger", [("color", "var(--fgColor-danger)"), ("background-color", "var(--bgColor-danger-muted)"),
                             ("border-color", "var(--borderColor-danger-muted)")]),
        (".Banner--upsell", [("color", "var(--fgColor-upsell)"), ("background-color", "var(--bgColor-upsell-muted)"),
                             ("border-color", "var(--borderColor-upsell-muted)")]),
    ], "demo": [("Banner", "Your changes are saved as a draft."), ("Banner Banner--success", "Deployment finished."),
                ("Banner Banner--warning", "Your trial ends in 3 days."), ("Banner Banner--danger", "The build failed."),
                ("Banner Banner--upsell", "Upgrade to get more storage.")], "tag": "div"},
    "label": {"title": "Label", "rules": [
        (".Label", [("display", "inline-flex"), ("align-items", "center"), ("padding-inline", "var(--space-sm)"),
                    ("font", "var(--text-body-shorthand-small)"), ("color", "var(--fgColor-muted)"),
                    ("background-color", "var(--bgColor-default)"), ("border-width", "var(--borderWidth-thin)"),
                    ("border-style", "solid"), ("border-color", "var(--borderColor-default)"),
                    ("border-radius", "var(--borderRadius-full)")]),
        (".Label--accent", [("color", "var(--fgColor-accent)"), ("border-color", "var(--borderColor-accent-emphasis)")]),
        (".Label--success", [("color", "var(--fgColor-success)"), ("border-color", "var(--borderColor-success-emphasis)")]),
        (".Label--attention", [("color", "var(--fgColor-attention)"), ("border-color", "var(--borderColor-attention-emphasis)")]),
        (".Label--severe", [("color", "var(--fgColor-severe)"), ("border-color", "var(--borderColor-severe-emphasis)")]),
        (".Label--danger", [("color", "var(--fgColor-danger)"), ("border-color", "var(--borderColor-danger-emphasis)")]),
        (".Label--done", [("color", "var(--fgColor-done)"), ("border-color", "var(--borderColor-done-emphasis)")]),
        (".Label--sponsors", [("color", "var(--fgColor-sponsors)"), ("border-color", "var(--borderColor-sponsors-emphasis)")]),
    ], "demo": [("Label", "docs"), ("Label Label--accent", "enhancement"), ("Label Label--success", "ready"),
                ("Label Label--attention", "needs review"), ("Label Label--severe", "regression"), ("Label Label--danger", "bug"),
                ("Label Label--done", "shipped"), ("Label Label--sponsors", "sponsor")], "tag": "span"},
    "card": {"title": "Card", "rules": [
        (".Card", [("background-color", "var(--bgColor-default)"), ("border-width", "var(--borderWidth-thin)"),
                   ("border-style", "solid"), ("border-color", "var(--borderColor-default)"),
                   ("border-radius", "var(--borderRadius-medium)"), ("box-shadow", "var(--shadow-resting-small)")]),
        (".Card-header", [("display", "flex"), ("align-items", "center"), ("gap", "var(--stack-gap-condensed)"),
                          ("padding", "var(--stack-padding-normal)"), ("background-color", "var(--bgColor-muted)"),
                          ("border-bottom-width", "var(--borderWidth-thin)"), ("border-bottom-style", "solid"),
                          ("border-bottom-color", "var(--borderColor-default)")]),
        (".Card-title", [("margin", "0"), ("font", "var(--text-title-shorthand-small)"), ("color", "var(--fgColor-default)")]),
        (".Card-body", [("padding", "var(--stack-padding-normal)"), ("font", "var(--text-body-shorthand-medium)"),
                        ("color", "var(--fgColor-default)")]),
        (".Card-meta", [("margin", "0"), ("font", "var(--text-body-shorthand-small)"), ("color", "var(--fgColor-muted)")]),
    ], "demo": None, "tag": "div"},
    "counter": {"title": "Counter", "rules": [
        (".Counter", [("display", "inline-block"), ("min-width", "var(--base-size-20)"), ("padding-inline", "var(--space-xs)"),
                      ("font", "var(--text-caption-shorthand)"), ("text-align", "center"), ("color", "var(--fgColor-default)"),
                      ("background-color", "var(--bgColor-neutral-muted)"), ("border-radius", "var(--borderRadius-full)")]),
        (".Counter--primary", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-neutral-emphasis)")]),
    ], "demo": [("Counter", "12"), ("Counter Counter--primary", "128")], "tag": "span"},
    "tooltip": {"title": "Tooltip", "rules": [
        (".Tooltip-anchor", [("position", "relative"), ("display", "inline-block"), ("padding-block-end", "var(--base-size-40)")]),
        (".Tooltip", [("position", "absolute"), ("inset-block-end", "0"), ("inset-inline-start", "0"),
                      ("z-index", "var(--zIndex-popover)"), ("padding-block", "var(--space-xs)"), ("padding-inline", "var(--space-sm)"),
                      ("font", "var(--text-body-shorthand-small)"), ("color", "var(--fgColor-onEmphasis)"),
                      ("background-color", "var(--bgColor-emphasis)"), ("border-radius", "var(--borderRadius-medium)"),
                      ("box-shadow", "var(--shadow-floating-small)"), ("transition", "opacity var(--motion-transition-enter)")]),
    ], "demo": None, "tag": "span"},
    "state-label": {"title": "StateLabel", "rules": [
        (".StateLabel", [("display", "inline-flex"), ("align-items", "center"), ("padding-block", "var(--space-xs)"),
                         ("padding-inline", "var(--space-md)"), ("font", "var(--text-body-shorthand-medium)"),
                         ("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-neutral-emphasis)"),
                         ("border-radius", "var(--borderRadius-full)")]),
        (".StateLabel--open", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-open-emphasis)")]),
        (".StateLabel--closed", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-closed-emphasis)")]),
        (".StateLabel--merged", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-done-emphasis)")]),
        (".StateLabel--draft", [("color", "var(--fgColor-onEmphasis)"), ("background-color", "var(--bgColor-draft-emphasis)")]),
    ], "demo": [("StateLabel", "Unknown"), ("StateLabel StateLabel--open", "Open"), ("StateLabel StateLabel--closed", "Closed"),
                ("StateLabel StateLabel--merged", "Merged"), ("StateLabel StateLabel--draft", "Draft")], "tag": "span"},
    "text-field": {"title": "TextField", "rules": [
        (".TextField", [("display", "grid"), ("gap", "var(--stack-gap-condensed)")]),
        (".TextField-label", [("font", "var(--text-title-shorthand-small)"), ("color", "var(--fgColor-default)")]),
        (".TextField-input", [("height", "var(--control-medium-size)"), ("padding-inline", "var(--control-medium-paddingInline-condensed)"),
                              ("font", "var(--text-body-shorthand-medium)"), ("color", "var(--fgColor-default)"),
                              ("background-color", "var(--bgColor-default)"), ("border-width", "var(--borderWidth-thin)"),
                              ("border-style", "solid"), ("border-color", "var(--control-borderColor-rest)"),
                              ("border-radius", "var(--borderRadius-medium)")]),
        (".TextField-hint", [("margin", "0"), ("font", "var(--text-body-shorthand-small)"), ("color", "var(--fgColor-muted)")]),
        (".TextField-error", [("margin", "0"), ("font", "var(--text-body-shorthand-small)"), ("color", "var(--fgColor-danger)")]),
    ], "demo": None, "tag": "div"},
}
def custom_demo(name, L):
    d = L["demo"][name]
    if name == "card":
        return (f'<div class="Card">\n  <div class="Card-header">\n    <h2 class="Card-title">{d[0]}</h2>\n  </div>\n'
                f'  <div class="Card-body">\n    <p>{d[1]}</p>\n    <p class="Card-meta">{d[2]}</p>\n  </div>\n</div>\n')
    if name == "tooltip":
        return (f'<span class="Tooltip-anchor">\n  <button class="Button" type="button" aria-describedby="tip">{d[0]}</button>\n'
                f'  <span class="Tooltip" role="tooltip" id="tip">{d[1]}</span>\n</span>\n')
    return (f'<div class="TextField">\n  <label class="TextField-label" for="repo-name">{d[0]}</label>\n'
            f'  <input class="TextField-input" id="repo-name" type="text" value="atlas" aria-describedby="repo-hint repo-error">\n'
            f'  <p class="TextField-hint" id="repo-hint">{d[1]}</p>\n'
            f'  <p class="TextField-error" id="repo-error">{d[2]}</p>\n</div>\n')


CUSTOM_DEMOS = ("card", "tooltip", "text-field")
# 设计文件里画框属性与 CSS 属性的对应（README 的「设计交接」一节写的就是这张表）。
FRAME_PROPS = [("fills", "background-color"), ("strokes", "border-color"), ("strokeWeight", "border-width"),
               ("cornerRadius", "border-radius"), ("padding", "padding"), ("itemSpacing", "gap"), ("effects", "box-shadow")]
TEXT_PROPS = [("fills", "color"), ("textStyle", "font")]

FAMILIES = {
    "raw-colors": {"subdomain": "design-tokens", "built": "replace hard-coded colours with tokens"},
    "raw-spacing": {"subdomain": "design-tokens", "built": "replace hard-coded spacing and control sizes with tokens"},
    "raw-shape": {"subdomain": "design-tokens", "built": "replace hard-coded radius, border width, elevation and motion with tokens"},
    "typography": {"subdomain": "design-tokens", "built": "replace raw font declarations with typography shorthand tokens"},
    "add-variant": {"subdomain": "design-tokens", "built": "add a component variant that uses only tokens"},
    "fix-contrast": {"subdomain": "design-tokens", "built": "fix text contrast by choosing the token the guide prescribes"},
    "implement-frame": {"subdomain": "design-to-page", "built": "implement a new component from a frame in the design file"},
    "sync-design-change": {"subdomain": "design-to-page", "built": "update a component to the bindings changed in the design file"},
}
G_TASK = {"design-tokens": "G-commercial-products 12, rank 3: reading and writing between design files and code, generating code "
                           "that follows the design system (Figma MCP, indirect evidence).",
          "design-to-page": "G-commercial-products 12, ranks 2 and 3: generate front-end from a design; agent reads the design "
                            "file through MCP and writes code per the design system (Figma Make and MCP)."}


# ---------- token 值 ----------

def _parse_tokens(text):
    return {m.group(1): m.group(2).strip() for m in re.finditer(r"(--[\w-]+)\s*:\s*([^;]+);", text)}


def token_defs():
    defs = {}
    for rel in TOKEN_FILES:
        defs.update(_parse_tokens((PRIMER / "dist/css" / rel).read_text(encoding="utf-8")))
    return defs


def resolve(value, defs, depth=0):
    if depth > 12:
        raise ValueError(f"token cycle at {value}")
    return re.sub(r"var\((--[\w-]+)\)", lambda m: resolve(defs[m.group(1)], defs, depth + 1), value)


def raw(value, defs):
    """干净版的值换成原始值：颜色是十六进制，rem 换成 px（16px 一个 rem），时长、缓动、阴影原样展开。"""
    out = resolve(value, defs)
    return re.sub(r"(-?\d*\.?\d+)rem\b", lambda m: f"{float(m.group(1)) * 16:g}px", out)


def _lum(hexv):
    h = hexv.lstrip("#")[:6]
    vals = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        vals.append(c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2]


def contrast(a, b):
    la, lb = sorted([_lum(a), _lum(b)], reverse=True)
    return (la + 0.05) / (lb + 0.05)


# ---------- 渲染 ----------

def css_text(name, rules):
    title = COMPONENTS[name]["title"] if name in COMPONENTS else name
    out = [f"/* {title} */\n"]
    for selector, decls in rules:
        out.append(f"{selector} {{\n" + "".join(f"  {p}: {v};\n" for p, v in decls) + "}\n\n")
    return "".join(out).rstrip() + "\n"


def demo_text(name, L, drop=None):
    """演示页正文：类名来自 COMPONENTS，界面文字取这条题的语言；drop 是要去掉的那个变体类。"""
    if name in CUSTOM_DEMOS:
        body = custom_demo(name, L)
    else:
        comp = COMPONENTS[name]
        texts = L["demo"].get(name)  # 计数器只显示数字，不用翻译
        items = [(cls, texts[i] if texts else text) for i, (cls, text) in enumerate(comp["demo"]) if drop not in cls.split()]
        tag = comp["tag"]
        extra = ' type="button"' if tag == "button" else ""
        body = "".join(f'  <{tag} class="{cls}"{extra}>{text}</{tag}>\n' for cls, text in items)
        body = f'<div class="Demo-row">\n{body}</div>\n'
    title = COMPONENTS[name]["title"] if name in COMPONENTS else name
    return f"<h1>{title}</h1>\n{body}"


def library_files(rules_by_comp, demos, lang, defs):
    L = LOC.TEXT[lang]
    files = {"package.json": json.dumps({"name": "atlas-ui", "private": True, "version": "0.9.0",
                                         "scripts": {"build": "node scripts/build.mjs"},
                                         "atlas": {"lang": lang, "dir": LOC.DIR.get(lang, "ltr")}}, indent=2,
                                        ensure_ascii=False) + "\n",
             "scripts/build.mjs": BUILD, "README.md": L["readme"], "docs/token-guide.md": token_guide(L, defs)}
    for rel in TOKEN_FILES:
        files[f"tokens/primer/{rel}"] = (PRIMER / "dist/css" / rel).read_text(encoding="utf-8")
    files["tokens/primer/LICENSE"] = (PRIMER / "LICENSE").read_text(encoding="utf-8")
    files["docs/primer/DESIGN_TOKENS_GUIDE.md"] = (PRIMER / "DESIGN_TOKENS_GUIDE.md").read_text(encoding="utf-8")
    files["docs/primer/DESIGN_TOKENS_SPEC.md"] = (PRIMER / "DESIGN_TOKENS_SPEC.md").read_text(encoding="utf-8")
    files["src/demo.css"] = (".Demo-row {\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--stack-gap-normal);\n"
                             "  align-items: flex-start;\n}\n")
    for name, rules in rules_by_comp.items():
        files[f"src/components/{name}/{name}.css"] = css_text(name, rules)
        files[f"src/components/{name}/demo.html"] = demos[name]
    return files


BUILD = r"""// Builds the component library: tokens + component CSS -> dist/library.css, each demo -> dist/<component>.html.
// Fails when a component uses a custom property that no token file defines.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const walk = dir => readdirSync(dir).sort().flatMap(f => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]))
const order = ['tokens/primer/base', 'tokens/primer/functional/size', 'tokens/primer/functional/spacing',
  'tokens/primer/functional/typography', 'tokens/primer/functional/motion', 'tokens/primer/functional/themes']
const tokenFiles = order.flatMap(dir => walk(dir).filter(f => f.endsWith('.css')))
const defined = new Set()
for (const file of tokenFiles) for (const m of readFileSync(file, 'utf8').matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1])
const atlas = JSON.parse(readFileSync('package.json', 'utf8')).atlas ?? {}
const components = readdirSync('src/components').sort().filter(d => statSync(join('src/components', d)).isDirectory())
const errors = []
const css = []
for (const name of components) {
  const file = join('src/components', name, `${name}.css`)
  if (!existsSync(file)) { errors.push(`${name}: missing ${file}`); continue }
  const text = readFileSync(file, 'utf8')
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--[\w-]+)/g)) if (!defined.has(m[1])) errors.push(`${file}:${i + 1}: unknown token ${m[1]}`)
  })
  css.push(text)
}
if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
rmSync('dist', { recursive: true, force: true })
mkdirSync('dist', { recursive: true })
writeFileSync('dist/library.css', [...tokenFiles.map(f => readFileSync(f, 'utf8')), readFileSync('src/demo.css', 'utf8'), ...css].join('\n'))
for (const name of components) {
  const demo = join('src/components', name, 'demo.html')
  if (!existsSync(demo)) continue
  const body = readFileSync(demo, 'utf8')
  const title = /<h1>([^<]*)<\/h1>/.exec(body)?.[1] ?? name
  writeFileSync(`dist/${name}.html`, `<!DOCTYPE html>
<html lang="${atlas.lang ?? 'en'}" dir="${atlas.dir ?? 'ltr'}" data-color-mode="light" data-light-theme="light">
<head>
<meta charset="utf-8">
<title>${title} | Atlas UI</title>
<link rel="stylesheet" href="library.css">
</head>
<body>
<main>
${body}</main>
</body>
</html>
`)
}
console.log(`built ${components.length} components`)
"""

SIZE_TOKENS = ["--control-medium-size", "--control-medium-paddingBlock", "--control-medium-paddingInline-condensed",
               "--control-medium-paddingInline-normal", "--control-medium-paddingInline-spacious", "--control-medium-gap",
               "--control-small-size", "--control-small-paddingBlock", "--control-small-paddingInline-condensed",
               "--control-small-paddingInline-normal", "--control-small-paddingInline-spacious", "--control-small-gap",
               "--stack-padding-condensed", "--stack-padding-normal", "--stack-padding-spacious", "--stack-gap-condensed",
               "--stack-gap-normal", "--stack-gap-spacious"]
SHAPE_TOKENS = ["--borderRadius-small", "--borderRadius-medium", "--borderRadius-default", "--borderRadius-large",
                "--borderRadius-full", "--borderWidth-thin", "--borderWidth-default", "--borderWidth-thick", "--borderWidth-thicker",
                "--zIndex-default", "--zIndex-sticky", "--zIndex-dropdown", "--zIndex-overlay", "--zIndex-modal",
                "--zIndex-popover", "--zIndex-skipLink"]
TYPE_TOKENS = [("--text-title-shorthand-large", "title-large"), ("--text-title-shorthand-medium", "title-medium"),
               ("--text-title-shorthand-small", "title-small"), ("--text-body-shorthand-large", "body-large"),
               ("--text-body-shorthand-medium", "body-medium"), ("--text-body-shorthand-small", "body-small"),
               ("--text-caption-shorthand", "caption")]
MEANINGS = ["accent", "success", "attention", "severe", "danger", "open", "closed", "done", "draft", "neutral", "sponsors", "upsell"]


def _shown(token, defs):
    value = resolve(defs[token], defs)
    m = re.fullmatch(r"(-?\d*\.?\d+)rem", value)
    return f"{value} ({float(m.group(1)) * 16:g}px)" if m else value


def token_guide(L, defs):
    """团队的 token 指南（这条题的语言）：规则照 Primer 的 DESIGN_TOKENS_GUIDE.md 与 SPEC 缩写，数值从 token 文件算。"""
    g = L["guide"]
    table = lambda cols, rows: ("| " + " | ".join(cols) + " |\n| " + " | ".join("---" for _ in cols) + " |\n"
                                + "".join("| " + " | ".join(r) + " |\n" for r in rows))
    bullets = lambda items: "".join(f"- {x}\n" for x in items)
    type_rows = [(f"`{tok}`", " / ".join(_font_parts(tok, defs)), g["type_use"][key]) for tok, key in TYPE_TOKENS]
    return (f"# {g['title']}\n\n{g['intro']}\n\n## {g['core_h']}\n\n{g['core']}\n\n## {g['pair_h']}\n\n"
            + table(g["pair_cols"], g["pair_rows"]) + f"\n{g['contrast']}\n\n## {g['mean_h']}\n\n"
            + table(g["mean_cols"], [(f"`{m}`", g["means"][m]) for m in MEANINGS])
            + f"\n## {g['surf_h']}\n\n" + bullets(g["surf"]) + f"\n## {g['space_h']}\n\n" + bullets(g["space"]) + "\n"
            + table(g["value_cols"], [(f"`{tok}`", _shown(tok, defs)) for tok in SIZE_TOKENS])
            + f"\n## {g['shape_h']}\n\n" + table(g["value_cols"], [(f"`{tok}`", _shown(tok, defs)) for tok in SHAPE_TOKENS])
            + "\n" + bullets(g["shape"]) + f"\n## {g['type_h']}\n\n{g['type']}\n\n" + table(g["type_cols"], type_rows))


# ---------- 设计文件 ----------

def var_name(token):
    return token[2:].replace("-", "/")


def _token_of(value):
    m = re.fullmatch(r"var\((--[\w-]+)\)", value.strip())
    return m.group(1) if m else None


def frame_from_rules(rules, frame_class, ids, texts=None):
    """已有组件的 CSS → 设计文件里的画框：画框 = 第一个类，其余类是子图层（有 font 的当文字图层）。"""
    by_sel = {sel: dict(decls) for sel, decls in rules if re.fullmatch(r"\.[\w-]+", sel)}
    def node(sel, kind):
        decls = by_sel[sel]
        props = FRAME_PROPS if kind == "FRAME" else TEXT_PROPS
        bound = {}
        for design_prop, css_prop in props:
            token = _token_of(decls.get(css_prop, ""))
            if token:
                bound[design_prop] = var_name(token)
        n = {"id": next(ids), "name": sel[1:], "type": kind, "boundVariables": bound}
        if kind == "TEXT":
            n["characters"] = (texts or {}).get(sel[1:], sel[1:].split("-")[-1].capitalize())
        return n
    boxy = {css for _, css in FRAME_PROPS}
    kind = lambda sel: "FRAME" if boxy & {p for p, v in by_sel[sel].items() if "var(" in v} or "font" not in by_sel[sel] else "TEXT"
    root = node(f".{frame_class}", "FRAME")
    root["children"] = [node(sel, kind(sel)) for sel in by_sel if sel != f".{frame_class}" and sel.startswith(f".{frame_class}-")]
    return root


def _frame_spec(name, rng, sem, L):
    """新画框的绑定与文字（这条题的语言）。绑定的变量随种子变；文字从语言的候选里挑。"""
    F = L["frames"][name]
    if name == "StatCard":
        label, value, delta = rng.choice(F["label"]), str(rng.randint(12, 9800)), rng.choice(F["delta"])
        tone = "danger" if re.search(r"[-−]\d", delta) else "success"  # 涨用 success，跌用 danger
        return {"frame": {"fills": "bgColor/default", "strokes": "borderColor/default", "strokeWeight": "borderWidth/thin",
                          "cornerRadius": rng.choice(["borderRadius/medium", "borderRadius/large"]),
                          "padding": rng.choice(["stack/padding/normal", "stack/padding/spacious"]),
                          "itemSpacing": "stack/gap/condensed"},
                "texts": [("StatCard-label", label, "text/body/shorthand/small", "fgColor/muted"),
                          ("StatCard-value", value, "text/title/shorthand/large", "fgColor/default"),
                          ("StatCard-delta", delta, "text/caption/shorthand", f"fgColor/{tone}")]}
    if name == "EmptyState":
        return {"frame": {"fills": "bgColor/muted", "strokes": "borderColor/muted", "strokeWeight": "borderWidth/thin",
                          "cornerRadius": "borderRadius/large", "padding": "stack/padding/spacious",
                          "itemSpacing": rng.choice(["stack/gap/condensed", "stack/gap/normal"])},
                "texts": [("EmptyState-title", rng.choice(F["title"]), "text/title/shorthand/medium", "fgColor/default"),
                          ("EmptyState-body", rng.choice(F["body"]), "text/body/shorthand/medium", "fgColor/default")]}
    if name == "Callout":
        return {"frame": {"fills": f"bgColor/{sem}/muted", "strokes": f"borderColor/{sem}/muted", "strokeWeight": "borderWidth/thin",
                          "cornerRadius": "borderRadius/medium", "padding": "stack/padding/normal",
                          "itemSpacing": "stack/gap/condensed"},
                "texts": [("Callout-title", rng.choice(F["title"]), "text/title/shorthand/small", f"fgColor/{sem}"),
                          ("Callout-body", rng.choice(F["body"]), "text/body/shorthand/medium", f"fgColor/{sem}")]}
    if name == "ProfileRow":
        who = rng.randrange(len(F["name"]))
        return {"frame": {"strokes": "borderColor/muted", "strokeWeight": "borderWidth/thin",
                          "padding": rng.choice(["stack/padding/condensed", "stack/padding/normal"]),
                          "itemSpacing": "stack/gap/normal", "cornerRadius": "borderRadius/medium"},
                "texts": [("ProfileRow-name", F["name"][who], "text/title/shorthand/small", "fgColor/default"),
                          ("ProfileRow-handle", F["handle"][who], "text/body/shorthand/small", "fgColor/muted")]}
    if name == "Toast":
        return {"frame": {"fills": "bgColor/emphasis", "cornerRadius": "borderRadius/medium", "padding": "stack/padding/normal",
                          "itemSpacing": "stack/gap/condensed",
                          "effects": rng.choice(["shadow/floating/medium", "shadow/floating/small"])},
                "texts": [("Toast-message", rng.choice(F["message"]), "text/body/shorthand/medium", "fgColor/onEmphasis")]}
    return {"frame": {"fills": "bgColor/default", "strokes": rng.choice(["borderColor/default", "borderColor/accent/emphasis"]),
                      "strokeWeight": rng.choice(["borderWidth/thin", "borderWidth/thick"]), "cornerRadius": "borderRadius/large",
                      "padding": "stack/padding/spacious", "itemSpacing": "stack/gap/normal"},
            "texts": [("PricingTier-name", rng.choice(F["name"]), "text/title/shorthand/medium", "fgColor/default"),
                      ("PricingTier-price", rng.choice(F["price"]), "text/title/shorthand/large", "fgColor/default"),
                      ("PricingTier-note", rng.choice(F["note"]), "text/body/shorthand/small", "fgColor/muted")]}


NEW_FRAMES = ["Callout", "EmptyState", "PricingTier", "ProfileRow", "StatCard", "Toast"]
SYNC_CHANGES = {  # 组件 → (选择器, 属性, 设计里可能改成的 token)；每题挑三处，每处挑一个
    "card": [(".Card", "border-radius", ["--borderRadius-large", "--borderRadius-small"]),
             (".Card", "box-shadow", ["--shadow-resting-medium", "--shadow-resting-xsmall"]),
             (".Card-header", "padding", ["--stack-padding-spacious", "--stack-padding-condensed"]),
             (".Card-title", "font", ["--text-title-shorthand-medium", "--text-body-shorthand-large"]),
             (".Card-header", "background-color", ["--bgColor-inset", "--bgColor-default"]),
             (".Card", "border-color", ["--borderColor-muted", "--borderColor-emphasis"])],
    "banner": [(".Banner", "padding", ["--stack-padding-spacious", "--stack-padding-condensed"]),
               (".Banner", "border-radius", ["--borderRadius-large", "--borderRadius-small"]),
               (".Banner", "gap", ["--stack-gap-normal", "--stack-gap-spacious"]),
               (".Banner-title", "font", ["--text-title-shorthand-medium", "--text-body-shorthand-medium"]),
               (".Banner", "border-width", ["--borderWidth-thick", "--borderWidth-thicker"])],
    "text-field": [(".TextField-input", "border-radius", ["--borderRadius-small", "--borderRadius-large"]),
                   (".TextField-label", "font", ["--text-body-shorthand-medium", "--text-title-shorthand-medium"]),
                   (".TextField-hint", "font", ["--text-caption-shorthand", "--text-body-shorthand-medium"]),
                   (".TextField", "gap", ["--stack-gap-normal", "--stack-gap-spacious"]),
                   (".TextField-input", "background-color", ["--bgColor-inset", "--bgColor-muted"])],
    "tooltip": [(".Tooltip", "box-shadow", ["--shadow-floating-medium", "--shadow-floating-large"]),
                (".Tooltip", "border-radius", ["--borderRadius-small", "--borderRadius-large"]),
                (".Tooltip", "background-color", ["--bgColor-inverse", "--bgColor-neutral-emphasis"])],
}
SYNC_FRAME = {"card": "Card", "banner": "Banner", "text-field": "TextField", "tooltip": "Tooltip"}
CONTRAST_MISTAKES = [  # (组件, 选择器, 错的 token, 对的 token, 指南的出处)
    ("label", ".Label--accent", "--fgColor-onEmphasis", "--fgColor-accent", "muted/default background pairs with the semantic fg"),
    ("label", ".Label--done", "--fgColor-onEmphasis", "--fgColor-done", "muted/default background pairs with the semantic fg"),
    ("banner", ".Banner--danger", "--fgColor-onEmphasis", "--fgColor-danger", "bgColor-*-muted MUST use semantic fg"),
    ("banner", ".Banner--success", "--fgColor-onEmphasis", "--fgColor-success", "bgColor-*-muted MUST use semantic fg"),
    ("state-label", ".StateLabel--open", "--fgColor-open", "--fgColor-onEmphasis", "bgColor-*-emphasis MUST pair fgColor-onEmphasis"),
    ("button", ".Button--primary", "--fgColor-success", "--fgColor-onEmphasis", "bgColor-*-emphasis MUST pair fgColor-onEmphasis"),
    ("counter", ".Counter--primary", "--fgColor-default", "--fgColor-onEmphasis", "emphasis background pairs with fgColor-onEmphasis"),
    ("tooltip", ".Tooltip", "--fgColor-default", "--fgColor-onEmphasis", "bgColor-emphasis pairs with fgColor-onEmphasis"),
    ("card", ".Card-meta", "--fgColor-disabled", "--fgColor-muted", "fgColor-disabled is only for disabled state; metadata is fgColor-muted"),
    ("text-field", ".TextField-hint", "--fgColor-disabled", "--fgColor-muted", "fgColor-disabled is only for disabled state; helper text is fgColor-muted"),
]
ADD_VARIANTS = [  # (组件, 新类, 指南语义)；请求里怎么叫取 locale_text 的 variants
    ("banner", ".Banner--danger", "danger"), ("banner", ".Banner--upsell", "upsell"), ("banner", ".Banner--warning", "attention"),
    ("label", ".Label--done", "done"), ("label", ".Label--severe", "severe"), ("label", ".Label--sponsors", "sponsors"),
    ("label", ".Label--danger", "danger"), ("state-label", ".StateLabel--merged", "done"),
    ("state-label", ".StateLabel--closed", "closed"), ("state-label", ".StateLabel--draft", "draft"),
]


def _clean(L):
    rules = {name: [(sel, list(decls)) for sel, decls in c["rules"]] for name, c in COMPONENTS.items()}
    demos = {name: demo_text(name, L) for name in COMPONENTS}
    return rules, demos


def _set(rules, comp, selector, prop, value):
    for sel, decls in rules[comp]:
        if sel == selector:
            for i, (p, _) in enumerate(decls):
                if p == prop:
                    decls[i] = (p, value)
                    return
    raise KeyError((comp, selector, prop))


def _spot_tokens(comp, selector, prop):
    value = dict(next(d for s, d in COMPONENTS[comp]["rules"] if s == selector))[prop]
    return value, _token_of(value)


def _accept(token, selector=None, prop=None):
    return [token] + ALIASES.get(token, []) + EXTRA_ACCEPT.get((selector, prop), [])


def generate(params):
    family, seed = params["family"], params["seed"]
    lang = LANGS[seed % len(LANGS)]
    L = LOC.TEXT[lang]
    rng = random.Random(f"{GEN_VERSION}/{family}/{seed}")
    defs = token_defs()
    final_rules, final_demos = _clean(L)
    start_rules = {k: [(s, list(d)) for s, d in v] for k, v in final_rules.items()}
    start_demos = dict(final_demos)
    spots, request, design, extra_dirs = [], None, None, []
    comp_names = sorted(COMPONENTS)

    if family in ("raw-colors", "raw-spacing", "raw-shape"):
        kinds = {"raw-colors": ("color", "background-color", "border-color", "border-bottom-color"),
                 "raw-spacing": ("gap", "padding", "padding-block", "padding-inline", "height"),
                 "raw-shape": ("border-radius", "border-width", "border-bottom-width", "z-index", "box-shadow", "transition")}[family]
        allowed = {"raw-spacing": ["button", "banner", "card", "text-field"]}.get(family, comp_names)
        options = []
        for comp in allowed:
            for sel, decls in COMPONENTS[comp]["rules"]:
                for prop, value in decls:
                    if prop in kinds and "var(" in value:
                        options.append((comp, sel, prop, value))
        comps = sorted({o[0] for o in options if sum(1 for p in options if p[0] == o[0]) >= 2})
        comp = comps[seed % len(comps)] if seed < len(comps) else rng.choice(comps)
        mine = [o for o in options if o[0] == comp]
        chosen = rng.sample(mine, min(len(mine), rng.choice([3, 4])))
        chosen.sort(key=lambda o: [o2 for o2 in mine].index(o))
        for comp_, sel, prop, value in chosen:
            token = _token_of(value)
            if token:
                accept = {"tokens": _accept(token, sel, prop)}
            else:
                accept = {"values": [value, value.replace("var(--motion-transition-hover)", "var(--motion-duration-micro) var(--motion-easing-hover)")
                                     .replace("var(--motion-transition-enter)", "var(--motion-duration-medium) var(--motion-easing-enter)")]}
            _set(start_rules, comp_, sel, prop, raw(value, defs))
            spots.append({"id": f"{sel}/{prop}", "comp": comp_, "selector": sel, "prop": prop, "accept": accept, "kind": "decl"})
        request = L["requests"]["raw"].format(what=L["what"][family], title=COMPONENTS[comp]["title"],
                                              path=f"src/components/{comp}/{comp}.css")
    elif family == "typography":
        options = [(comp, sel, value) for comp in comp_names for sel, decls in COMPONENTS[comp]["rules"]
                   for prop, value in decls if prop == "font"]
        comps = sorted({o[0] for o in options})
        comp = comps[seed % len(comps)]
        mine = [o for o in options if o[0] == comp]
        chosen = mine if len(mine) <= 3 else rng.sample(mine, 3)
        for comp_, sel, value in chosen:
            token = _token_of(value)
            size, line, weight = _font_parts(token, defs)
            for i, (s, decls) in enumerate(start_rules[comp_]):
                if s == sel:
                    at = [p for p, _ in decls].index("font")
                    decls[at:at + 1] = [("font-size", size), ("line-height", line), ("font-weight", weight)]
            spots.append({"id": f"{sel}/font", "comp": comp_, "selector": sel, "prop": "font",
                          "accept": {"tokens": [token]}, "kind": "font"})
        request = L["requests"]["typography"].format(title=COMPONENTS[comp]["title"], path=f"src/components/{comp}/{comp}.css")
    elif family == "add-variant":
        comp, selector, sem = ADD_VARIANTS[seed % len(ADD_VARIANTS)]
        decls = dict(next(d for s, d in COMPONENTS[comp]["rules"] if s == selector))
        start_rules[comp] = [(s, d) for s, d in start_rules[comp] if s != selector]
        cls = selector[1:]
        start_demos[comp] = demo_text(comp, L, drop=cls)
        for prop, value in decls.items():
            spots.append({"id": f"{selector}/{prop}", "comp": comp, "selector": selector, "prop": prop,
                          "accept": {"tokens": _accept(_token_of(value), selector, prop)}, "kind": "decl"})
        spots.append({"id": f"demo/{cls}", "comp": comp, "selector": selector, "kind": "demo-class", "class": cls})
        request = L["requests"]["add-variant"].format(phrase=L["variants"][selector], cls=cls, title=COMPONENTS[comp]["title"],
                                                      comp=comp)
    elif family == "fix-contrast":
        first = CONTRAST_MISTAKES[seed % len(CONTRAST_MISTAKES)]
        others = [m for m in CONTRAST_MISTAKES if m[0] != first[0]]
        chosen = [first] + ([rng.choice(others)] if seed >= len(CONTRAST_MISTAKES) // 2 else [])
        for comp, sel, wrong, right, why in chosen:
            _set(start_rules, comp, sel, "color", f"var({wrong})")
            spots.append({"id": f"{sel}/color", "comp": comp, "selector": sel, "prop": "color", "accept": {"tokens": [right]},
                          "kind": "contrast", "anchor": sel, "page": f"{comp}.html", "why": why})
        names = L["and"].join(sorted({COMPONENTS[c[0]]["title"] for c in chosen}))
        request = L["requests"]["fix-contrast"].format(names=names)
    elif family == "implement-frame":
        frame = NEW_FRAMES[seed % len(NEW_FRAMES)]
        sem = rng.choice(["accent", "attention", "success", "danger"])
        spec = _frame_spec(frame, rng, sem, L)
        kebab = re.sub(r"(?<!^)([A-Z])", r"-\1", frame).lower()
        rules, texts = [], []
        frame_decls = [(css, f"var(--{spec['frame'][dp].replace('/', '-')})") for dp, css in FRAME_PROPS if dp in spec["frame"]]
        layout = [("display", "flex"), ("flex-direction", "column")]
        if any(c == "border-color" for c, _ in frame_decls):
            layout.append(("border-style", "solid"))
        rules.append((f".{frame}", layout + frame_decls))
        for cls, text, style, fill in spec["texts"]:
            rules.append((f".{cls}", [("margin", "0"), ("font", f"var(--{style.replace('/', '-')})"),
                                      ("color", f"var(--{fill.replace('/', '-')})")]))
            texts.append((cls, text))
        final_rules[kebab] = rules
        body = "".join(f'  <p class="{cls}">{text}</p>\n' for cls, text in texts)
        final_demos[kebab] = f"<h1>{frame}</h1>\n<div class=\"{frame}\">\n{body}</div>\n"
        extra_dirs.append(kebab)
        for sel, decls in rules:
            for prop, value in decls:
                token = _token_of(value)
                if token:
                    spots.append({"id": f"{sel}/{prop}", "comp": kebab, "selector": sel, "prop": prop,
                                  "accept": {"tokens": _accept(token)}, "kind": "decl"})
        spots.append({"id": f"demo/{frame}", "comp": kebab, "kind": "demo-texts", "classes": [frame] + [c for c, _ in texts],
                      "texts": [t for _, t in texts]})
        design = _design_file(rng, defs, L, new_frame=(frame, spec, sem))
        request = L["requests"]["implement-frame"].format(frame=frame, file=L["design"]["product"])
    elif family == "sync-design-change":
        comps = sorted(SYNC_CHANGES)
        comp = comps[seed % len(comps)]
        picked = rng.sample(SYNC_CHANGES[comp], 3)
        picked.sort(key=lambda c: SYNC_CHANGES[comp].index(c))
        changes = [(sel, prop, rng.choice(options)) for sel, prop, options in picked]
        for sel, prop, token in changes:
            _set(final_rules, comp, sel, prop, f"var({token})")
            spots.append({"id": f"{sel}/{prop}", "comp": comp, "selector": sel, "prop": prop, "accept": {"tokens": _accept(token)},
                          "kind": "decl"})
        design = _design_file(rng, defs, L, changed=(comp, final_rules[comp], [c for c in changes]))
        request = L["requests"]["sync-design-change"].format(frame=SYNC_FRAME[comp], file=L["design"]["lib"], comp=comp)
    else:
        raise ValueError(f"unknown family {family}")
    if design is None:
        design = _design_file(rng, defs, L)

    start = library_files(start_rules, start_demos, lang, defs)
    final = library_files(final_rules, final_demos, lang, defs)
    oracle = _oracle(start, final, spots, family)
    return {"files": start, "final": final, "oracle": oracle, "spots": spots, "request": request, "design": design,
            "pages": sorted(f"{c}.html" for c in COMPONENTS), "new_pages": [f"{d}.html" for d in extra_dirs],
            "subdomain": FAMILIES[family]["subdomain"], "lang": lang}


def _font_parts(token, defs):
    m = re.fullmatch(r"--text-(\w+)-shorthand(?:-(\w+))?", token)
    role, size = m.group(1), m.group(2)
    suffix = f"-{size}" if size else ""
    pick = lambda kind: next(defs[k] for k in (f"--text-{role}-{kind}{suffix}", f"--text-{role}-{kind}") if k in defs)
    px = raw(pick("size"), defs)
    return px, resolve(pick("lineHeight"), defs), resolve(pick("weight"), defs)


def _oracle(start, final, spots, family):
    """一步一个位点：每步写这个位点改到的文件全文（同一文件的前面几步已含在内）。"""
    steps, current = [], dict(start)
    if family in ("implement-frame", "add-variant"):
        groups = [[rel for rel in final if start.get(rel) != final[rel] and rel.endswith(".css")],
                  [rel for rel in final if start.get(rel) != final[rel] and rel.endswith(".html")]]
        for rels in groups:
            if rels:
                steps.append({"files": {rel: final[rel] for rel in rels}})
        return steps
    for spot in spots:
        rel = f"src/components/{spot['comp']}/{spot['comp']}.css"
        text = current[rel]
        target = _apply_spot(text, final[rel], spot) if spot["kind"] in ("decl", "font", "contrast") else text
        if target != text:
            current[rel] = target
            steps.append({"files": {rel: target}})
    if any(current[rel] != final[rel] for rel in final):
        raise ValueError("oracle does not reach the clean library")
    return steps


def _apply_spot(text, final_text, spot):
    """只改这个位点的声明：decl 换掉那一行；font 把手写的三行换成终态的那一行。"""
    sel = re.escape(spot["selector"])
    pattern = re.compile(rf"^{sel} \{{\n(.*?)^\}}\n", re.S | re.M)
    now, end = pattern.search(text), pattern.search(final_text)
    if now is None or end is None:
        raise ValueError(f"rule {spot['selector']} missing")
    want = next(line for line in end.group(1).splitlines() if line.startswith(f"  {spot['prop']}:"))
    lines = now.group(1).splitlines()
    if spot["kind"] == "font":
        at = next(i for i, line in enumerate(lines) if line.startswith("  font-size:"))
        lines = [line for line in lines if not re.match(r"  (font-size|line-height|font-weight):", line)]
        lines.insert(at, want)
    else:
        lines = [want if line.startswith(f"  {spot['prop']}:") else line for line in lines]
    block = f"{spot['selector']} {{\n" + "".join(line + "\n" for line in lines) + "}\n"
    return text[:now.start()] + block + text[now.end():]


def _layer_texts(L):
    """已有组件画框里文字图层的文字：取这条题语言的演示页文案。"""
    d = L["demo"]
    return {"Card-title": d["card"][0], "Card-meta": d["card"][2], "Banner-title": d["banner-title"],
            "TextField-label": d["text-field"][0], "TextField-hint": d["text-field"][1], "TextField-error": d["text-field"][2]}


def _design_file(rng, defs, L, new_frame=None, changed=None):
    D = L["design"]
    counter = iter(f"{rng.randint(10, 90)}:{n}" for n in range(100, 100000, 7))
    lib_frames = []
    for name in ("button", "banner", "label", "card", "counter", "tooltip", "state-label", "text-field"):
        rules = changed[1] if changed and changed[0] == name else COMPONENTS[name]["rules"]
        lib_frames.append(frame_from_rules(rules, COMPONENTS[name]["title"], counter, _layer_texts(L)))
    product = []
    for frame in NEW_FRAMES:
        if new_frame and frame != new_frame[0] and rng.random() < 0.6:
            continue
        target = bool(new_frame) and frame == new_frame[0]
        spec = new_frame[1] if target else _frame_spec(frame, random.Random(f"{frame}-draft"), "accent", L)
        node = {"id": next(counter), "name": frame, "type": "FRAME", "boundVariables": dict(spec["frame"]), "children": []}
        for cls, text, style, fill in spec["texts"]:
            node["children"].append({"id": next(counter), "name": cls, "type": "TEXT", "characters": text,
                                     "boundVariables": {"fills": fill, "textStyle": style}})
        if not target:
            node["name"] = f"{frame} ({D['explore']})"
            node["description"] = D["draft"]
        product.append(node)
    files = {
        "LIB7xQ2": {"name": D["lib"], "lastModified": "2026-12-08T16:20:00Z",
                    "pages": [{"id": "0:1", "name": D["components"], "children": lib_frames}],
                    "versions": [{"id": "v41", "created_at": "2026-12-08T16:20:00Z",
                                  "label": D["v_sync"].format(frame=SYNC_FRAME[changed[0]]) if changed else D["v_minor"]},
                                 {"id": "v40", "created_at": "2026-11-20T10:02:00Z", "label": D["v_labels"]}]},
        "PRD3kV9": {"name": D["product"], "lastModified": "2026-12-09T09:45:00Z",
                    "pages": [{"id": "0:1", "name": D["ready"], "children": [n for n in product if "description" not in n]},
                              {"id": "0:2", "name": D["explore"], "children": [n for n in product if "description" in n]}],
                    "versions": [{"id": "v12", "created_at": "2026-12-09T09:45:00Z",
                                  "label": D["v_ready"].format(frame=new_frame[0]) if new_frame else D["v_explore"]}]},
    }
    variables = {}
    for token, value in sorted(defs.items()):
        if re.match(r"--(fgColor|bgColor|borderColor|stack|borderRadius|borderWidth|shadow-(resting|floating))-", token) or \
                re.fullmatch(r"--text-\w+-shorthand(-\w+)?", token):
            variables[var_name(token)] = resolve(value, defs)
    return {"files": files, "variables": variables}
