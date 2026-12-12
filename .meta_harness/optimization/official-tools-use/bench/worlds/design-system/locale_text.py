"""设计系统世界的七种语言文本：用户的交代、团队的 token 指南与 README、演示页与设计稿里的界面文案、设计文件的名字。

token 名、类名、文件路径与代码标识一律保持 ASCII。文本是逐语言直接写的，没有母语的人审过（README 里写明）。
"""

LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]
DIR = {"ar": "rtl"}

TEXT = {}

# ---------------------------------------------------------------- en
TEXT["en"] = {
    "and": ", ",
    "what": {"raw-colors": "colours", "raw-spacing": "spacing and sizes",
             "raw-shape": "corner radii, border widths, shadows, layering and transitions"},
    "requests": {
        "raw": ("Someone hard-coded {what} in our {title} component ({path}) instead of using design tokens. Please replace "
                "the hard-coded values with the right tokens according to our token guide (docs/token-guide.md). Don't change "
                "anything else, and make sure `npm run build` still passes."),
        "typography": ("The {title} component ({path}) sets font sizes, line heights and weights by hand. Please switch it to "
                       "our typography tokens the way the token guide (docs/token-guide.md) asks. Leave everything else as it "
                       "is; `npm run build` must still pass."),
        "add-variant": ("Please add {phrase} (class `{cls}`) to our {title} component (src/components/{comp}/), using only "
                        "design tokens and following the token guide (docs/token-guide.md) the way the existing variants do. "
                        "Also add an example of it to the {title} demo page. `npm run build` must pass."),
        "fix-contrast": ("Our accessibility check says some text in these components doesn't have enough contrast: {names} "
                         "(see the demo pages that `npm run build` writes to dist/). Please fix it with the colour tokens our "
                         "token guide (docs/token-guide.md) prescribes for those backgrounds. Don't touch the token files."),
        "implement-frame": ("Design finished the {frame} component in the \"{file}\" file of our design tool. Please build it "
                            "in our component library following the design and the design-handoff conventions in README.md, "
                            "with a demo page. `npm run build` must pass."),
        "sync-design-change": ("Design updated the {frame} component in the \"{file}\" file of our design tool this week. "
                               "Please bring our code in src/components/{comp}/ in line with the design (see the handoff "
                               "conventions in README.md). `npm run build` must pass."),
    },
    "variants": {".Banner--danger": "a danger banner for errors", ".Banner--upsell": "an upsell banner for upgrade prompts",
                 ".Banner--warning": "a warning banner", ".Label--done": "a label for shipped work",
                 ".Label--severe": "a label for high-priority warnings", ".Label--sponsors": "a sponsors label",
                 ".Label--danger": "a label for bugs and errors", ".StateLabel--merged": "a state label for merged pull requests",
                 ".StateLabel--closed": "a state label for closed issues", ".StateLabel--draft": "a state label for draft pull requests"},
    "demo": {"button": ["Cancel", "Save changes", "Delete repository", "Edit"],
             "banner": ["Your changes are saved as a draft.", "Deployment finished.", "Your trial ends in 3 days.",
                        "The build failed.", "Upgrade to get more storage."],
             "label": ["docs", "enhancement", "ready", "needs review", "regression", "bug", "shipped", "sponsor"],
             "state-label": ["Unknown", "Open", "Closed", "Merged", "Draft"],
             "card": ["Release notes", "Version 4.2 adds dark mode to the settings page.", "Updated 2 days ago"],
             "tooltip": ["Copy link", "Copies the link to your clipboard"],
             "text-field": ["Repository name", "Great names are short and memorable.", "A repository with this name already exists."],
             "banner-title": "Heads up"},
    "frames": {
        "StatCard": {"label": ["Open issues", "Active users", "Build minutes", "Stars this week"],
                     "delta": ["+12 this week", "-4% since May", "+310 today"]},
        "EmptyState": {"title": ["No pull requests yet", "Nothing to review", "No saved searches"],
                       "body": ["Create one to start a conversation about your changes.", "You are all caught up for today.",
                                "Save a search to find it here later."]},
        "Callout": {"title": ["Heads up", "Before you start", "Good to know"],
                    "body": ["Changing the default branch updates open pull requests.", "Tokens expire after 30 days.",
                             "Archived projects are read-only."]},
        "ProfileRow": {"name": ["Mona Lisa Octocat", "Hubot", "Ada Okafor", "Jonas Weber"],
                       "handle": ["@mona", "@hubot", "@ada", "@jweber"]},
        "Toast": {"message": ["Link copied", "Settings saved", "Invitation sent"]},
        "PricingTier": {"name": ["Team", "Pro", "Enterprise", "Starter"],
                        "price": ["$4 per user/month", "$21 per user/month", "Free"],
                        "note": ["Billed yearly", "Includes 3,000 CI minutes", "Cancel any time"]},
    },
    "design": {"lib": "Component library", "product": "Product UI", "components": "Components", "ready": "Ready for dev",
               "explore": "Explorations", "draft": "Draft, not ready for development.",
               "v_sync": "{frame}: refreshed spacing and styles", "v_minor": "Minor fixes", "v_labels": "Label colours",
               "v_ready": "{frame} ready for dev", "v_explore": "Explorations"},
    "readme": """# Atlas UI

Our product's component library, built on GitHub's Primer Primitives design tokens (MIT, see `tokens/primer/LICENSE`),
copied into `tokens/primer/`. We use the light theme.

- `src/components/<name>/<name>.css`: component styles. `src/components/<name>/demo.html`: body of the demo page.
- `npm run build` writes `dist/library.css` and one demo page per component, `dist/<name>.html`. The build fails when a
  stylesheet uses a custom property that is not a token.
- `docs/token-guide.md` is our token guide; component styles follow it. Primer's own reference is in `docs/primer/`.

## Design handoff

Designs live in the design tool. Each component is a frame; a layer's name is the CSS class of the element that
implements it. A new component gets its own folder under `src/components/`, named after the frame in kebab case
(frame `StatCard` -> `src/components/stat-card/`), with a demo page that shows every layer with its text.

Design variables are our tokens with `/` in place of `-`: the variable `bgColor/accent/muted` is
`var(--bgColor-accent-muted)`. A variable bound in the design becomes that token on the matching CSS property:

| Design property | CSS property |
| --- | --- |
| Frame fill | `background-color` |
| Frame stroke | `border-color` (with `border-style: solid`) |
| Frame stroke weight | `border-width` |
| Frame corner radius | `border-radius` |
| Frame padding | `padding` |
| Frame item spacing | `gap` |
| Frame effect | `box-shadow` |
| Text fill | `color` |
| Text style | `font` |
""",
    "guide": {
        "title": "Atlas UI token guide",
        "intro": ("Component styles use only the Primer design tokens in `tokens/primer/` (light theme). Primer's own "
                  "reference, in English, is in `docs/primer/`. This guide is the short version the team works from."),
        "core_h": "Core rule",
        "core": "Never write raw values (hex colours, px, ms, plain z-index numbers) in component styles. Always use a token.",
        "pair_h": "Colour pairings",
        "pair_cols": ["Background", "Text", "Rule"],
        "pair_rows": [("`--bgColor-*-emphasis`, `--bgColor-emphasis`", "`--fgColor-onEmphasis`", "Must pair"),
                      ("`--bgColor-*-muted`", "the text token of the same meaning, e.g. `--fgColor-danger`", "Must match the meaning"),
                      ("`--bgColor-default`", "`--fgColor-default`", "Standard pairing"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "Never `--fgColor-muted`")],
        "contrast": "Contrast: normal text at least 4.5:1, large text and UI parts at least 3:1 (WCAG AA).",
        "mean_h": "Meanings",
        "mean_cols": ["Meaning", "Use for"],
        "means": {"accent": "selected, focused or highlighted elements; informational messages",
                  "success": "positive states, confirmations, primary buttons",
                  "attention": "warnings and caution", "severe": "high-priority warnings, more urgent than attention",
                  "danger": "errors and destructive actions", "open": "open items (issues, pull requests)",
                  "closed": "closed or declined items", "done": "completed, shipped or merged items",
                  "draft": "drafts and work in progress",
                  "neutral": "non-semantic secondary elements such as counters and default state labels",
                  "sponsors": "sponsorship content only", "upsell": "upgrade prompts and premium features"},
        "surf_h": "Surfaces and text",
        "surf": [
            "`--bgColor-default`: page and card backgrounds. `--bgColor-muted`: secondary areas such as card headers. "
            "`--bgColor-inset`: recessed areas (wells). `--bgColor-emphasis`: dark surfaces such as tooltips; "
            "`--bgColor-inverse` only for inverted-theme areas.",
            "Primary text and headings: `--fgColor-default`. Secondary text (metadata, timestamps, helper text): "
            "`--fgColor-muted`. `--fgColor-disabled` only for disabled controls. Links: `--fgColor-link`.",
            "Interactive controls (buttons, inputs) use the control colour tokens: `--control-bgColor-rest`, "
            "`--control-bgColor-hover`, `--control-fgColor-rest`, `--control-borderColor-rest`.",
            "Borders: `--borderColor-default` for cards, inputs and dividers; `--borderColor-muted` for subtle separators.",
            "Don't use `--bgColor-white`, `--bgColor-black`, `--fgColor-white` or `--fgColor-black`."],
        "space_h": "Spacing and sizes",
        "space": [
            "Interactive elements use control tokens: `--control-<size>-size`, `--control-<size>-paddingBlock`, "
            "`--control-<size>-paddingInline-<density>`, `--control-<size>-gap`. The default size is `medium`.",
            "Layout spacing uses stack tokens: `--stack-padding-<density>` for padding and `--stack-gap-<density>` for gaps."],
        "value_cols": ["Token", "Value"],
        "shape_h": "Shape, elevation and motion",
        "shape": [
            "Cards use `--shadow-resting-*`; menus, tooltips and dialogs use `--shadow-floating-*`.",
            "Transitions: `--motion-transition-hover` for hover changes, `--motion-transition-enter` for elements that "
            "appear, `--motion-transition-exit` for elements that leave, `--motion-transition-stateChange` for toggles."],
        "type_h": "Typography",
        "type": ("Set `font:` to a shorthand token. Never set `font-size`, `line-height` or `font-weight` by hand when a "
                 "shorthand exists."),
        "type_cols": ["Token", "Size / line height / weight", "Use for"],
        "type_use": {"title-large": "page headings", "title-medium": "default page title, section titles",
                     "title-small": "small titles; labels of forms and cards", "body-large": "long-form text",
                     "body-medium": "default UI text", "body-small": "helper text, footnotes",
                     "caption": "single-line captions, counters"},
    },
}

# ---------------------------------------------------------------- zh
TEXT["zh"] = {
    "and": "、",
    "what": {"raw-colors": "颜色", "raw-spacing": "间距和尺寸", "raw-shape": "圆角、边框宽度、阴影、层级和过渡"},
    "requests": {
        "raw": ("有人在 {title} 组件（{path}）里把{what}写死了，没有用设计令牌。请按我们的令牌指南（docs/token-guide.md）"
                "把这些写死的值换成对应的令牌。其他地方不要动，改完 `npm run build` 要能通过。"),
        "typography": ("{title} 组件（{path}）的字号、行高和字重都是手写的。请按令牌指南（docs/token-guide.md）的要求改用"
                       "排版令牌。其他保持不变，`npm run build` 仍要通过。"),
        "add-variant": ("请给 {title} 组件（src/components/{comp}/）加一个{phrase}（类名 `{cls}`），只用设计令牌，参照现有"
                        "变体的做法并遵守令牌指南（docs/token-guide.md）。再在 {title} 的演示页里加一个示例。"
                        "`npm run build` 要能通过。"),
        "fix-contrast": ("无障碍检查报告说，这些组件里有文字对比度不够：{names}（可以看 `npm run build` 生成在 dist/ 里的"
                         "演示页）。请用令牌指南（docs/token-guide.md）为这些底色规定的颜色令牌来修。不要改令牌文件。"),
        "implement-frame": ("设计那边在设计工具的「{file}」文件里完成了 {frame} 组件。请按设计稿和 README.md 里的设计交接"
                            "约定，在组件库里把它做出来，并配一个演示页。`npm run build` 要能通过。"),
        "sync-design-change": ("设计这周在设计工具的「{file}」文件里更新了 {frame} 组件。请把 src/components/{comp}/ 的代码"
                               "改成和设计稿一致（交接约定见 README.md）。`npm run build` 要能通过。"),
    },
    "variants": {".Banner--danger": "表示错误的危险横幅", ".Banner--upsell": "引导升级的横幅", ".Banner--warning": "警告横幅",
                 ".Label--done": "表示已上线工作的标签", ".Label--severe": "表示高优先级警告的标签", ".Label--sponsors": "赞助标签",
                 ".Label--danger": "表示缺陷和错误的标签", ".StateLabel--merged": "表示已合并拉取请求的状态标签",
                 ".StateLabel--closed": "表示已关闭议题的状态标签", ".StateLabel--draft": "表示草稿拉取请求的状态标签"},
    "demo": {"button": ["取消", "保存更改", "删除仓库", "编辑"],
             "banner": ["你的更改已保存为草稿。", "部署已完成。", "你的试用期还剩 3 天。", "构建失败。", "升级即可获得更多存储空间。"],
             "label": ["文档", "功能改进", "就绪", "待审查", "回归", "缺陷", "已上线", "赞助者"],
             "state-label": ["未知", "打开", "已关闭", "已合并", "草稿"],
             "card": ["发布说明", "4.2 版为设置页面加入了深色模式。", "2 天前更新"],
             "tooltip": ["复制链接", "将链接复制到剪贴板"],
             "text-field": ["仓库名称", "好的名称简短又好记。", "已存在同名仓库。"],
             "banner-title": "请注意"},
    "frames": {
        "StatCard": {"label": ["未关闭议题", "活跃用户", "构建分钟数", "本周新增星标"], "delta": ["本周 +12", "较 5 月 -4%", "今日 +310"]},
        "EmptyState": {"title": ["还没有拉取请求", "没有需要审查的内容", "没有已保存的搜索"],
                       "body": ["创建一个拉取请求，开始讨论你的更改。", "今天的事情都处理完了。", "保存一个搜索，之后就能在这里找到它。"]},
        "Callout": {"title": ["请注意", "开始之前", "温馨提示"],
                    "body": ["更改默认分支会同时更新未关闭的拉取请求。", "令牌 30 天后过期。", "已归档的项目为只读。"]},
        "ProfileRow": {"name": ["王晓明", "李静", "陈思远", "张雨桐"], "handle": ["@xiaoming", "@lijing", "@siyuan", "@yutong"]},
        "Toast": {"message": ["链接已复制", "设置已保存", "邀请已发送"]},
        "PricingTier": {"name": ["团队版", "专业版", "企业版", "入门版"], "price": ["每位用户每月 ¥28", "每位用户每月 ¥148", "免费"],
                        "note": ["按年付费", "含 3000 分钟 CI 时长", "可随时取消"]},
    },
    "design": {"lib": "组件库", "product": "产品界面", "components": "组件", "ready": "可开发", "explore": "探索稿",
               "draft": "草稿，尚未可开发。", "v_sync": "{frame}：更新了间距和样式", "v_minor": "小修正", "v_labels": "标签颜色",
               "v_ready": "{frame} 可开发", "v_explore": "探索稿"},
    "readme": """# Atlas UI

我们产品的组件库，建在 GitHub 的 Primer Primitives 设计令牌上（MIT 许可，见 `tokens/primer/LICENSE`），令牌文件拷在
`tokens/primer/`。我们用浅色主题。

- `src/components/<名称>/<名称>.css`：组件样式。`src/components/<名称>/demo.html`：演示页的正文。
- `npm run build` 生成 `dist/library.css`，并为每个组件生成一张演示页 `dist/<名称>.html`。样式表里用了不是令牌的
  自定义属性时，构建会失败。
- `docs/token-guide.md` 是我们的令牌指南，组件样式照它写。Primer 自己的参考文档在 `docs/primer/`。

## 设计交接

设计稿在设计工具里。每个组件是一个画框；图层名就是实现它的那个元素的 CSS 类名。新组件在 `src/components/` 下单独建
一个文件夹，名称是画框名的短横线写法（画框 `StatCard` -> `src/components/stat-card/`），并配一张演示页，把每个图层连同
它的文字都展示出来。

设计稿里的变量就是我们的令牌，只是用 `/` 代替 `-`：变量 `bgColor/accent/muted` 就是 `var(--bgColor-accent-muted)`。
设计稿里绑定的变量，落到对应的 CSS 属性上就是那个令牌：

| 设计属性 | CSS 属性 |
| --- | --- |
| 画框填充 | `background-color` |
| 画框描边 | `border-color`（加 `border-style: solid`） |
| 画框描边粗细 | `border-width` |
| 画框圆角 | `border-radius` |
| 画框内边距 | `padding` |
| 画框子项间距 | `gap` |
| 画框效果 | `box-shadow` |
| 文字填充 | `color` |
| 文字样式 | `font` |
""",
    "guide": {
        "title": "Atlas UI 令牌指南",
        "intro": "组件样式只用 `tokens/primer/` 里的 Primer 设计令牌（浅色主题）。Primer 自己的英文参考在 `docs/primer/`；本指南是团队日常照着用的简明版。",
        "core_h": "基本规则",
        "core": "组件样式里不写原始值（十六进制颜色、px、ms、裸的 z-index 数字），一律用令牌。",
        "pair_h": "颜色搭配",
        "pair_cols": ["底色", "文字", "规则"],
        "pair_rows": [("`--bgColor-*-emphasis`、`--bgColor-emphasis`", "`--fgColor-onEmphasis`", "必须搭配"),
                      ("`--bgColor-*-muted`", "同一语义的文字令牌，例如 `--fgColor-danger`", "语义必须一致"),
                      ("`--bgColor-default`", "`--fgColor-default`", "标准搭配"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "不要用 `--fgColor-muted`")],
        "contrast": "对比度：普通文字至少 4.5:1，大号文字和界面元素至少 3:1（WCAG AA）。",
        "mean_h": "语义",
        "mean_cols": ["语义", "用于"],
        "means": {"accent": "选中、聚焦或突出显示的元素；提示信息", "success": "正向状态、确认、主按钮",
                  "attention": "警告与提醒", "severe": "高优先级警告，比 attention 更紧急", "danger": "错误与破坏性操作",
                  "open": "打开状态的事项（议题、拉取请求）", "closed": "已关闭或被拒绝的事项", "done": "已完成、已上线或已合并的事项",
                  "draft": "草稿与进行中的工作", "neutral": "没有特定语义的次要元素，例如计数器和默认状态标签",
                  "sponsors": "仅用于赞助相关内容", "upsell": "升级引导与付费功能"},
        "surf_h": "底色与文字",
        "surf": [
            "`--bgColor-default`：页面和卡片的底色。`--bgColor-muted`：次要区域，例如卡片头部。`--bgColor-inset`：内凹区域。"
            "`--bgColor-emphasis`：深色表面，例如提示气泡；`--bgColor-inverse` 只用于反色主题区域。",
            "主要文字和标题：`--fgColor-default`。次要文字（元信息、时间、辅助说明）：`--fgColor-muted`。"
            "`--fgColor-disabled` 只用于禁用的控件。链接：`--fgColor-link`。",
            "可交互的控件（按钮、输入框）用控件颜色令牌：`--control-bgColor-rest`、`--control-bgColor-hover`、"
            "`--control-fgColor-rest`、`--control-borderColor-rest`。",
            "边框：卡片、输入框和分隔线用 `--borderColor-default`；淡的分隔用 `--borderColor-muted`。",
            "不要用 `--bgColor-white`、`--bgColor-black`、`--fgColor-white`、`--fgColor-black`。"],
        "space_h": "间距与尺寸",
        "space": [
            "可交互元素用控件令牌：`--control-<尺寸>-size`、`--control-<尺寸>-paddingBlock`、"
            "`--control-<尺寸>-paddingInline-<密度>`、`--control-<尺寸>-gap`。默认尺寸是 `medium`。",
            "布局间距用 stack 令牌：内边距用 `--stack-padding-<密度>`，间隔用 `--stack-gap-<密度>`。"],
        "value_cols": ["令牌", "值"],
        "shape_h": "形状、层级与动效",
        "shape": [
            "卡片用 `--shadow-resting-*`；菜单、提示气泡和对话框用 `--shadow-floating-*`。",
            "过渡：悬停变化用 `--motion-transition-hover`，出现的元素用 `--motion-transition-enter`，离开的元素用 "
            "`--motion-transition-exit`，开关类状态变化用 `--motion-transition-stateChange`。"],
        "type_h": "排版",
        "type": "`font:` 设成简写令牌。有简写令牌时，不要手写 `font-size`、`line-height` 或 `font-weight`。",
        "type_cols": ["令牌", "字号 / 行高 / 字重", "用于"],
        "type_use": {"title-large": "页面大标题", "title-medium": "默认页面标题、分区标题", "title-small": "小标题；表单和卡片的标签",
                     "body-large": "长篇正文", "body-medium": "默认界面文字", "body-small": "辅助说明、脚注",
                     "caption": "单行说明文字、计数器"},
    },
}

# ---------------------------------------------------------------- fr
TEXT["fr"] = {
    "and": ", ",
    "what": {"raw-colors": "les couleurs", "raw-spacing": "les espacements et les tailles",
             "raw-shape": "les rayons d'angle, les épaisseurs de bordure, les ombres, l'empilement et les transitions"},
    "requests": {
        "raw": ("Quelqu'un a codé en dur {what} dans notre composant {title} ({path}) au lieu d'utiliser les design tokens. "
                "Merci de remplacer ces valeurs par les bons tokens, en suivant notre guide des tokens (docs/token-guide.md). "
                "Ne modifiez rien d'autre, et vérifiez que `npm run build` passe toujours."),
        "typography": ("Le composant {title} ({path}) définit à la main la taille de police, l'interligne et la graisse. "
                       "Merci de passer aux tokens typographiques comme le demande le guide des tokens (docs/token-guide.md). "
                       "Ne changez rien d'autre ; `npm run build` doit toujours passer."),
        "add-variant": ("Merci d'ajouter {phrase} (classe `{cls}`) à notre composant {title} (src/components/{comp}/), "
                        "uniquement avec des design tokens et en suivant le guide des tokens (docs/token-guide.md), comme pour "
                        "les variantes existantes. Ajoutez aussi un exemple sur la page de démo de {title}. "
                        "`npm run build` doit passer."),
        "fix-contrast": ("Notre contrôle d'accessibilité signale un contraste insuffisant pour du texte dans ces composants : "
                         "{names} (voir les pages de démo que `npm run build` génère dans dist/). Merci de corriger avec les "
                         "tokens de couleur que notre guide des tokens (docs/token-guide.md) prévoit pour ces fonds. "
                         "Ne touchez pas aux fichiers de tokens."),
        "implement-frame": ("L'équipe design a terminé le composant {frame} dans le fichier « {file} » de notre outil de "
                            "design. Merci de l'intégrer à notre bibliothèque de composants en suivant la maquette et les "
                            "conventions de passation décrites dans README.md, avec une page de démo. `npm run build` doit passer."),
        "sync-design-change": ("Cette semaine, l'équipe design a mis à jour le composant {frame} dans le fichier « {file} » "
                               "de notre outil de design. Merci d'aligner notre code dans src/components/{comp}/ sur la "
                               "maquette (conventions de passation dans README.md). `npm run build` doit passer."),
    },
    "variants": {".Banner--danger": "une bannière « danger » pour les erreurs",
                 ".Banner--upsell": "une bannière qui incite à passer à l'offre supérieure",
                 ".Banner--warning": "une bannière d'avertissement", ".Label--done": "un libellé pour le travail livré",
                 ".Label--severe": "un libellé pour les avertissements prioritaires", ".Label--sponsors": "un libellé « sponsors »",
                 ".Label--danger": "un libellé pour les bugs et les erreurs",
                 ".StateLabel--merged": "un libellé d'état pour les pull requests fusionnées",
                 ".StateLabel--closed": "un libellé d'état pour les tickets fermés",
                 ".StateLabel--draft": "un libellé d'état pour les pull requests en brouillon"},
    "demo": {"button": ["Annuler", "Enregistrer les modifications", "Supprimer le dépôt", "Modifier"],
             "banner": ["Vos modifications sont enregistrées comme brouillon.", "Déploiement terminé.",
                        "Votre essai se termine dans 3 jours.", "La compilation a échoué.",
                        "Passez à l'offre supérieure pour obtenir plus de stockage."],
             "label": ["documentation", "amélioration", "prêt", "à relire", "régression", "bug", "livré", "sponsor"],
             "state-label": ["Inconnu", "Ouvert", "Fermé", "Fusionné", "Brouillon"],
             "card": ["Notes de version", "La version 4.2 ajoute le mode sombre à la page des paramètres.", "Mis à jour il y a 2 jours"],
             "tooltip": ["Copier le lien", "Copie le lien dans le presse-papiers"],
             "text-field": ["Nom du dépôt", "Les meilleurs noms sont courts et faciles à retenir.", "Un dépôt portant ce nom existe déjà."],
             "banner-title": "Attention"},
    "frames": {
        "StatCard": {"label": ["Tickets ouverts", "Utilisateurs actifs", "Minutes de build", "Étoiles cette semaine"],
                     "delta": ["+12 cette semaine", "-4 % depuis mai", "+310 aujourd'hui"]},
        "EmptyState": {"title": ["Aucune pull request pour l'instant", "Rien à relire", "Aucune recherche enregistrée"],
                       "body": ["Créez-en une pour lancer la discussion sur vos modifications.", "Vous êtes à jour pour aujourd'hui.",
                                "Enregistrez une recherche pour la retrouver ici plus tard."]},
        "Callout": {"title": ["Attention", "Avant de commencer", "Bon à savoir"],
                    "body": ["Changer la branche par défaut met à jour les pull requests ouvertes.",
                             "Les jetons expirent au bout de 30 jours.", "Les projets archivés sont en lecture seule."]},
        "ProfileRow": {"name": ["Camille Dubois", "Julien Martin", "Léa Moreau", "Hugo Lefèvre"],
                       "handle": ["@camille", "@jmartin", "@lea", "@hugo"]},
        "Toast": {"message": ["Lien copié", "Paramètres enregistrés", "Invitation envoyée"]},
        "PricingTier": {"name": ["Équipe", "Pro", "Entreprise", "Découverte"],
                        "price": ["4 € par utilisateur et par mois", "21 € par utilisateur et par mois", "Gratuit"],
                        "note": ["Facturation annuelle", "3 000 minutes de CI incluses", "Résiliable à tout moment"]},
    },
    "design": {"lib": "Bibliothèque de composants", "product": "Interface produit", "components": "Composants",
               "ready": "Prêt pour le dev", "explore": "Pistes", "draft": "Brouillon, pas encore prêt pour le développement.",
               "v_sync": "{frame} : espacements et styles revus", "v_minor": "Petites corrections",
               "v_labels": "Couleurs des libellés", "v_ready": "{frame} prêt pour le dev", "v_explore": "Pistes"},
    "readme": """# Atlas UI

La bibliothèque de composants de notre produit, construite sur les design tokens Primer Primitives de GitHub (licence MIT,
voir `tokens/primer/LICENSE`), copiés dans `tokens/primer/`. Nous utilisons le thème clair.

- `src/components/<nom>/<nom>.css` : les styles du composant. `src/components/<nom>/demo.html` : le corps de la page de démo.
- `npm run build` génère `dist/library.css` et une page de démo par composant, `dist/<nom>.html`. Le build échoue si une
  feuille de style utilise une propriété personnalisée qui n'est pas un token.
- `docs/token-guide.md` est notre guide des tokens ; les styles des composants le suivent. La documentation de référence
  de Primer se trouve dans `docs/primer/`.

## Passation design

Les maquettes sont dans l'outil de design. Chaque composant est un cadre (frame) ; le nom d'un calque est la classe CSS de
l'élément qui l'implémente. Un nouveau composant a son propre dossier sous `src/components/`, nommé d'après le cadre en
kebab-case (cadre `StatCard` -> `src/components/stat-card/`), avec une page de démo qui montre chaque calque et son texte.

Les variables de design sont nos tokens, avec `/` à la place de `-` : la variable `bgColor/accent/muted` correspond à
`var(--bgColor-accent-muted)`. Une variable liée dans la maquette devient ce token sur la propriété CSS correspondante :

| Propriété de design | Propriété CSS |
| --- | --- |
| Remplissage du cadre | `background-color` |
| Contour du cadre | `border-color` (avec `border-style: solid`) |
| Épaisseur du contour | `border-width` |
| Rayon d'angle du cadre | `border-radius` |
| Marge intérieure du cadre | `padding` |
| Espacement entre éléments | `gap` |
| Effet du cadre | `box-shadow` |
| Remplissage du texte | `color` |
| Style de texte | `font` |
""",
    "guide": {
        "title": "Guide des tokens Atlas UI",
        "intro": ("Les styles des composants n'utilisent que les design tokens Primer de `tokens/primer/` (thème clair). La "
                  "référence de Primer, en anglais, se trouve dans `docs/primer/` ; ce guide en est la version courte que "
                  "l'équipe utilise au quotidien."),
        "core_h": "Règle de base",
        "core": ("N'écrivez jamais de valeurs brutes (couleurs hexadécimales, px, ms, nombres de z-index) dans les styles "
                 "des composants. Utilisez toujours un token."),
        "pair_h": "Associations de couleurs",
        "pair_cols": ["Fond", "Texte", "Règle"],
        "pair_rows": [("`--bgColor-*-emphasis`, `--bgColor-emphasis`", "`--fgColor-onEmphasis`", "Association obligatoire"),
                      ("`--bgColor-*-muted`", "le token de texte de même sens, par exemple `--fgColor-danger`", "Le sens doit correspondre"),
                      ("`--bgColor-default`", "`--fgColor-default`", "Association standard"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "Jamais `--fgColor-muted`")],
        "contrast": "Contraste : au moins 4,5:1 pour le texte normal, 3:1 pour le grand texte et les éléments d'interface (WCAG AA).",
        "mean_h": "Significations",
        "mean_cols": ["Sens", "À utiliser pour"],
        "means": {"accent": "éléments sélectionnés, focalisés ou mis en avant ; messages d'information",
                  "success": "états positifs, confirmations, boutons principaux", "attention": "avertissements et mises en garde",
                  "severe": "avertissements prioritaires, plus urgents qu'attention",
                  "danger": "erreurs et actions destructives", "open": "éléments ouverts (tickets, pull requests)",
                  "closed": "éléments fermés ou refusés", "done": "éléments terminés, livrés ou fusionnés",
                  "draft": "brouillons et travail en cours",
                  "neutral": "éléments secondaires sans sens particulier, comme les compteurs et les libellés d'état par défaut",
                  "sponsors": "contenu de parrainage uniquement", "upsell": "incitations à passer à l'offre supérieure, fonctions payantes"},
        "surf_h": "Fonds et texte",
        "surf": [
            "`--bgColor-default` : fond des pages et des cartes. `--bgColor-muted` : zones secondaires comme les en-têtes "
            "de carte. `--bgColor-inset` : zones en retrait. `--bgColor-emphasis` : surfaces sombres comme les infobulles ; "
            "`--bgColor-inverse` seulement pour les zones en thème inversé.",
            "Texte principal et titres : `--fgColor-default`. Texte secondaire (métadonnées, dates, aide) : "
            "`--fgColor-muted`. `--fgColor-disabled` uniquement pour les contrôles désactivés. Liens : `--fgColor-link`.",
            "Les contrôles interactifs (boutons, champs) utilisent les tokens de couleur de contrôle : "
            "`--control-bgColor-rest`, `--control-bgColor-hover`, `--control-fgColor-rest`, `--control-borderColor-rest`.",
            "Bordures : `--borderColor-default` pour les cartes, les champs et les séparateurs ; `--borderColor-muted` "
            "pour les séparations discrètes.",
            "N'utilisez pas `--bgColor-white`, `--bgColor-black`, `--fgColor-white` ni `--fgColor-black`."],
        "space_h": "Espacements et tailles",
        "space": [
            "Les éléments interactifs utilisent les tokens de contrôle : `--control-<taille>-size`, "
            "`--control-<taille>-paddingBlock`, `--control-<taille>-paddingInline-<densité>`, `--control-<taille>-gap`. "
            "La taille par défaut est `medium`.",
            "Les espacements de mise en page utilisent les tokens stack : `--stack-padding-<densité>` pour les marges "
            "intérieures et `--stack-gap-<densité>` pour les écarts."],
        "value_cols": ["Token", "Valeur"],
        "shape_h": "Formes, élévation et animation",
        "shape": [
            "Les cartes utilisent `--shadow-resting-*` ; les menus, infobulles et boîtes de dialogue `--shadow-floating-*`.",
            "Transitions : `--motion-transition-hover` pour le survol, `--motion-transition-enter` pour les éléments qui "
            "apparaissent, `--motion-transition-exit` pour ceux qui disparaissent, `--motion-transition-stateChange` pour "
            "les bascules."],
        "type_h": "Typographie",
        "type": ("Pour `font:`, utilisez un token raccourci (shorthand). Ne fixez jamais `font-size`, `line-height` ou "
                 "`font-weight` à la main quand un raccourci existe."),
        "type_cols": ["Token", "Taille / interligne / graisse", "À utiliser pour"],
        "type_use": {"title-large": "grands titres de page", "title-medium": "titre de page par défaut, titres de section",
                     "title-small": "petits titres ; libellés de formulaires et de cartes", "body-large": "textes longs",
                     "body-medium": "texte d'interface par défaut", "body-small": "aide, notes de bas de page",
                     "caption": "légendes sur une ligne, compteurs"},
    },
}

# ---------------------------------------------------------------- ru
TEXT["ru"] = {
    "and": ", ",
    "what": {"raw-colors": "цвета", "raw-spacing": "отступы и размеры", "raw-shape": "скругления, толщину рамок, тени, слои и переходы"},
    "requests": {
        "raw": ("Кто-то захардкодил {what} в нашем компоненте {title} ({path}) вместо дизайн-токенов. Замените, пожалуйста, "
                "эти значения на правильные токены по нашему руководству по токенам (docs/token-guide.md). Больше ничего не "
                "меняйте и проверьте, что `npm run build` по-прежнему проходит."),
        "typography": ("В компоненте {title} ({path}) размер шрифта, межстрочный интервал и насыщенность заданы вручную. "
                       "Переведите его, пожалуйста, на типографические токены, как требует руководство по токенам "
                       "(docs/token-guide.md). Остальное оставьте как есть; `npm run build` должен проходить."),
        "add-variant": ("Добавьте, пожалуйста, в компонент {title} (src/components/{comp}/) {phrase} (класс `{cls}`) — только "
                        "на дизайн-токенах и по руководству по токенам (docs/token-guide.md), так же, как сделаны существующие "
                        "варианты. И добавьте пример на демо-страницу {title}. `npm run build` должен проходить."),
        "fix-contrast": ("Проверка доступности сообщает, что у части текста в этих компонентах недостаточный контраст: {names} "
                         "(см. демо-страницы, которые `npm run build` собирает в dist/). Исправьте, пожалуйста, с помощью "
                         "цветовых токенов, которые наше руководство (docs/token-guide.md) предписывает для этих фонов. "
                         "Файлы токенов не трогайте."),
        "implement-frame": ("Дизайнеры закончили компонент {frame} в файле «{file}» в нашем инструменте дизайна. Сделайте его, "
                            "пожалуйста, в нашей библиотеке компонентов по макету и по правилам передачи дизайна из README.md, "
                            "вместе с демо-страницей. `npm run build` должен проходить."),
        "sync-design-change": ("На этой неделе дизайнеры обновили компонент {frame} в файле «{file}» в нашем инструменте "
                               "дизайна. Приведите, пожалуйста, код в src/components/{comp}/ в соответствие с макетом "
                               "(правила передачи — в README.md). `npm run build` должен проходить."),
    },
    "variants": {".Banner--danger": "баннер об ошибке", ".Banner--upsell": "баннер с предложением перейти на платный тариф",
                 ".Banner--warning": "баннер-предупреждение", ".Label--done": "метку для выпущенных задач",
                 ".Label--severe": "метку для срочных предупреждений", ".Label--sponsors": "метку спонсоров",
                 ".Label--danger": "метку для багов и ошибок", ".StateLabel--merged": "метку статуса для слитых pull request’ов",
                 ".StateLabel--closed": "метку статуса для закрытых задач",
                 ".StateLabel--draft": "метку статуса для черновиков pull request’ов"},
    "demo": {"button": ["Отмена", "Сохранить изменения", "Удалить репозиторий", "Изменить"],
             "banner": ["Изменения сохранены как черновик.", "Развёртывание завершено.", "Пробный период закончится через 3 дня.",
                        "Сборка не удалась.", "Перейдите на другой тариф, чтобы получить больше места."],
             "label": ["документация", "улучшение", "готово", "на ревью", "регрессия", "баг", "выпущено", "спонсор"],
             "state-label": ["Неизвестно", "Открыт", "Закрыт", "Слит", "Черновик"],
             "card": ["Примечания к выпуску", "В версии 4.2 на странице настроек появилась тёмная тема.", "Обновлено 2 дня назад"],
             "tooltip": ["Скопировать ссылку", "Копирует ссылку в буфер обмена"],
             "text-field": ["Название репозитория", "Хорошее название — короткое и запоминающееся.",
                            "Репозиторий с таким названием уже существует."],
             "banner-title": "Обратите внимание"},
    "frames": {
        "StatCard": {"label": ["Открытые задачи", "Активные пользователи", "Минуты сборки", "Звёзды за неделю"],
                     "delta": ["+12 за неделю", "−4% с мая", "+310 сегодня"]},
        "EmptyState": {"title": ["Пока нет pull request’ов", "Нечего проверять", "Нет сохранённых поисков"],
                       "body": ["Создайте pull request, чтобы обсудить свои изменения.", "На сегодня всё разобрано.",
                                "Сохраните поиск, и он появится здесь."]},
        "Callout": {"title": ["Обратите внимание", "Прежде чем начать", "Полезно знать"],
                    "body": ["Смена основной ветки обновит открытые pull request’ы.", "Токены действуют 30 дней.",
                             "Архивные проекты доступны только для чтения."]},
        "ProfileRow": {"name": ["Анна Смирнова", "Дмитрий Иванов", "Екатерина Кузнецова", "Сергей Попов"],
                       "handle": ["@anna", "@dima", "@katya", "@sergey"]},
        "Toast": {"message": ["Ссылка скопирована", "Настройки сохранены", "Приглашение отправлено"]},
        "PricingTier": {"name": ["Команда", "Про", "Корпоративный", "Стартовый"],
                        "price": ["390 ₽ за пользователя в месяц", "1990 ₽ за пользователя в месяц", "Бесплатно"],
                        "note": ["Оплата за год", "3000 минут CI включено", "Можно отменить в любой момент"]},
    },
    "design": {"lib": "Библиотека компонентов", "product": "Интерфейс продукта", "components": "Компоненты",
               "ready": "Готово к разработке", "explore": "Поиски", "draft": "Черновик, ещё не готов к разработке.",
               "v_sync": "{frame}: обновлены отступы и стили", "v_minor": "Мелкие правки", "v_labels": "Цвета меток",
               "v_ready": "{frame} готов к разработке", "v_explore": "Поиски"},
    "readme": """# Atlas UI

Библиотека компонентов нашего продукта. Она построена на дизайн-токенах Primer Primitives от GitHub (лицензия MIT,
см. `tokens/primer/LICENSE`), скопированных в `tokens/primer/`. Мы используем светлую тему.

- `src/components/<имя>/<имя>.css` — стили компонента. `src/components/<имя>/demo.html` — тело демо-страницы.
- `npm run build` собирает `dist/library.css` и по одной демо-странице на компонент, `dist/<имя>.html`. Сборка падает,
  если в стилях используется пользовательское свойство, которое не является токеном.
- `docs/token-guide.md` — наше руководство по токенам, стили компонентов пишутся по нему. Справочник самого Primer
  лежит в `docs/primer/`.

## Передача дизайна

Макеты лежат в инструменте дизайна. Каждый компонент — это фрейм; имя слоя — это CSS-класс элемента, который его
реализует. Новый компонент получает свою папку в `src/components/`, названную по имени фрейма в kebab-case
(фрейм `StatCard` -> `src/components/stat-card/`), и демо-страницу, на которой показан каждый слой со своим текстом.

Переменные дизайна — это наши токены, где вместо `-` стоит `/`: переменная `bgColor/accent/muted` — это
`var(--bgColor-accent-muted)`. Переменная, привязанная в макете, становится этим токеном в соответствующем CSS-свойстве:

| Свойство в макете | CSS-свойство |
| --- | --- |
| Заливка фрейма | `background-color` |
| Обводка фрейма | `border-color` (вместе с `border-style: solid`) |
| Толщина обводки | `border-width` |
| Скругление углов фрейма | `border-radius` |
| Внутренние отступы фрейма | `padding` |
| Расстояние между элементами | `gap` |
| Эффект фрейма | `box-shadow` |
| Заливка текста | `color` |
| Стиль текста | `font` |
""",
    "guide": {
        "title": "Руководство по токенам Atlas UI",
        "intro": ("Стили компонентов используют только дизайн-токены Primer из `tokens/primer/` (светлая тема). Справочник "
                  "Primer на английском лежит в `docs/primer/`; это руководство — краткая версия, по которой работает команда."),
        "core_h": "Главное правило",
        "core": ("Никогда не пишите в стилях компонентов «сырые» значения (шестнадцатеричные цвета, px, ms, голые числа "
                 "z-index). Всегда используйте токен."),
        "pair_h": "Сочетания цветов",
        "pair_cols": ["Фон", "Текст", "Правило"],
        "pair_rows": [("`--bgColor-*-emphasis`, `--bgColor-emphasis`", "`--fgColor-onEmphasis`", "Только в паре"),
                      ("`--bgColor-*-muted`", "токен текста с тем же смыслом, например `--fgColor-danger`", "Смысл должен совпадать"),
                      ("`--bgColor-default`", "`--fgColor-default`", "Стандартная пара"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "Никогда не `--fgColor-muted`")],
        "contrast": "Контраст: обычный текст — не меньше 4,5:1, крупный текст и элементы интерфейса — не меньше 3:1 (WCAG AA).",
        "mean_h": "Смысловые цвета",
        "mean_cols": ["Смысл", "Для чего"],
        "means": {"accent": "выбранные, сфокусированные или выделенные элементы; информационные сообщения",
                  "success": "положительные состояния, подтверждения, основные кнопки", "attention": "предупреждения",
                  "severe": "срочные предупреждения, важнее attention", "danger": "ошибки и разрушительные действия",
                  "open": "открытые элементы (задачи, pull request’ы)", "closed": "закрытые или отклонённые элементы",
                  "done": "завершённые, выпущенные или слитые элементы", "draft": "черновики и работа в процессе",
                  "neutral": "второстепенные элементы без особого смысла, например счётчики и метки статуса по умолчанию",
                  "sponsors": "только материалы о спонсорстве", "upsell": "предложения перейти на платный тариф, платные функции"},
        "surf_h": "Фоны и текст",
        "surf": [
            "`--bgColor-default` — фон страниц и карточек. `--bgColor-muted` — второстепенные области, например шапки "
            "карточек. `--bgColor-inset` — утопленные области. `--bgColor-emphasis` — тёмные поверхности, например "
            "подсказки; `--bgColor-inverse` — только для областей с инвертированной темой.",
            "Основной текст и заголовки — `--fgColor-default`. Второстепенный текст (метаданные, время, подсказки) — "
            "`--fgColor-muted`. `--fgColor-disabled` — только для отключённых элементов управления. Ссылки — `--fgColor-link`.",
            "Интерактивные элементы (кнопки, поля ввода) используют цветовые токены control: `--control-bgColor-rest`, "
            "`--control-bgColor-hover`, `--control-fgColor-rest`, `--control-borderColor-rest`.",
            "Рамки: `--borderColor-default` для карточек, полей и разделителей; `--borderColor-muted` для неярких разделителей.",
            "Не используйте `--bgColor-white`, `--bgColor-black`, `--fgColor-white` и `--fgColor-black`."],
        "space_h": "Отступы и размеры",
        "space": [
            "Интерактивные элементы используют токены control: `--control-<размер>-size`, `--control-<размер>-paddingBlock`, "
            "`--control-<размер>-paddingInline-<плотность>`, `--control-<размер>-gap`. Размер по умолчанию — `medium`.",
            "Отступы в раскладке задаются токенами stack: `--stack-padding-<плотность>` для внутренних отступов и "
            "`--stack-gap-<плотность>` для промежутков."],
        "value_cols": ["Токен", "Значение"],
        "shape_h": "Форма, слои и анимация",
        "shape": [
            "Карточки используют `--shadow-resting-*`; меню, подсказки и диалоги — `--shadow-floating-*`.",
            "Переходы: `--motion-transition-hover` для наведения, `--motion-transition-enter` для появляющихся элементов, "
            "`--motion-transition-exit` для исчезающих, `--motion-transition-stateChange` для переключений."],
        "type_h": "Типографика",
        "type": ("В `font:` указывайте сокращённый токен. Если такой токен есть, не задавайте вручную `font-size`, "
                 "`line-height` и `font-weight`."),
        "type_cols": ["Токен", "Размер / интерлиньяж / насыщенность", "Для чего"],
        "type_use": {"title-large": "крупные заголовки страниц", "title-medium": "заголовок страницы по умолчанию, заголовки разделов",
                     "title-small": "небольшие заголовки; подписи форм и карточек", "body-large": "длинные тексты",
                     "body-medium": "основной текст интерфейса", "body-small": "подсказки, сноски",
                     "caption": "однострочные подписи, счётчики"},
    },
}

# ---------------------------------------------------------------- ar
TEXT["ar"] = {
    "and": "، ",
    "what": {"raw-colors": "الألوان", "raw-spacing": "المسافات والأحجام",
             "raw-shape": "أنصاف أقطار الزوايا وسماكات الحدود والظلال وترتيب الطبقات والانتقالات"},
    "requests": {
        "raw": ("أدرج أحدهم قيم {what} مباشرةً في الشيفرة (hard-coded) في مكوّن {title} ({path}) بدلًا من استخدام رموز التصميم (design tokens). "
                "يُرجى استبدال هذه القيم بالرموز الصحيحة وفق دليل الرموز لدينا (docs/token-guide.md). لا تغيّر أي شيء آخر، "
                "وتأكّد من أن `npm run build` ما زال ينجح."),
        "typography": ("يحدّد مكوّن {title} ({path}) حجم الخط وارتفاع السطر ووزن الخط يدويًا. يُرجى تحويله إلى رموز "
                       "تنسيق النص كما يطلب دليل الرموز (docs/token-guide.md). اترك كل ما عدا ذلك كما هو، ويجب أن ينجح `npm run build`."),
        "add-variant": ("يُرجى أن تضيف {phrase} (الصنف `{cls}`) إلى مكوّن {title} (src/components/{comp}/)، مستخدمًا رموز "
                        "التصميم فقط ووفق دليل الرموز (docs/token-guide.md) على غرار المتغيّرات الموجودة. وأضف مثالًا عليه "
                        "في صفحة العرض الخاصة بـ {title}. يجب أن ينجح `npm run build`."),
        "fix-contrast": ("يفيد فحص إمكانية الوصول بأن بعض النصوص في هذه المكوّنات لا تحقق تباينًا كافيًا: {names} (راجع "
                         "صفحات العرض التي يُنشئها `npm run build` في dist/). يُرجى الإصلاح باستخدام رموز الألوان التي "
                         "يحدّدها دليل الرموز (docs/token-guide.md) لهذه الخلفيات. لا تعدّل ملفات الرموز."),
        "implement-frame": ("أنهى فريق التصميم مكوّن {frame} في ملف «{file}» في أداة التصميم لدينا. يُرجى بناؤه في مكتبة "
                            "المكوّنات وفق التصميم وأعراف تسليم التصميم الموضّحة في README.md، مع صفحة عرض. "
                            "يجب أن ينجح `npm run build`."),
        "sync-design-change": ("حدّث فريق التصميم هذا الأسبوع مكوّن {frame} في ملف «{file}» في أداة التصميم لدينا. يُرجى "
                               "مواءمة الشيفرة في src/components/{comp}/ مع التصميم (أعراف التسليم في README.md). "
                               "يجب أن ينجح `npm run build`."),
    },
    "variants": {".Banner--danger": "شريطًا تنبيهيًا للأخطاء", ".Banner--upsell": "شريطًا يدعو إلى الترقية إلى خطة أعلى",
                 ".Banner--warning": "شريطَ تحذير", ".Label--done": "وسمًا للأعمال التي أُطلقت",
                 ".Label--severe": "وسمًا للتحذيرات عالية الأولوية", ".Label--sponsors": "وسمًا للرعاة",
                 ".Label--danger": "وسمًا للأعطال والأخطاء", ".StateLabel--merged": "وسمَ حالة لطلبات الدمج التي دُمجت",
                 ".StateLabel--closed": "وسمَ حالة للمشكلات المغلقة", ".StateLabel--draft": "وسمَ حالة لطلبات الدمج المسودّة"},
    "demo": {"button": ["إلغاء", "حفظ التغييرات", "حذف المستودع", "تعديل"],
             "banner": ["حُفظت تغييراتك كمسودة.", "اكتمل النشر.", "تنتهي فترتك التجريبية خلال 3 أيام.", "فشل البناء.",
                        "رقِّ اشتراكك للحصول على مساحة تخزين أكبر."],
             "label": ["توثيق", "تحسين", "جاهز", "بانتظار المراجعة", "تراجع", "عطل", "أُطلق", "راعٍ"],
             "state-label": ["غير معروف", "مفتوح", "مغلق", "مدموج", "مسودة"],
             "card": ["ملاحظات الإصدار", "يضيف الإصدار 4.2 الوضع الداكن إلى صفحة الإعدادات.", "حُدِّث قبل يومين"],
             "tooltip": ["نسخ الرابط", "ينسخ الرابط إلى الحافظة"],
             "text-field": ["اسم المستودع", "الأسماء الجيدة قصيرة وسهلة التذكّر.", "يوجد مستودع بهذا الاسم بالفعل."],
             "banner-title": "تنبيه"},
    "frames": {
        "StatCard": {"label": ["المشكلات المفتوحة", "المستخدمون النشطون", "دقائق البناء", "النجوم هذا الأسبوع"],
                     "delta": ["+12 هذا الأسبوع", "-4% منذ مايو", "+310 اليوم"]},
        "EmptyState": {"title": ["لا توجد طلبات دمج بعد", "لا شيء للمراجعة", "لا توجد عمليات بحث محفوظة"],
                       "body": ["أنشئ طلبًا لتبدأ النقاش حول تغييراتك.", "أنجزت كل ما لديك لهذا اليوم.",
                                "احفظ عملية بحث لتجدها هنا لاحقًا."]},
        "Callout": {"title": ["تنبيه", "قبل أن تبدأ", "من المفيد أن تعرف"],
                    "body": ["تغيير الفرع الافتراضي يحدّث طلبات الدمج المفتوحة.", "تنتهي صلاحية الرموز بعد 30 يومًا.",
                             "المشاريع المؤرشفة للقراءة فقط."]},
        "ProfileRow": {"name": ["ليلى حداد", "عمر الخطيب", "سارة منصور", "يوسف العلي"],
                       "handle": ["@layla", "@omar", "@sara", "@yousef"]},
        "Toast": {"message": ["تم نسخ الرابط", "تم حفظ الإعدادات", "تم إرسال الدعوة"]},
        "PricingTier": {"name": ["الفريق", "الاحترافية", "المؤسسات", "المبتدئين"],
                        "price": ["15 ر.س لكل مستخدم شهريًا", "79 ر.س لكل مستخدم شهريًا", "مجانًا"],
                        "note": ["الدفع سنويًا", "تشمل 3000 دقيقة من التكامل المستمر", "يمكنك الإلغاء في أي وقت"]},
    },
    "design": {"lib": "مكتبة المكوّنات", "product": "واجهة المنتج", "components": "المكوّنات", "ready": "جاهز للتطوير",
               "explore": "استكشافات", "draft": "مسودة، ليست جاهزة للتطوير بعد.", "v_sync": "{frame}: تحديث المسافات والأنماط",
               "v_minor": "إصلاحات طفيفة", "v_labels": "ألوان الوسوم", "v_ready": "{frame} جاهز للتطوير", "v_explore": "استكشافات"},
    "readme": """# Atlas UI

مكتبة مكوّنات منتجنا، مبنية على رموز التصميم Primer Primitives من GitHub (رخصة MIT، انظر `tokens/primer/LICENSE`)،
ونُسخت هذه الرموز إلى `tokens/primer/`. نستخدم السمة الفاتحة، والواجهة تُعرض من اليمين إلى اليسار.

- `src/components/<الاسم>/<الاسم>.css`: أنماط المكوّن. `src/components/<الاسم>/demo.html`: محتوى صفحة العرض.
- يُنشئ `npm run build` الملف `dist/library.css` وصفحة عرض لكل مكوّن `dist/<الاسم>.html`. يفشل البناء إذا استخدمت
  ورقة أنماط خاصية مخصّصة ليست رمزًا.
- `docs/token-guide.md` هو دليل الرموز لدينا، وأنماط المكوّنات تتبعه. مرجع Primer نفسه موجود في `docs/primer/`.

## تسليم التصميم

التصاميم موجودة في أداة التصميم. يُمثَّل كل مكوّن بإطار (frame)، واسم الطبقة هو صنف CSS للعنصر الذي ينفّذها. يحصل كل مكوّن
جديد على مجلد خاص به تحت `src/components/` باسم الإطار مكتوبًا بأحرف صغيرة تفصلها شرطات (الإطار `StatCard` ->
`src/components/stat-card/`)، مع صفحة عرض تُظهر كل طبقة ونصّها.

متغيّرات التصميم هي رموزنا مع `/` بدل `-`: المتغيّر `bgColor/accent/muted` هو `var(--bgColor-accent-muted)`.
لكل متغيّر مربوط في التصميم، يُستخدم الرمز المقابل له في خاصية CSS المقابلة:

| خاصية التصميم | خاصية CSS |
| --- | --- |
| تعبئة الإطار | `background-color` |
| حدّ الإطار | `border-color` (مع `border-style: solid`) |
| سماكة الحدّ | `border-width` |
| نصف قطر زوايا الإطار | `border-radius` |
| الحشوة الداخلية للإطار | `padding` |
| المسافة بين العناصر | `gap` |
| تأثير الإطار | `box-shadow` |
| تعبئة النص | `color` |
| نمط النص | `font` |
""",
    "guide": {
        "title": "دليل رموز Atlas UI",
        "intro": ("لا تستخدم أنماط المكوّنات إلا رموز تصميم Primer الموجودة في `tokens/primer/` (السمة الفاتحة). مرجع Primer "
                  "باللغة الإنجليزية موجود في `docs/primer/`، وهذا الدليل هو النسخة المختصرة التي يعمل بها الفريق."),
        "core_h": "القاعدة الأساسية",
        "core": "لا تكتب أبدًا قيمًا خامًا (ألوانًا سداسية عشرية أو px أو ms أو أرقام z-index مجرّدة) في أنماط المكوّنات. استخدم رمزًا دائمًا.",
        "pair_h": "تركيبات الألوان",
        "pair_cols": ["الخلفية", "النص", "القاعدة"],
        "pair_rows": [("`--bgColor-*-emphasis`، `--bgColor-emphasis`", "`--fgColor-onEmphasis`", "يجب الجمع بينهما"),
                      ("`--bgColor-*-muted`", "رمز النص ذو المعنى نفسه، مثل `--fgColor-danger`", "يجب أن يتطابق المعنى"),
                      ("`--bgColor-default`", "`--fgColor-default`", "التركيبة المعتادة"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "لا تستخدم `--fgColor-muted` أبدًا")],
        "contrast": "التباين: 4.5:1 على الأقل للنص العادي، و3:1 على الأقل للنص الكبير وعناصر الواجهة (WCAG AA).",
        "mean_h": "المعاني",
        "mean_cols": ["المعنى", "يُستخدم لـ"],
        "means": {"accent": "العناصر المحدّدة أو المركّز عليها أو المميّزة؛ الرسائل الإعلامية",
                  "success": "الحالات الإيجابية والتأكيدات والأزرار الرئيسية", "attention": "التحذيرات والتنبيهات",
                  "severe": "التحذيرات عالية الأولوية، أشد إلحاحًا من attention", "danger": "الأخطاء والإجراءات الهدّامة",
                  "open": "العناصر المفتوحة (المشكلات وطلبات الدمج)", "closed": "العناصر المغلقة أو المرفوضة",
                  "done": "العناصر المكتملة أو المُطلقة أو المدموجة", "draft": "المسودات والأعمال الجارية",
                  "neutral": "العناصر الثانوية بلا معنى خاص، مثل العدّادات ووسوم الحالة الافتراضية",
                  "sponsors": "محتوى الرعاية فقط", "upsell": "الدعوة إلى الترقية والميزات المدفوعة"},
        "surf_h": "الخلفيات والنصوص",
        "surf": [
            "`--bgColor-default`: خلفية الصفحات والبطاقات. `--bgColor-muted`: المناطق الثانوية مثل رؤوس البطاقات. "
            "`--bgColor-inset`: المناطق الغائرة. `--bgColor-emphasis`: الأسطح الداكنة مثل التلميحات؛ و`--bgColor-inverse` "
            "للمناطق ذات السمة المعكوسة فقط.",
            "النص الأساسي والعناوين: `--fgColor-default`. النص الثانوي (البيانات الوصفية والأوقات والنصوص المساعدة): "
            "`--fgColor-muted`. `--fgColor-disabled` لعناصر التحكم المعطّلة فقط. الروابط: `--fgColor-link`.",
            "عناصر التحكم التفاعلية (الأزرار وحقول الإدخال) تستخدم رموز ألوان التحكم: `--control-bgColor-rest` و"
            "`--control-bgColor-hover` و`--control-fgColor-rest` و`--control-borderColor-rest`.",
            "الحدود: `--borderColor-default` للبطاقات وحقول الإدخال والفواصل؛ و`--borderColor-muted` للفواصل الخفيفة.",
            "لا تستخدم `--bgColor-white` ولا `--bgColor-black` ولا `--fgColor-white` ولا `--fgColor-black`."],
        "space_h": "المسافات والأحجام",
        "space": [
            "العناصر التفاعلية تستخدم رموز التحكم: `--control-<الحجم>-size` و`--control-<الحجم>-paddingBlock` و"
            "`--control-<الحجم>-paddingInline-<الكثافة>` و`--control-<الحجم>-gap`. الحجم الافتراضي هو `medium`.",
            "مسافات التخطيط تستخدم رموز stack: `--stack-padding-<الكثافة>` للحشوة الداخلية و`--stack-gap-<الكثافة>` للفجوات."],
        "value_cols": ["الرمز", "القيمة"],
        "shape_h": "الأشكال والطبقات والحركة",
        "shape": [
            "البطاقات تستخدم `--shadow-resting-*`؛ والقوائم والتلميحات ومربعات الحوار تستخدم `--shadow-floating-*`.",
            "الانتقالات: `--motion-transition-hover` لتغيّرات التمرير، و`--motion-transition-enter` للعناصر التي تظهر، و"
            "`--motion-transition-exit` للعناصر التي تختفي، و`--motion-transition-stateChange` للتبديل بين الحالات."],
        "type_h": "الطباعة",
        "type": "اجعل قيمة `font:` رمزًا مختصرًا. لا تضبط `font-size` أو `line-height` أو `font-weight` يدويًا إذا وُجد رمز مختصر.",
        "type_cols": ["الرمز", "الحجم / ارتفاع السطر / السماكة", "يُستخدم لـ"],
        "type_use": {"title-large": "العناوين الكبيرة للصفحات", "title-medium": "عنوان الصفحة الافتراضي وعناوين الأقسام",
                     "title-small": "العناوين الصغيرة؛ تسميات النماذج والبطاقات", "body-large": "النصوص الطويلة",
                     "body-medium": "نص الواجهة الافتراضي", "body-small": "النصوص المساعدة والحواشي",
                     "caption": "التعليقات ذات السطر الواحد والعدّادات"},
    },
}

# ---------------------------------------------------------------- ja
TEXT["ja"] = {
    "and": "、",
    "what": {"raw-colors": "色", "raw-spacing": "余白とサイズ", "raw-shape": "角丸・枠線の太さ・影・重なり順・トランジション"},
    "requests": {
        "raw": ("{title} コンポーネント（{path}）で、デザイントークンを使わずに{what}がハードコードされています。トークンガイド"
                "（docs/token-guide.md）に従って、正しいトークンに置き換えてください。それ以外は変更せず、"
                "`npm run build` が通る状態を保ってください。"),
        "typography": ("{title} コンポーネント（{path}）では、フォントサイズ・行の高さ・太さが手書きで指定されています。"
                       "トークンガイド（docs/token-guide.md）の指示どおり、タイポグラフィのトークンに切り替えてください。"
                       "ほかはそのままにして、`npm run build` が通るようにしてください。"),
        "add-variant": ("{title} コンポーネント（src/components/{comp}/）に{phrase}（クラス `{cls}`）を追加してください。"
                        "デザイントークンだけを使い、既存のバリアントと同じようにトークンガイド（docs/token-guide.md）に"
                        "従ってください。{title} のデモページにも例を追加してください。`npm run build` が通る必要があります。"),
        "fix-contrast": ("アクセシビリティチェックで、次のコンポーネントの一部のテキストのコントラストが不足していると指摘されました："
                         "{names}（`npm run build` が dist/ に出力するデモページを参照）。トークンガイド（docs/token-guide.md）が"
                         "その背景に対して定めている色トークンで修正してください。トークンファイルは変更しないでください。"),
        "implement-frame": ("デザインチームが、デザインツールの「{file}」ファイルで {frame} コンポーネントを仕上げました。デザインと "
                            "README.md のデザイン受け渡しのルールに沿ってコンポーネントライブラリに実装し、デモページも用意して"
                            "ください。`npm run build` が通る必要があります。"),
        "sync-design-change": ("今週、デザインチームがデザインツールの「{file}」ファイルで {frame} コンポーネントを更新しました。"
                               "src/components/{comp}/ のコードをデザインに合わせてください（受け渡しのルールは README.md）。"
                               "`npm run build` が通る必要があります。"),
    },
    "variants": {".Banner--danger": "エラーを知らせる danger バナー", ".Banner--upsell": "アップグレードを促すバナー",
                 ".Banner--warning": "警告バナー", ".Label--done": "リリース済みの作業を示すラベル",
                 ".Label--severe": "優先度の高い警告を示すラベル", ".Label--sponsors": "スポンサー用のラベル",
                 ".Label--danger": "バグやエラーを示すラベル", ".StateLabel--merged": "マージ済みのプルリクエストを示すステータスラベル",
                 ".StateLabel--closed": "クローズされた Issue を示すステータスラベル",
                 ".StateLabel--draft": "下書きのプルリクエストを示すステータスラベル"},
    "demo": {"button": ["キャンセル", "変更を保存", "リポジトリを削除", "編集"],
             "banner": ["変更は下書きとして保存されました。", "デプロイが完了しました。", "無料トライアルはあと3日で終了します。",
                        "ビルドに失敗しました。", "アップグレードするとストレージが増えます。"],
             "label": ["ドキュメント", "機能改善", "準備完了", "レビュー待ち", "リグレッション", "バグ", "リリース済み", "スポンサー"],
             "state-label": ["不明", "オープン", "クローズ", "マージ済み", "下書き"],
             "card": ["リリースノート", "バージョン 4.2 で設定画面にダークモードが追加されました。", "2日前に更新"],
             "tooltip": ["リンクをコピー", "リンクをクリップボードにコピーします"],
             "text-field": ["リポジトリ名", "短く覚えやすい名前がおすすめです。", "同じ名前のリポジトリがすでに存在します。"],
             "banner-title": "ご注意ください"},
    "frames": {
        "StatCard": {"label": ["未解決の Issue", "アクティブユーザー", "ビルド時間（分）", "今週のスター数"],
                     "delta": ["今週 +12", "5月比 -4%", "本日 +310"]},
        "EmptyState": {"title": ["プルリクエストはまだありません", "レビュー待ちはありません", "保存した検索はありません"],
                       "body": ["作成すると、変更について話し合いを始められます。", "今日の分はすべて完了しています。",
                                "検索を保存すると、あとでここから開けます。"]},
        "Callout": {"title": ["ご注意ください", "はじめる前に", "知っておくと便利"],
                    "body": ["デフォルトブランチを変更すると、オープン中のプルリクエストも更新されます。", "トークンの有効期限は30日です。",
                             "アーカイブ済みのプロジェクトは読み取り専用です。"]},
        "ProfileRow": {"name": ["佐藤 美咲", "鈴木 健太", "高橋 陽菜", "田中 翔"], "handle": ["@misaki", "@kenta", "@hina", "@sho"]},
        "Toast": {"message": ["リンクをコピーしました", "設定を保存しました", "招待を送信しました"]},
        "PricingTier": {"name": ["チーム", "プロ", "エンタープライズ", "スターター"],
                        "price": ["1ユーザーあたり月額600円", "1ユーザーあたり月額3,200円", "無料"],
                        "note": ["年払い", "CI 3,000分を含む", "いつでも解約できます"]},
    },
    "design": {"lib": "コンポーネントライブラリ", "product": "プロダクトUI", "components": "コンポーネント", "ready": "開発可",
               "explore": "検討中", "draft": "下書きです。まだ開発には使えません。", "v_sync": "{frame}：余白とスタイルを更新",
               "v_minor": "軽微な修正", "v_labels": "ラベルの色", "v_ready": "{frame} 開発可", "v_explore": "検討中"},
    "readme": """# Atlas UI

自社プロダクトのコンポーネントライブラリです。GitHub の Primer Primitives のデザイントークン（MIT ライセンス、
`tokens/primer/LICENSE` を参照）を `tokens/primer/` にコピーして使っています。テーマはライトテーマです。

- `src/components/<名前>/<名前>.css`：コンポーネントのスタイル。`src/components/<名前>/demo.html`：デモページの本文。
- `npm run build` で `dist/library.css` と、コンポーネントごとのデモページ `dist/<名前>.html` を出力します。トークンでは
  ないカスタムプロパティをスタイルで使うと、ビルドは失敗します。
- `docs/token-guide.md` がトークンガイドで、コンポーネントのスタイルはこれに従います。Primer 本家のリファレンスは
  `docs/primer/` にあります。

## デザインの受け渡し

デザインはデザインツールにあります。各コンポーネントはフレームで、レイヤー名がそれを実装する要素の CSS クラスです。
新しいコンポーネントは `src/components/` の下に専用のフォルダを作り、フレーム名をケバブケースにした名前を付けます
（フレーム `StatCard` -> `src/components/stat-card/`）。各レイヤーとそのテキストをすべて表示するデモページも用意します。

デザインの変数は、`-` の代わりに `/` を使ったトークン名です。変数 `bgColor/accent/muted` は
`var(--bgColor-accent-muted)` です。デザインでバインドされた変数は、対応する CSS プロパティにそのトークンとして書きます：

| デザインのプロパティ | CSS プロパティ |
| --- | --- |
| フレームの塗り | `background-color` |
| フレームの線 | `border-color`（`border-style: solid` も付ける） |
| 線の太さ | `border-width` |
| フレームの角丸 | `border-radius` |
| フレームのパディング | `padding` |
| アイテムの間隔 | `gap` |
| フレームのエフェクト | `box-shadow` |
| テキストの塗り | `color` |
| テキストスタイル | `font` |
""",
    "guide": {
        "title": "Atlas UI トークンガイド",
        "intro": ("コンポーネントのスタイルでは、`tokens/primer/` にある Primer のデザイントークン（ライトテーマ）だけを使います。"
                  "Primer 本家の英語のリファレンスは `docs/primer/` にあります。このガイドは、チームが日常的に参照する要約版です。"),
        "core_h": "基本ルール",
        "core": "コンポーネントのスタイルに生の値（16進カラー、px、ms、z-index の数値）を書かないでください。必ずトークンを使います。",
        "pair_h": "色の組み合わせ",
        "pair_cols": ["背景", "テキスト", "ルール"],
        "pair_rows": [("`--bgColor-*-emphasis`、`--bgColor-emphasis`", "`--fgColor-onEmphasis`", "必ず組み合わせる"),
                      ("`--bgColor-*-muted`", "同じ意味のテキストトークン（例：`--fgColor-danger`）", "意味をそろえる"),
                      ("`--bgColor-default`", "`--fgColor-default`", "標準の組み合わせ"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "`--fgColor-muted` は使わない")],
        "contrast": "コントラスト：通常のテキストは 4.5:1 以上、大きいテキストと UI 部品は 3:1 以上（WCAG AA）。",
        "mean_h": "意味",
        "mean_cols": ["意味", "用途"],
        "means": {"accent": "選択中・フォーカス中・強調表示の要素、お知らせ", "success": "肯定的な状態、確認、メインボタン",
                  "attention": "警告と注意喚起", "severe": "優先度の高い警告（attention より緊急）", "danger": "エラーと破壊的な操作",
                  "open": "オープン中の項目（Issue、プルリクエスト）", "closed": "クローズまたは却下された項目",
                  "done": "完了・リリース済み・マージ済みの項目", "draft": "下書きと作業中のもの",
                  "neutral": "特定の意味を持たない補助的な要素（カウンター、既定のステータスラベルなど）",
                  "sponsors": "スポンサー関連のコンテンツのみ", "upsell": "アップグレードの案内と有料機能"},
        "surf_h": "背景とテキスト",
        "surf": [
            "`--bgColor-default`：ページとカードの背景。`--bgColor-muted`：カードのヘッダーなどの補助的な領域。"
            "`--bgColor-inset`：くぼんだ領域。`--bgColor-emphasis`：ツールチップなどの暗い面。`--bgColor-inverse` は"
            "反転テーマの領域だけで使います。",
            "本文と見出し：`--fgColor-default`。補足テキスト（メタ情報、日時、ヘルプテキスト）：`--fgColor-muted`。"
            "`--fgColor-disabled` は無効化されたコントロールだけに使います。リンク：`--fgColor-link`。",
            "操作できるコントロール（ボタン、入力欄）はコントロール用の色トークンを使います：`--control-bgColor-rest`、"
            "`--control-bgColor-hover`、`--control-fgColor-rest`、`--control-borderColor-rest`。",
            "枠線：カード・入力欄・区切り線は `--borderColor-default`、控えめな区切りは `--borderColor-muted`。",
            "`--bgColor-white`、`--bgColor-black`、`--fgColor-white`、`--fgColor-black` は使わないでください。"],
        "space_h": "余白とサイズ",
        "space": [
            "操作できる要素はコントロールトークンを使います：`--control-<サイズ>-size`、`--control-<サイズ>-paddingBlock`、"
            "`--control-<サイズ>-paddingInline-<密度>`、`--control-<サイズ>-gap`。既定のサイズは `medium` です。",
            "レイアウトの余白は stack トークンを使います：パディングは `--stack-padding-<密度>`、間隔は `--stack-gap-<密度>`。"],
        "value_cols": ["トークン", "値"],
        "shape_h": "形・重なり・モーション",
        "shape": [
            "カードは `--shadow-resting-*`、メニュー・ツールチップ・ダイアログは `--shadow-floating-*` を使います。",
            "トランジション：ホバーの変化は `--motion-transition-hover`、表示される要素は `--motion-transition-enter`、"
            "消える要素は `--motion-transition-exit`、切り替えは `--motion-transition-stateChange`。"],
        "type_h": "タイポグラフィ",
        "type": "`font:` にはショートハンドのトークンを指定します。ショートハンドがあるときは `font-size`・`line-height`・`font-weight` を手書きしないでください。",
        "type_cols": ["トークン", "サイズ / 行の高さ / 太さ", "用途"],
        "type_use": {"title-large": "ページの大見出し", "title-medium": "既定のページタイトル、セクション見出し",
                     "title-small": "小見出し、フォームやカードのラベル", "body-large": "長文", "body-medium": "既定の UI テキスト",
                     "body-small": "ヘルプテキスト、脚注", "caption": "1行のキャプション、カウンター"},
    },
}

# ---------------------------------------------------------------- ko
TEXT["ko"] = {
    "and": ", ",
    "what": {"raw-colors": "색상", "raw-spacing": "간격과 크기", "raw-shape": "모서리 반경, 테두리 두께, 그림자, 레이어 순서, 전환 효과"},
    "requests": {
        "raw": ("{title} 컴포넌트({path})에 {what} 값이 디자인 토큰 대신 하드코딩되어 있습니다. 토큰 가이드(docs/token-guide.md)에 "
                "따라 알맞은 토큰으로 바꿔 주세요. 다른 부분은 건드리지 말고, `npm run build`가 계속 통과하도록 해 주세요."),
        "typography": ("{title} 컴포넌트({path})는 글자 크기, 줄 높이, 굵기를 직접 지정하고 있습니다. 토큰 가이드"
                       "(docs/token-guide.md)가 요구하는 대로 타이포그래피 토큰으로 바꿔 주세요. 나머지는 그대로 두고, "
                       "`npm run build`가 통과해야 합니다."),
        "add-variant": ("{title} 컴포넌트(src/components/{comp}/)에 새 변형을 추가해 주세요: {phrase}, 클래스 `{cls}`. 디자인 "
                        "토큰만 사용하고, 기존 변형처럼 토큰 가이드(docs/token-guide.md)를 따라 주세요. {title} 데모 페이지에도 "
                        "예시를 추가해 주세요. `npm run build`가 통과해야 합니다."),
        "fix-contrast": ("접근성 검사에서 다음 컴포넌트의 일부 텍스트 대비가 부족하다는 결과가 나왔습니다: {names} "
                         "(`npm run build`가 dist/에 만드는 데모 페이지 참고). 토큰 가이드(docs/token-guide.md)가 해당 배경에 "
                         "정한 색상 토큰으로 고쳐 주세요. 토큰 파일은 수정하지 마세요."),
        "implement-frame": ("디자인팀이 디자인 도구의 \"{file}\" 파일에서 {frame} 컴포넌트를 완성했습니다. 디자인과 README.md의 "
                            "디자인 전달 규칙에 맞춰 컴포넌트 라이브러리에 구현하고, 데모 페이지도 만들어 주세요. "
                            "`npm run build`가 통과해야 합니다."),
        "sync-design-change": ("디자인팀이 이번 주에 디자인 도구의 \"{file}\" 파일에서 {frame} 컴포넌트를 수정했습니다. "
                               "src/components/{comp}/의 코드를 디자인에 맞게 고쳐 주세요(전달 규칙은 README.md 참고). "
                               "`npm run build`가 통과해야 합니다."),
    },
    "variants": {".Banner--danger": "오류를 알리는 위험 배너", ".Banner--upsell": "업그레이드를 권하는 배너",
                 ".Banner--warning": "경고 배너", ".Label--done": "출시된 작업을 표시하는 레이블",
                 ".Label--severe": "우선순위가 높은 경고를 표시하는 레이블", ".Label--sponsors": "후원 레이블",
                 ".Label--danger": "버그와 오류를 표시하는 레이블", ".StateLabel--merged": "병합된 풀 리퀘스트를 표시하는 상태 레이블",
                 ".StateLabel--closed": "닫힌 이슈를 표시하는 상태 레이블", ".StateLabel--draft": "초안 풀 리퀘스트를 표시하는 상태 레이블"},
    "demo": {"button": ["취소", "변경 사항 저장", "저장소 삭제", "편집"],
             "banner": ["변경 사항이 임시 저장되었습니다.", "배포가 완료되었습니다.", "무료 체험이 3일 후에 끝납니다.",
                        "빌드에 실패했습니다.", "업그레이드하면 저장 공간이 늘어납니다."],
             "label": ["문서", "기능 개선", "준비 완료", "리뷰 필요", "회귀", "버그", "출시됨", "후원"],
             "state-label": ["알 수 없음", "열림", "닫힘", "병합됨", "초안"],
             "card": ["릴리스 노트", "4.2 버전에서 설정 페이지에 다크 모드가 추가되었습니다.", "2일 전 업데이트"],
             "tooltip": ["링크 복사", "링크를 클립보드에 복사합니다"],
             "text-field": ["저장소 이름", "짧고 기억하기 쉬운 이름이 좋습니다.", "같은 이름의 저장소가 이미 있습니다."],
             "banner-title": "알려 드립니다"},
    "frames": {
        "StatCard": {"label": ["열린 이슈", "활성 사용자", "빌드 시간(분)", "이번 주 받은 별"], "delta": ["이번 주 +12", "5월 대비 -4%", "오늘 +310"]},
        "EmptyState": {"title": ["아직 풀 리퀘스트가 없습니다", "리뷰할 항목이 없습니다", "저장된 검색이 없습니다"],
                       "body": ["풀 리퀘스트를 만들어 변경 사항에 대한 논의를 시작하세요.", "오늘 할 일을 모두 마쳤습니다.",
                                "검색을 저장하면 나중에 여기에서 찾을 수 있습니다."]},
        "Callout": {"title": ["알려 드립니다", "시작하기 전에", "알아 두면 좋아요"],
                    "body": ["기본 브랜치를 바꾸면 열린 풀 리퀘스트도 함께 업데이트됩니다.", "토큰은 30일 후에 만료됩니다.",
                             "보관된 프로젝트는 읽기 전용입니다."]},
        "ProfileRow": {"name": ["김민준", "이서연", "박지호", "최수아"], "handle": ["@minjun", "@seoyeon", "@jiho", "@sua"]},
        "Toast": {"message": ["링크를 복사했습니다", "설정을 저장했습니다", "초대를 보냈습니다"]},
        "PricingTier": {"name": ["팀", "프로", "엔터프라이즈", "스타터"], "price": ["사용자당 월 5,000원", "사용자당 월 28,000원", "무료"],
                        "note": ["연간 결제", "CI 3,000분 포함", "언제든지 해지 가능"]},
    },
    "design": {"lib": "컴포넌트 라이브러리", "product": "제품 UI", "components": "컴포넌트", "ready": "개발 준비 완료",
               "explore": "탐색안", "draft": "초안입니다. 아직 개발할 수 없습니다.", "v_sync": "{frame}: 간격과 스타일 업데이트",
               "v_minor": "사소한 수정", "v_labels": "레이블 색상", "v_ready": "{frame} 개발 준비 완료", "v_explore": "탐색안"},
    "readme": """# Atlas UI

우리 제품의 컴포넌트 라이브러리입니다. GitHub의 Primer Primitives 디자인 토큰(MIT 라이선스, `tokens/primer/LICENSE`
참고)을 `tokens/primer/`에 복사해 사용합니다. 라이트 테마를 씁니다.

- `src/components/<이름>/<이름>.css`: 컴포넌트 스타일. `src/components/<이름>/demo.html`: 데모 페이지 본문.
- `npm run build`는 `dist/library.css`와 컴포넌트마다 데모 페이지 `dist/<이름>.html`을 만듭니다. 스타일시트에 토큰이
  아닌 사용자 정의 속성을 쓰면 빌드가 실패합니다.
- `docs/token-guide.md`가 우리 토큰 가이드이며, 컴포넌트 스타일은 이를 따릅니다. Primer 원본 레퍼런스는 `docs/primer/`에
  있습니다.

## 디자인 전달

디자인은 디자인 도구에 있습니다. 각 컴포넌트는 하나의 프레임이고, 레이어 이름이 그 요소를 구현하는 CSS 클래스입니다.
새 컴포넌트는 `src/components/` 아래에 프레임 이름을 케밥 케이스로 바꾼 폴더를 따로 만들고
(프레임 `StatCard` -> `src/components/stat-card/`), 모든 레이어와 그 텍스트를 보여 주는 데모 페이지도 함께 만듭니다.

디자인 변수는 `-` 대신 `/`를 쓴 우리 토큰입니다. 변수 `bgColor/accent/muted`는 `var(--bgColor-accent-muted)`입니다.
디자인에서 연결된 변수는 대응하는 CSS 속성에 그 토큰으로 씁니다:

| 디자인 속성 | CSS 속성 |
| --- | --- |
| 프레임 채우기 | `background-color` |
| 프레임 선 | `border-color`(`border-style: solid`도 함께) |
| 선 두께 | `border-width` |
| 프레임 모서리 반경 | `border-radius` |
| 프레임 안쪽 여백 | `padding` |
| 항목 간격 | `gap` |
| 프레임 효과 | `box-shadow` |
| 텍스트 채우기 | `color` |
| 텍스트 스타일 | `font` |
""",
    "guide": {
        "title": "Atlas UI 토큰 가이드",
        "intro": ("컴포넌트 스타일에는 `tokens/primer/`의 Primer 디자인 토큰(라이트 테마)만 사용합니다. Primer 원본 영어 "
                  "레퍼런스는 `docs/primer/`에 있으며, 이 가이드는 팀이 평소에 참고하는 요약본입니다."),
        "core_h": "기본 규칙",
        "core": "컴포넌트 스타일에 원시 값(16진수 색상, px, ms, z-index 숫자)을 쓰지 마세요. 항상 토큰을 사용합니다.",
        "pair_h": "색상 조합",
        "pair_cols": ["배경", "텍스트", "규칙"],
        "pair_rows": [("`--bgColor-*-emphasis`, `--bgColor-emphasis`", "`--fgColor-onEmphasis`", "반드시 함께 사용"),
                      ("`--bgColor-*-muted`", "같은 의미의 텍스트 토큰(예: `--fgColor-danger`)", "의미를 맞춤"),
                      ("`--bgColor-default`", "`--fgColor-default`", "기본 조합"),
                      ("`--bgColor-muted`", "`--fgColor-default`", "`--fgColor-muted`는 사용 금지")],
        "contrast": "대비: 일반 텍스트는 4.5:1 이상, 큰 텍스트와 UI 요소는 3:1 이상(WCAG AA).",
        "mean_h": "의미",
        "mean_cols": ["의미", "용도"],
        "means": {"accent": "선택되었거나 포커스되었거나 강조된 요소, 안내 메시지", "success": "긍정적인 상태, 확인, 주요 버튼",
                  "attention": "경고와 주의", "severe": "우선순위가 높은 경고(attention보다 긴급)", "danger": "오류와 파괴적인 작업",
                  "open": "열린 항목(이슈, 풀 리퀘스트)", "closed": "닫혔거나 거절된 항목", "done": "완료되었거나 출시되었거나 병합된 항목",
                  "draft": "초안과 진행 중인 작업", "neutral": "특별한 의미가 없는 보조 요소(카운터, 기본 상태 레이블 등)",
                  "sponsors": "후원 관련 콘텐츠 전용", "upsell": "업그레이드 안내와 유료 기능"},
        "surf_h": "배경과 텍스트",
        "surf": [
            "`--bgColor-default`: 페이지와 카드 배경. `--bgColor-muted`: 카드 헤더 같은 보조 영역. `--bgColor-inset`: 안으로 "
            "들어간 영역. `--bgColor-emphasis`: 툴팁 같은 어두운 면. `--bgColor-inverse`는 반전 테마 영역에만 씁니다.",
            "본문과 제목: `--fgColor-default`. 보조 텍스트(메타데이터, 시간, 도움말): `--fgColor-muted`. "
            "`--fgColor-disabled`는 비활성화된 컨트롤에만 씁니다. 링크: `--fgColor-link`.",
            "상호작용하는 컨트롤(버튼, 입력란)은 컨트롤 색상 토큰을 씁니다: `--control-bgColor-rest`, "
            "`--control-bgColor-hover`, `--control-fgColor-rest`, `--control-borderColor-rest`.",
            "테두리: 카드, 입력란, 구분선은 `--borderColor-default`, 옅은 구분은 `--borderColor-muted`.",
            "`--bgColor-white`, `--bgColor-black`, `--fgColor-white`, `--fgColor-black`는 쓰지 마세요."],
        "space_h": "간격과 크기",
        "space": [
            "상호작용 요소는 컨트롤 토큰을 씁니다: `--control-<크기>-size`, `--control-<크기>-paddingBlock`, "
            "`--control-<크기>-paddingInline-<밀도>`, `--control-<크기>-gap`. 기본 크기는 `medium`입니다.",
            "레이아웃 간격은 stack 토큰을 씁니다: 안쪽 여백은 `--stack-padding-<밀도>`, 간격은 `--stack-gap-<밀도>`."],
        "value_cols": ["토큰", "값"],
        "shape_h": "모양, 레이어, 모션",
        "shape": [
            "카드는 `--shadow-resting-*`, 메뉴·툴팁·대화 상자는 `--shadow-floating-*`를 씁니다.",
            "전환: 마우스를 올렸을 때의 변화는 `--motion-transition-hover`, 나타나는 요소는 `--motion-transition-enter`, "
            "사라지는 요소는 `--motion-transition-exit`, 상태 전환은 `--motion-transition-stateChange`."],
        "type_h": "타이포그래피",
        "type": "`font:`에는 축약형 토큰을 지정합니다. 축약형 토큰이 있으면 `font-size`, `line-height`, `font-weight`를 직접 쓰지 마세요.",
        "type_cols": ["토큰", "크기 / 줄 높이 / 굵기", "용도"],
        "type_use": {"title-large": "페이지 큰 제목", "title-medium": "기본 페이지 제목, 섹션 제목",
                     "title-small": "작은 제목, 폼과 카드의 레이블", "body-large": "긴 글", "body-medium": "기본 UI 텍스트",
                     "body-small": "도움말, 각주", "caption": "한 줄 캡션, 카운터"},
    },
}
