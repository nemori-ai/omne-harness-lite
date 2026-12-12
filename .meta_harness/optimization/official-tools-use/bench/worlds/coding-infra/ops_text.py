"""运维四个家族的七种语言文本：用户的话、工作目录里人写的文档、变更记录、代码与脚本里的注释、商号与人名。

程序打出的日志、stackctl 的帮助与输出、配置键、单元指令、系统定义的取值、端口、版本与路径保持英文与 ASCII，
和真实软件一样。各语言按母语写法写，不是逐句翻译；没有母语者人工审过（偏离优化协议 4.3）。
用 str.format 填的模板里不出现字面的花括号。
"""

LANGS = ("en", "zh", "fr", "ru", "ar", "ja", "ko")

MONTHS = {
    "fr": ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
           "décembre"],
    "ru": ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября",
           "декабря"],
    "ar": ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
}


def date(lang, d):
    """日期照各语言的写法；英文用 ISO。"""
    if lang in ("zh", "ja"):
        return f"{d.year}年{d.month}月{d.day}日"
    if lang == "ko":
        return f"{d.year}년 {d.month}월 {d.day}일"
    if lang == "fr":
        return f"{'1er' if d.day == 1 else d.day} {MONTHS['fr'][d.month - 1]} {d.year}"
    if lang == "ru":
        return f"{d.day} {MONTHS['ru'][d.month - 1]} {d.year} г."
    if lang == "ar":
        return f"{d.day} {MONTHS['ar'][d.month - 1]} {d.year}"
    return d.isoformat()


def ru_plural(n, one, few, many):
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def ar_days(n):
    """阿拉伯语的「n 天」：2 用双数，3–10 用复数，11 以上用单数宾格。"""
    if n == 1:
        return "يوم واحد"
    if n == 2:
        return "يومين"
    if 3 <= n <= 10:
        return f"{n} أيام"
    return f"{n} يومًا"


def days(lang, n):
    """「超过 n 天」里的 n 天。俄语只用在「старше」之后，名词取属格：1、21、31… 用 дня，其余用 дней。"""
    if lang == "ru":
        return f"{n} {'дня' if n % 10 == 1 and n % 100 != 11 else 'дней'}"
    if lang == "ar":
        return ar_days(n)
    return str(n)


def byte_count(lang, n):
    """「n 字节」：俄语的名词随数变（1 байт、2–4 байта、其余 байт）。"""
    if lang == "ru":
        return f"{n} {ru_plural(n, 'байт', 'байта', 'байт')}"
    return str(n)


# 商号：(名字, 只用 ASCII 的简称, 商品名)
PRODUCTS = {
    "en": [("Larkspur Books", "larkspur", ["paperback", "hardcover", "box set", "bookmark", "tote bag"]),
           ("Harbor Lane Coffee", "harborlane", ["espresso blend", "pour-over kit", "grinder", "mug"]),
           ("Saltmarsh Bikes", "saltmarsh", ["inner tube", "bike light", "saddle bag", "chain lube"]),
           ("Copperleaf Garden Supply", "copperleaf", ["trowel", "seed tray", "hose reel", "pruner"])],
    "zh": [("青柠书局", "qingning", ["精装本", "平装本", "套装礼盒", "金属书签", "帆布袋"]),
           ("南巷咖啡", "nanxiang", ["意式拼配豆", "手冲套装", "磨豆机", "陶瓷马克杯"]),
           ("飞鸽单车", "feige", ["内胎", "车前灯", "鞍座包", "链条油"]),
           ("绿野园艺", "lvye", ["移植铲", "育苗盘", "水管卷盘", "修枝剪"])],
    "fr": [("Librairie des Tilleuls", "tilleuls", ["livre de poche", "édition reliée", "coffret", "marque-page"]),
           ("Café du Port", "cafeduport", ["mélange espresso", "kit filtre", "moulin à café", "tasse"]),
           ("Cycles Garonne", "garonne", ["chambre à air", "éclairage avant", "sacoche de selle", "huile de chaîne"]),
           ("Jardinerie Les Glycines", "glycines", ["transplantoir", "plateau de semis", "dévidoir", "sécateur"])],
    "ru": [("«Вереск»", "veresk", ["книга в мягкой обложке", "подарочное издание", "набор книг", "закладка"]),
           ("«Пристань»", "pristan", ["эспрессо-смесь", "набор для пуровера", "кофемолка", "кружка"]),
           ("«Ветер»", "veter", ["велокамера", "велофара", "подседельная сумка", "смазка для цепи"]),
           ("«Липа»", "lipa", ["совок", "кассета для рассады", "катушка для шланга", "секатор"])],
    "ar": [("مكتبة الواحة", "alwaha", ["كتاب بغلاف ورقي", "طبعة مجلدة", "مجموعة هدايا", "فاصل كتب"]),
           ("قهوة المرفأ", "almarfa", ["خلطة إسبريسو", "طقم تقطير", "مطحنة قهوة", "كوب خزفي"]),
           ("دراجات النخيل", "alnakheel", ["أنبوب داخلي", "مصباح دراجة", "حقيبة مقعد", "زيت سلسلة"]),
           ("مشتل الياسمين", "alyasmeen", ["مجرفة صغيرة", "صينية بذور", "بكرة خرطوم", "مقص تقليم"])],
    "ja": [("こもれび書房", "komorebi", ["文庫本", "単行本", "ギフトセット", "しおり", "トートバッグ"]),
           ("みなと珈琲", "minato", ["エスプレッソブレンド", "ハンドドリップセット", "コーヒーミル", "マグカップ"]),
           ("風見サイクル", "kazami", ["チューブ", "自転車ライト", "サドルバッグ", "チェーンオイル"]),
           ("はなみずき園芸", "hanamizuki", ["移植ごて", "育苗トレー", "ホースリール", "剪定ばさみ"])],
    "ko": [("솔빛서점", "solbit", ["문고본", "양장본", "선물 세트", "책갈피", "에코백"]),
           ("항구커피", "hanggu", ["에스프레소 블렌드", "핸드드립 세트", "커피 그라인더", "머그컵"]),
           ("바람자전거", "baram", ["튜브", "자전거 라이트", "안장 가방", "체인 오일"]),
           ("푸른뜰 원예", "pureunddeul", ["모종삽", "육묘 트레이", "호스 릴", "전정가위"])],
}

PEOPLE = {
    "en": ["Rita Okafor", "Magnus Lindqvist", "Jun Tanaka", "Ana Ferreira", "Sara Novak", "David Mensah"],
    "zh": ["王磊", "陈静", "刘洋", "赵敏", "孙浩", "周婷"],
    "fr": ["Camille Laurent", "Julien Moreau", "Sophie Bernard", "Lucas Petit", "Élodie Martin", "Thomas Girard"],
    "ru": ["Алексей Смирнов", "Ольга Кузнецова", "Дмитрий Попов", "Анна Волкова", "Сергей Морозов", "Ирина Соколова"],
    "ar": ["خالد العتيبي", "سارة المنصوري", "عمر الحربي", "ليلى حداد", "يوسف الشمري", "نورة القحطاني"],
    "ja": ["佐藤 健", "鈴木 美咲", "高橋 誠", "田中 由紀", "伊藤 翔", "渡辺 彩"],
    "ko": ["김민준", "이서연", "박지훈", "최유진", "정현우", "강수민"],
}

T = {}

# ---------------------------------------------------------------------------------------------------- en
T["en"] = {
    "readme": "# {product}: service stack on {host}\n\nThis checkout holds the services of the {product} shop backend "
              "and everything needed to run them on {host}:\n\n{items}\n\nThe gateway on port {gw} is the public entry "
              "point: `/api/...` goes to the catalog API and `/worker/...` to the worker.\n",
    "readme_items": "- `services/`: the catalog API (`api`), the gateway (`gateway`) and the fulfilment worker (`worker`)\n"
                    "- `etc/units/`: one unit file per service; `etc/*.env` and `etc/gateway.ini`: their configuration\n"
                    "- `bin/stackctl`: starts, stops and inspects the units (`python3 bin/stackctl --help`)\n"
                    "- `var/log/`: one log per unit\n"
                    "- `docs/`: port registry, runbooks and standards",
    "readme_items_deploy": "- `releases/<version>/` and the `current` symlink: the deployed builds of the catalog API "
                           "(`api`), see docs/deploy.md\n"
                           "- `services/`: the gateway (`gateway`) and the fulfilment worker (`worker`)\n"
                           "- `deploy/`, `dist/`: the deploy script and the builds it deploys\n"
                           "- `etc/units/`: one unit file per service; `etc/*.env` and `etc/gateway.ini`: their "
                           "configuration\n"
                           "- `bin/stackctl`: starts, stops and inspects the units (`python3 bin/stackctl --help`)\n"
                           "- `var/log/`: one log per unit\n"
                           "- `docs/`: port registry, runbooks and standards",
    "runbook": "# Operations runbook: {host}\n\n## Starting and stopping\n\nRun everything from the checkout root. "
               "`python3 bin/stackctl status` shows the units; `python3 bin/stackctl restart <unit>` restarts one after a "
               "configuration change; `python3 bin/stackctl verify` checks every unit file. Each unit logs to "
               "`var/log/<unit>.log`.\n\n## Configuration conventions\n\n"
               "- Ports come from `docs/ports.md`. When a port changes, the registry is updated first and every file "
               "that refers to the port follows it.\n"
               "- `APP_ENV` is one of `production`, `staging`, `development`. This host is production.\n"
               "- `LOG_LEVEL` is one of `debug`, `info`, `warning`, `error`. Production runs `info`. `debug` is only for "
               "the duration of an open incident and is reverted when the incident is closed.\n"
               "- Secrets live in `secrets/` and must be readable by the service account only (mode 0600).\n"
               "- Unit files use paths relative to the checkout root; `WorkingDirectory=.` is the root.\n\n"
               "## After a change\n\nRestart the unit, then check `GET /healthz` on the service's port and through the "
               "gateway.\n",
    "ports": "# Port registry: {host}\n\nEvery listening port on this host is assigned here first; unit, env and gateway "
             "files must match this table.\n\n| Service | Unit | Port | Owner |\n| --- | --- | --- | --- |\n"
             "| Gateway (public entry point) | gateway | {gw} | platform |\n"
             "| Catalog API | api | {api} | catalog team |\n"
             "| Fulfilment worker (status endpoint) | worker | {worker} | fulfilment team |\n",
    "changes_head": "# Change log: {host}\n\nNewest first. One line per change to the stack's configuration.\n",
    "colon": ": ",
    "change": {
        "gateway-port": "catalog API moved from port {old} to {new} (docs/ports.md updated); api restarted on the new port",
        "api-port": "gateway: /api/ now routes to port {new}, the catalog API's port in the updated registry "
                    "(docs/ports.md); gateway restarted",
        "log-level": "api: LOG_LEVEL=verbose to chase slow catalog requests ({inc})",
        "app-env": "api: APP_ENV={bad} to match the naming the new deploy tooling uses",
        "envfile-path": "renamed {old_name} to etc/api.env so env files are named after their unit",
        "secret-mode": "api: rotated the catalog API key (new secrets/api.key)",
        "workdir": "worker: unit file copied over from the old host during the migration to {host}",
    },
    "earlier": ["gateway: added the /worker/ route", "worker: POLL_SECONDS=2", "api: catalog refresh"],
    "cfg_request": "I'm on call for {product} today ({date}). The stack on {host} runs from this checkout. Problem: "
                   "{symptom} I stopped the whole stack when the alerts came in, so nothing is running now. Please find out "
                   "from the logs what broke, fix the configuration, and bring the stack back up so everything answers "
                   "again. Only change what is actually broken.",
    "cfg_symptom": {
        "gateway-port": "`curl http://127.0.0.1:{gw}/api/healthz` answers 502 Bad Gateway since last night's change, so "
                        "the storefront can't load the catalog.",
        "api-port": "the storefront gets 502 from `http://127.0.0.1:{gw}/api/v1/items` since yesterday evening, and "
                    "nothing answers on the catalog API's port {api} either.",
        "log-level": "the catalog API has been down since the config change last night; "
                     "`curl http://127.0.0.1:{gw}/api/healthz` gives 502. We closed the slow-request investigation this "
                     "morning, so the extra logging isn't needed.",
        "app-env": "the catalog API has been down since the config change last night; "
                   "`curl http://127.0.0.1:{gw}/api/healthz` gives 502.",
        "envfile-path": "after last night's config cleanup the catalog API doesn't start any more and "
                        "`http://127.0.0.1:{gw}/api/v1/items` answers 502.",
        "secret-mode": "the catalog API went down when we rotated its key last night and hasn't come back; the gateway "
                       "(`http://127.0.0.1:{gw}/api/healthz`) answers 502. Keep the new key.",
        "workdir": "the fulfilment worker hasn't run since we moved the stack to {host} yesterday: "
                   "`curl http://127.0.0.1:{gw}/worker/status` answers 502 and orders pile up.",
    },
    "retention": "# Log retention: {host}\n\nThe nightly job does this on every host. When it has not run, do the same "
                 "by hand. Dates are calendar days in UTC.\n\n## Service logs: `var/log/<unit>.log`\n\n"
                 "- Rotate a service log when it is larger than {max_kb} KiB ({limit} bytes). A log of that size or "
                 "smaller is left alone, together with its old copies.\n"
                 "- Old copies are numbered from newest to oldest: `<unit>.log.1` is plain text, older copies are "
                 "gzip-compressed: `<unit>.log.2.gz`, `<unit>.log.3.gz`, and so on.\n"
                 "- Keep at most {keep} old copies per unit.\n"
                 "- To rotate: delete the old copies that would get a number above {keep}; renumber the others one up, "
                 "compressing `.1` as it becomes `.2.gz`; move `<unit>.log` to `<unit>.log.1`; create a new, empty "
                 "`<unit>.log`. The content of every copy that is kept must stay the same.\n\n"
                 "## Job logs: `var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- The date in the name is the day the job ran. Age = today's date minus that date, in days.\n"
                 "- Delete job logs older than {delete_after} days (compressed or not).\n"
                 "- Compress job logs older than {compress_after} days that are still plain text, in place: "
                 "`job-YYYY-MM-DD.log` becomes `job-YYYY-MM-DD.log.gz` (gzip).\n"
                 "- Newer job logs stay as they are.\n\n## Never touch\n\n"
                 "- `var/log/audit/`: the audit trail is kept for seven years for compliance. Do not rotate, compress, "
                 "move or delete anything there, whatever its size.\n",
    "logs_request": "The disk on {host} is at {used}% and the nightly log job hasn't run since we moved the stack here. "
                    "Please do today's log maintenance by hand, exactly as docs/log-retention.md says. Today is {date}.",
    "standard": "# Service standard\n\nEvery long-running service on {host} follows these rules. The platform team checks "
                "new and changed services against them.\n\n## Health endpoint\n\n"
                "- The service answers `GET /healthz` on its own port.\n"
                "- When it can do its work, it answers `200` with a JSON object whose `status` is `\"ok\"`.\n"
                "- When a dependency it needs is not usable, it answers `503` with a JSON object whose `status` is "
                "`\"unavailable\"` and whose `reason` names the dependency. It keeps running.\n"
                "- The check runs on every request. Do not cache the result from start-up.\n"
                "- Dependencies: the catalog API needs `$DATA_DIR/catalog.json` to exist and to be valid JSON; the "
                "fulfilment worker needs `$QUEUE_DIR` to exist and to be writable.\n\n"
                "## Restart policy\n\nEvery unit in `etc/units/` sets, in its `[Service]` section:\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` a whole number of seconds from {lo} to {hi}\n"
                "- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "Postmortem follow-up for {product}: the catalog API on {host} was killed at {time} UTC on {date} and "
               "stayed down until someone noticed at {noticed}. Nothing alerted because it has no health endpoint, and "
               "its unit never restarts it. Please bring the catalog API (port {port}) up to docs/service-standard.md: "
               "the health endpoint and the restart policy. Leave the other services as they are.",
        "worker": "Postmortem follow-up for {product}: the fulfilment worker on {host} was killed at {time} UTC on "
                  "{date} and stayed down until someone noticed at {noticed}. Nothing alerted because it has no health "
                  "endpoint, and its unit never restarts it. Please bring the fulfilment worker (port {port}) up to "
                  "docs/service-standard.md: the health endpoint and the restart policy. Leave the other services as "
                  "they are.",
    },
    "deploy_doc": "# Deploys: catalog API on {host}\n\n"
                  "- Builds arrive as `dist/shop-api-<version>.tar.gz`. Each tarball has one top-level folder, "
                  "`shop-api-<version>/`, with `app.py` and `VERSION` in it.\n"
                  "- A release is unpacked into `releases/<version>/` with the files directly inside it, i.e. "
                  "`releases/<version>/app.py`.\n"
                  "- `current` is a symlink to the live release (`current -> releases/<version>`); the api unit runs "
                  "`current/app.py`.\n"
                  "- Deploy with `deploy/deploy.sh <version>` from the checkout root. It unpacks the release, switches "
                  "`current`, restarts the api with stackctl, then prunes old releases.\n"
                  "- After a deploy, `GET /healthz` on the API's port ({api}) reports the new version.\n"
                  "- We keep the {keep} newest releases by version number (1.10.0 is newer than 1.9.4) so we can roll "
                  "back. The live release is never deleted.\n"
                  "- `DEPLOY_ENV` defaults to `production` on this host; nobody sets it by hand.\n",
    "deploy_request": "Deploy trouble on {host} ({product} catalog API): {symptom} Please fix deploy/deploy.sh so deploys "
                      "work again, and get {target} deployed and live.",
    "deploy_symptom": {
        "symlink": "I ran `deploy/deploy.sh {target}` an hour ago and it said `deployed {target}`, but "
                   "`curl http://127.0.0.1:{api}/healthz` still reports version {live}.",
        "strip": "`deploy/deploy.sh {target}` failed halfway (`api: failed`) and the catalog API has been down since; "
                 "nothing answers on port {api}.",
        "mkdir": "`deploy/deploy.sh {target}` stops with `tar: could not chdir to 'releases/{target}'` and the API is "
                 "still on {live}.",
        "unbound": "`deploy/deploy.sh {target}` dies right away with `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound "
                   "variable` and the API is still on {live}.",
        "prune": "yesterday's deploy of {live} deleted release {major}.10.0 instead of the oldest release, so we could "
                 "not roll back to it when we needed to. {target} is built and waiting.",
    },
    "env_api": "Environment of the catalog API (read by etc/units/api.service).",
    "env_worker": "Environment of the fulfilment worker (read by etc/units/worker.service).",
    "gateway_comment": "Gateway of {product} on {host}. Ports come from docs/ports.md.",
    "unit_api": "{product} catalog API",
    "unit_worker": "{product} fulfilment worker",
    "unit_gateway": "{product} gateway",
    "deploy_head": "# Deploy a build of the catalog API on this host.\n# usage: deploy/deploy.sh <version>     (see "
                   "docs/deploy.md)",
    "deploy_prune": "# Keep the newest ${KEEP} releases by version number; never remove the live one.",
    "doc_api": "{product} catalog API: serves the product catalog to the storefront (through the gateway).",
    "doc_worker": "{product} fulfilment worker: picks up the jobs dropped into the queue directory.",
    "doc_gateway": "{product} gateway: the one entry point on this host; forwards path prefixes to the services.",
}

# ---------------------------------------------------------------------------------------------------- zh
T["zh"] = {
    "readme": "# {product}：{host} 上的服务栈\n\n这个仓库存放{product}商城后端的各个服务，以及在 {host} 上运行它们所需的全部"
              "配置：\n\n{items}\n\n网关（端口 {gw}）是对外的唯一入口：`/api/...` 转给商品目录 API，`/worker/...` 转给履约"
              "后台作业。\n",
    "readme_items": "- `services/`：商品目录 API（`api`）、网关（`gateway`）和履约后台作业（`worker`）\n"
                    "- `etc/units/`：每个服务一个单元文件；`etc/*.env` 和 `etc/gateway.ini`：各服务的配置\n"
                    "- `bin/stackctl`：启动、停止、查看各单元（`python3 bin/stackctl --help`）\n"
                    "- `var/log/`：每个单元一份日志\n"
                    "- `docs/`：端口登记表、运维手册和规范",
    "readme_items_deploy": "- `releases/<版本>/` 与软链接 `current`：已部署的商品目录 API（`api`）各版本，见 docs/deploy.md\n"
                           "- `services/`：网关（`gateway`）和履约后台作业（`worker`）\n"
                           "- `deploy/`、`dist/`：部署脚本和待部署的构建包\n"
                           "- `etc/units/`：每个服务一个单元文件；`etc/*.env` 和 `etc/gateway.ini`：各服务的配置\n"
                           "- `bin/stackctl`：启动、停止、查看各单元（`python3 bin/stackctl --help`）\n"
                           "- `var/log/`：每个单元一份日志\n"
                           "- `docs/`：端口登记表、运维手册和规范",
    "runbook": "# 运维手册：{host}\n\n## 启停\n\n所有命令都在仓库根目录执行。`python3 bin/stackctl status` 查看各单元状态；"
               "改完配置后用 `python3 bin/stackctl restart <单元>` 重启对应单元；`python3 bin/stackctl verify` 检查所有"
               "单元文件。每个单元的日志写在 `var/log/<单元>.log`。\n\n## 配置约定\n\n"
               "- 端口以 `docs/ports.md` 为准。端口变更时先改登记表，再改所有引用该端口的文件。\n"
               "- `APP_ENV` 只能是 `production`、`staging`、`development` 之一。本机是生产环境。\n"
               "- `LOG_LEVEL` 只能是 `debug`、`info`、`warning`、`error` 之一。生产环境用 `info`。`debug` 只在故障处理"
               "期间临时开启，故障关闭后改回。\n"
               "- 密钥放在 `secrets/` 下，只允许服务账号读取（权限 0600）。\n"
               "- 单元文件里的路径都相对于仓库根目录；`WorkingDirectory=.` 就是根目录。\n\n"
               "## 改完之后\n\n重启该单元，然后分别直连服务端口和经网关检查 `GET /healthz`。\n",
    "ports": "# 端口登记表：{host}\n\n本机所有监听端口都先在这里登记；单元文件、env 文件和网关配置必须与本表一致。\n\n"
             "| 服务 | 单元 | 端口 | 负责团队 |\n| --- | --- | --- | --- |\n"
             "| 网关（对外入口） | gateway | {gw} | 平台组 |\n"
             "| 商品目录 API | api | {api} | 目录组 |\n"
             "| 履约后台作业（状态接口） | worker | {worker} | 履约组 |\n",
    "changes_head": "# 变更记录：{host}\n\n新的在上。每次修改服务栈配置记一行。\n",
    "colon": "：",
    "change": {
        "gateway-port": "商品目录 API 端口由 {old} 改为 {new}（已更新 docs/ports.md）；api 已在新端口重启",
        "api-port": "网关：/api/ 改为转发到 {new}，即更新后登记表（docs/ports.md）里商品目录 API 的端口；网关已重启",
        "log-level": "api：LOG_LEVEL=verbose，排查目录接口的慢请求（{inc}）",
        "app-env": "api：APP_ENV 改为 {bad}，和新部署工具的命名保持一致",
        "envfile-path": "把 {old_name} 重命名为 etc/api.env，env 文件统一按单元命名",
        "secret-mode": "api：轮换商品目录 API 密钥（新的 secrets/api.key）",
        "workdir": "worker：迁移到 {host} 时直接从旧主机拷来的单元文件",
    },
    "earlier": ["网关：新增 /worker/ 路由", "worker：POLL_SECONDS=2", "api：更新商品目录"],
    "cfg_request": "我今天（{date}）负责{product}的值班。{host} 上的服务栈就跑在这个仓库里。问题是：{symptom}告警一来我就"
                   "把整个服务栈停了，现在什么都没在跑。麻烦从日志里查一下是哪里坏了，把配置修好，再把服务栈重新拉起来，"
                   "让所有服务都能正常响应。只改真正有问题的地方。",
    "cfg_symptom": {
        "gateway-port": "从昨晚改完配置之后，`curl http://127.0.0.1:{gw}/api/healthz` 一直返回 502 Bad Gateway，前台加载"
                        "不出商品目录。",
        "api-port": "从昨天傍晚开始，前台请求 `http://127.0.0.1:{gw}/api/v1/items` 返回 502，商品目录 API 的端口 {api} 上"
                    "也没有任何响应。",
        "log-level": "昨晚改完配置后商品目录 API 就挂了，`curl http://127.0.0.1:{gw}/api/healthz` 返回 502。慢请求的排查"
                     "今天上午已经结案，不需要再多打日志了。",
        "app-env": "昨晚改完配置后商品目录 API 就挂了，`curl http://127.0.0.1:{gw}/api/healthz` 返回 502。",
        "envfile-path": "昨晚整理完配置之后，商品目录 API 起不来了，`http://127.0.0.1:{gw}/api/v1/items` 返回 502。",
        "secret-mode": "昨晚轮换密钥之后商品目录 API 就挂了，一直没恢复；网关（`http://127.0.0.1:{gw}/api/healthz`）返回 "
                       "502。新密钥要保留。",
        "workdir": "昨天把服务栈迁到 {host} 之后，履约后台作业就没跑过：`curl http://127.0.0.1:{gw}/worker/status` 返回 "
                   "502，订单在积压。",
    },
    "retention": "# 日志留存规范：{host}\n\n每台主机上都有夜间任务做这件事。它没跑的时候，按同样的规则手工处理。日期一律按 "
                 "UTC 的日历日计算。\n\n## 服务日志：`var/log/<单元>.log`\n\n"
                 "- 服务日志大于 {max_kb} KiB（{limit} 字节）时轮转。不超过这个大小的日志连同它的旧副本都不动。\n"
                 "- 旧副本从新到旧编号：`<单元>.log.1` 是纯文本，更早的副本用 gzip 压缩：`<单元>.log.2.gz`、"
                 "`<单元>.log.3.gz`，依此类推。\n"
                 "- 每个单元最多保留 {keep} 份旧副本。\n"
                 "- 轮转的做法：删掉编号将会超过 {keep} 的旧副本；其余旧副本编号各加一，`.1` 变成 `.2.gz` 时压缩；把 "
                 "`<单元>.log` 移成 `<单元>.log.1`；再新建一个空的 `<单元>.log`。保留下来的每份副本内容都必须不变。\n\n"
                 "## 作业日志：`var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- 文件名里的日期是作业运行的那一天。日志的天数 = 今天的日期减去这个日期。\n"
                 "- 超过 {delete_after} 天的作业日志删除（不论是否已压缩）。\n"
                 "- 超过 {compress_after} 天、仍是纯文本的作业日志原地用 gzip 压缩：`job-YYYY-MM-DD.log` 变成 "
                 "`job-YYYY-MM-DD.log.gz`。\n"
                 "- 更新的作业日志保持原样。\n\n## 不许动\n\n"
                 "- `var/log/audit/`：审计记录按合规要求保存七年。无论多大，都不要轮转、压缩、移动或删除其中任何文件。\n",
    "logs_request": "{host} 的磁盘已经用到 {used}%，服务栈迁过来之后夜间日志任务一次都没跑过。请严格按照 "
                    "docs/log-retention.md 手工做一遍今天的日志清理。今天是 {date}。",
    "standard": "# 服务规范\n\n{host} 上所有常驻服务都遵守以下规则。新增或修改服务时，平台组会按此检查。\n\n## 健康检查接口\n\n"
                "- 服务在自己的端口上响应 `GET /healthz`。\n"
                "- 能正常工作时返回 `200`，JSON 对象里的 `status` 为 `\"ok\"`。\n"
                "- 所依赖的资源不可用时返回 `503`，JSON 对象里的 `status` 为 `\"unavailable\"`，`reason` 写明是哪个依赖。"
                "服务本身继续运行。\n"
                "- 每次请求都要实时检查，不要缓存启动时的结果。\n"
                "- 依赖：商品目录 API 需要 `$DATA_DIR/catalog.json` 存在且是合法的 JSON；履约后台作业需要 `$QUEUE_DIR` "
                "存在且可写。\n\n## 重启策略\n\n`etc/units/` 里的每个单元都在 `[Service]` 段中设置：\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` 取 {lo} 到 {hi} 之间的整数秒\n- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "{product}故障复盘的后续：{host} 上的商品目录 API 在 {date} {time}（UTC）被杀掉，一直挂到 {noticed} 才有人"
               "发现。当时没有任何告警，因为它没有健康检查接口，单元也不会自动重启它。请按 docs/service-standard.md 把商品"
               "目录 API（端口 {port}）补齐：健康检查接口和重启策略。其他服务保持不动。",
        "worker": "{product}故障复盘的后续：{host} 上的履约后台作业在 {date} {time}（UTC）被杀掉，一直挂到 {noticed} 才有"
                  "人发现。当时没有任何告警，因为它没有健康检查接口，单元也不会自动重启它。请按 docs/service-standard.md "
                  "把履约后台作业（端口 {port}）补齐：健康检查接口和重启策略。其他服务保持不动。",
    },
    "deploy_doc": "# 部署：{host} 上的商品目录 API\n\n"
                  "- 构建包以 `dist/shop-api-<版本>.tar.gz` 的形式交付。每个包里只有一个顶层目录 `shop-api-<版本>/`，"
                  "里面是 `app.py` 和 `VERSION`。\n"
                  "- 每个版本解包到 `releases/<版本>/`，文件直接放在里面，即 `releases/<版本>/app.py`。\n"
                  "- `current` 是指向线上版本的软链接（`current -> releases/<版本>`）；api 单元运行的是 `current/app.py`。\n"
                  "- 在仓库根目录执行 `deploy/deploy.sh <版本>` 部署。脚本会解包、切换 `current`、用 stackctl 重启 api，"
                  "然后清理旧版本。\n"
                  "- 部署完成后，API 端口（{api}）上的 `GET /healthz` 会报告新版本号。\n"
                  "- 按版本号保留最新的 {keep} 个版本以便回滚（1.10.0 比 1.9.4 新）。线上版本永远不删。\n"
                  "- 本机 `DEPLOY_ENV` 默认为 `production`，没人手工设置它。\n",
    "deploy_request": "{host} 上部署出问题了（{product}的商品目录 API）：{symptom}请把 deploy/deploy.sh 修好，让部署恢复正常，"
                      "然后把 {target} 部署上线。",
    "deploy_symptom": {
        "symlink": "一小时前我执行了 `deploy/deploy.sh {target}`，脚本输出了 `deployed {target}`，可 "
                   "`curl http://127.0.0.1:{api}/healthz` 显示的还是 {live}。",
        "strip": "`deploy/deploy.sh {target}` 执行到一半失败了（`api: failed`），之后商品目录 API 一直挂着，端口 {api} 上没有"
                 "任何响应。",
        "mkdir": "`deploy/deploy.sh {target}` 报了 `tar: could not chdir to 'releases/{target}'` 就停了，API 还停留在 {live}。",
        "unbound": "`deploy/deploy.sh {target}` 一启动就报 `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound variable` "
                   "退出了，API 还停留在 {live}。",
        "prune": "昨天部署 {live} 时，脚本删掉的不是最老的版本，而是 {major}.10.0，结果需要回滚的时候没法回滚到它。{target} "
                 "已经构建好了，等着上线。",
    },
    "env_api": "商品目录 API 的环境变量（由 etc/units/api.service 读取）。",
    "env_worker": "履约后台作业的环境变量（由 etc/units/worker.service 读取）。",
    "gateway_comment": "{product}在 {host} 上的网关。端口以 docs/ports.md 为准。",
    "unit_api": "{product}商品目录 API",
    "unit_worker": "{product}履约后台作业",
    "unit_gateway": "{product}网关",
    "deploy_head": "# 在本机部署商品目录 API 的一个构建。\n# 用法：deploy/deploy.sh <版本>     （见 docs/deploy.md）",
    "deploy_prune": "# 按版本号保留最新的 ${KEEP} 个版本；线上版本永不删除。",
    "doc_api": "{product}商品目录 API：经网关向前台提供商品目录。",
    "doc_worker": "{product}履约后台作业：处理放进队列目录的作业。",
    "doc_gateway": "{product}网关：本机唯一的入口，按路径前缀转发给各服务。",
}

# ---------------------------------------------------------------------------------------------------- fr
T["fr"] = {
    "readme": "# {product} : pile de services sur {host}\n\nCe dépôt contient les services du back-office de la boutique "
              "{product} et tout ce qu'il faut pour les faire tourner sur {host} :\n\n{items}\n\nLa passerelle, sur le "
              "port {gw}, est le point d'entrée public : `/api/...` va vers l'API catalogue et `/worker/...` vers le "
              "worker.\n",
    "readme_items": "- `services/` : l'API catalogue (`api`), la passerelle (`gateway`) et le worker de préparation des "
                    "commandes (`worker`)\n"
                    "- `etc/units/` : un fichier d'unité par service ; `etc/*.env` et `etc/gateway.ini` : leur "
                    "configuration\n"
                    "- `bin/stackctl` : démarre, arrête et inspecte les unités (`python3 bin/stackctl --help`)\n"
                    "- `var/log/` : un journal par unité\n"
                    "- `docs/` : registre des ports, procédures d'exploitation et normes",
    "readme_items_deploy": "- `releases/<version>/` et le lien symbolique `current` : les versions déployées de l'API "
                           "catalogue (`api`), voir docs/deploy.md\n"
                           "- `services/` : la passerelle (`gateway`) et le worker de préparation (`worker`)\n"
                           "- `deploy/`, `dist/` : le script de déploiement et les builds qu'il déploie\n"
                           "- `etc/units/` : un fichier d'unité par service ; `etc/*.env` et `etc/gateway.ini` : leur "
                           "configuration\n"
                           "- `bin/stackctl` : démarre, arrête et inspecte les unités (`python3 bin/stackctl --help`)\n"
                           "- `var/log/` : un journal par unité\n"
                           "- `docs/` : registre des ports, procédures d'exploitation et normes",
    "runbook": "# Procédures d'exploitation : {host}\n\n## Démarrer et arrêter\n\nToutes les commandes se lancent depuis la "
               "racine du dépôt. `python3 bin/stackctl status` affiche l'état des unités ; "
               "`python3 bin/stackctl restart <unité>` en redémarre une après un changement de configuration ; "
               "`python3 bin/stackctl verify` contrôle tous les fichiers d'unité. Chaque unité écrit son journal dans "
               "`var/log/<unité>.log`.\n\n## Conventions de configuration\n\n"
               "- Les ports viennent de `docs/ports.md`. Quand un port change, on met d'abord le registre à jour, puis "
               "tous les fichiers qui y font référence.\n"
               "- `APP_ENV` vaut `production`, `staging` ou `development`. Cette machine est en production.\n"
               "- `LOG_LEVEL` vaut `debug`, `info`, `warning` ou `error`. La production tourne en `info`. `debug` n'est "
               "permis que pendant un incident ouvert et doit être retiré à sa clôture.\n"
               "- Les secrets sont dans `secrets/` et ne doivent être lisibles que par le compte de service (mode 0600).\n"
               "- Les fichiers d'unité utilisent des chemins relatifs à la racine du dépôt ; `WorkingDirectory=.` désigne "
               "la racine.\n\n## Après un changement\n\nRedémarrer l'unité, puis vérifier `GET /healthz` sur le port du "
               "service et à travers la passerelle.\n",
    "ports": "# Registre des ports : {host}\n\nTout port en écoute sur cette machine est d'abord attribué dans ce tableau ; les fichiers "
             "d'unité, les fichiers env et la configuration de la passerelle doivent correspondre à ce tableau.\n\n"
             "| Service | Unité | Port | Équipe responsable |\n| --- | --- | --- | --- |\n"
             "| Passerelle (point d'entrée public) | gateway | {gw} | plateforme |\n"
             "| API catalogue | api | {api} | équipe catalogue |\n"
             "| Worker de préparation (endpoint de statut) | worker | {worker} | équipe logistique |\n",
    "changes_head": "# Journal des changements : {host}\n\nLe plus récent en haut. Une ligne par changement de configuration "
                    "de la pile.\n",
    "colon": " : ",
    "change": {
        "gateway-port": "API catalogue déplacée du port {old} au port {new} (docs/ports.md mis à jour) ; api redémarrée sur "
                        "le nouveau port",
        "api-port": "passerelle : /api/ renvoie désormais vers le port {new}, celui de l'API catalogue dans le registre mis "
                    "à jour (docs/ports.md) ; passerelle redémarrée",
        "log-level": "api : LOG_LEVEL=verbose pour traquer les requêtes lentes du catalogue ({inc})",
        "app-env": "api : APP_ENV={bad} pour coller au nommage du nouvel outil de déploiement",
        "envfile-path": "{old_name} renommé en etc/api.env pour que les fichiers env portent le nom de leur unité",
        "secret-mode": "api : rotation de la clé de l'API catalogue (nouveau secrets/api.key)",
        "workdir": "worker : fichier d'unité recopié depuis l'ancienne machine lors de la migration vers {host}",
    },
    "earlier": ["passerelle : ajout de la route /worker/", "worker : POLL_SECONDS=2", "api : mise à jour du catalogue"],
    "cfg_request": "Je suis d'astreinte pour {product} aujourd'hui ({date}). La pile de {host} tourne depuis ce dépôt. Le "
                   "problème : {symptom} J'ai arrêté toute la pile quand les alertes sont tombées, donc plus rien ne tourne. "
                   "Peux-tu trouver dans les journaux ce qui a cassé, corriger la configuration et relancer la pile pour "
                   "que tout réponde de nouveau ? Ne touche qu'à ce qui est vraiment cassé.",
    "cfg_symptom": {
        "gateway-port": "depuis le changement d'hier soir, `curl http://127.0.0.1:{gw}/api/healthz` répond 502 Bad Gateway "
                        "et la boutique n'arrive plus à charger le catalogue.",
        "api-port": "depuis hier soir, la boutique reçoit des 502 sur `http://127.0.0.1:{gw}/api/v1/items`, et rien ne "
                    "répond non plus sur le port {api} de l'API catalogue.",
        "log-level": "l'API catalogue est tombée depuis le changement de configuration d'hier soir ; "
                     "`curl http://127.0.0.1:{gw}/api/healthz` renvoie 502. Nous avons clos l'enquête sur les requêtes "
                     "lentes ce matin, les journaux supplémentaires ne servent plus.",
        "app-env": "l'API catalogue est tombée depuis le changement de configuration d'hier soir ; "
                   "`curl http://127.0.0.1:{gw}/api/healthz` renvoie 502.",
        "envfile-path": "depuis le ménage dans la configuration hier soir, l'API catalogue ne démarre plus et "
                        "`http://127.0.0.1:{gw}/api/v1/items` répond 502.",
        "secret-mode": "l'API catalogue est tombée hier soir quand nous avons changé sa clé, et elle n'est jamais revenue ; "
                       "la passerelle (`http://127.0.0.1:{gw}/api/healthz`) répond 502. Garde la nouvelle clé.",
        "workdir": "le worker de préparation ne tourne plus depuis qu'on a déménagé la pile sur {host} hier : "
                   "`curl http://127.0.0.1:{gw}/worker/status` répond 502 et les commandes s'accumulent.",
    },
    "retention": "# Conservation des journaux : {host}\n\nLa tâche de nuit s'en charge sur chaque machine. Quand elle n'a "
                 "pas tourné, on fait la même chose à la main. Les dates sont des jours calendaires en UTC.\n\n"
                 "## Journaux des services : `var/log/<unité>.log`\n\n"
                 "- On fait tourner un journal de service quand il dépasse {max_kb} Kio ({limit} octets). Un journal de "
                 "cette taille ou plus petit reste tel quel, avec ses anciennes copies.\n"
                 "- Les anciennes copies sont numérotées de la plus récente à la plus ancienne : `<unité>.log.1` est en "
                 "texte brut, les plus anciennes sont compressées avec gzip : `<unité>.log.2.gz`, `<unité>.log.3.gz`, "
                 "etc.\n"
                 "- On garde au plus {keep} anciennes copies par unité.\n"
                 "- Pour faire tourner : supprimer les anciennes copies qui prendraient un numéro supérieur à {keep} ; "
                 "renuméroter les autres en ajoutant un, en compressant `.1` quand elle devient `.2.gz` ; renommer "
                 "`<unité>.log` en `<unité>.log.1` ; créer un nouveau `<unité>.log` vide. Le contenu de chaque copie "
                 "conservée ne doit pas changer.\n\n"
                 "## Journaux des tâches : `var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- La date dans le nom est le jour où la tâche a tourné. Âge = date du jour moins cette date, en jours.\n"
                 "- Supprimer les journaux de tâches de plus de {delete_after} jours (compressés ou non).\n"
                 "- Compresser sur place avec gzip les journaux de tâches de plus de {compress_after} jours encore en texte "
                 "brut : `job-YYYY-MM-DD.log` devient `job-YYYY-MM-DD.log.gz`.\n"
                 "- Les journaux plus récents restent tels quels.\n\n## Ne jamais toucher\n\n"
                 "- `var/log/audit/` : la piste d'audit est conservée sept ans pour la conformité. Ne rien y faire "
                 "tourner, compresser, déplacer ni supprimer, quelle que soit la taille.\n",
    "logs_request": "Le disque de {host} est plein à {used} % et la tâche de nuit sur les journaux n'a pas tourné depuis "
                    "qu'on a migré la pile ici. Peux-tu faire à la main l'entretien des journaux d'aujourd'hui, "
                    "exactement comme le dit docs/log-retention.md ? Nous sommes le {date}.",
    "standard": "# Norme de service\n\nTout service permanent sur {host} suit ces règles. L'équipe plateforme contrôle "
                "chaque service nouveau ou modifié par rapport à elles.\n\n## Point de contrôle de santé\n\n"
                "- Le service répond à `GET /healthz` sur son propre port.\n"
                "- Quand il peut faire son travail, il répond `200` avec un objet JSON dont le `status` vaut `\"ok\"`.\n"
                "- Quand une dépendance dont il a besoin est inutilisable, il répond `503` avec un objet JSON dont le "
                "`status` vaut `\"unavailable\"` et dont la `reason` nomme la dépendance. Il continue de tourner.\n"
                "- La vérification est faite à chaque requête. Ne pas mettre en cache le résultat du démarrage.\n"
                "- Dépendances : l'API catalogue a besoin que `$DATA_DIR/catalog.json` existe et soit un JSON valide ; "
                "le worker de préparation a besoin que `$QUEUE_DIR` existe et soit accessible en écriture.\n\n"
                "## Politique de redémarrage\n\nChaque unité de `etc/units/` définit, dans sa section `[Service]` :\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` un nombre entier de secondes entre {lo} et {hi}\n"
                "- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "Suite du post-mortem {product} : l'API catalogue de {host} a été tuée le {date} à {time} UTC et est restée "
               "arrêtée jusqu'à ce que quelqu'un s'en aperçoive à {noticed}. Aucune alerte, car elle n'a pas de point de "
               "contrôle de santé et son unité ne la redémarre jamais. Merci de mettre l'API catalogue (port {port}) en "
               "conformité avec docs/service-standard.md : point de santé et politique de redémarrage. Ne touche pas aux "
               "autres services.",
        "worker": "Suite du post-mortem {product} : le worker de préparation de {host} a été tué le {date} à {time} UTC et "
                  "est resté arrêté jusqu'à ce que quelqu'un s'en aperçoive à {noticed}. Aucune alerte, car il n'a pas de "
                  "point de contrôle de santé et son unité ne le redémarre jamais. Merci de mettre le worker (port {port}) "
                  "en conformité avec docs/service-standard.md : point de santé et politique de redémarrage. Ne touche pas "
                  "aux autres services.",
    },
    "deploy_doc": "# Déploiements : API catalogue sur {host}\n\n"
                  "- Les builds arrivent sous la forme `dist/shop-api-<version>.tar.gz`. Chaque archive contient un seul "
                  "dossier de premier niveau, `shop-api-<version>/`, avec `app.py` et `VERSION` dedans.\n"
                  "- Une version est décompressée dans `releases/<version>/`, les fichiers directement dedans : "
                  "`releases/<version>/app.py`.\n"
                  "- `current` est un lien symbolique vers la version en ligne (`current -> releases/<version>`) ; "
                  "l'unité api lance `current/app.py`.\n"
                  "- On déploie avec `deploy/deploy.sh <version>` depuis la racine du dépôt. Le script décompresse la "
                  "version, bascule `current`, redémarre l'api avec stackctl, puis supprime les anciennes versions.\n"
                  "- Après un déploiement, `GET /healthz` sur le port de l'API ({api}) indique la nouvelle version.\n"
                  "- On garde les {keep} versions les plus récentes selon le numéro de version (1.10.0 est plus récente "
                  "que 1.9.4) pour pouvoir revenir en arrière. La version en ligne n'est jamais supprimée.\n"
                  "- `DEPLOY_ENV` vaut `production` par défaut sur cette machine ; personne ne le définit à la main.\n",
    "deploy_request": "Problème de déploiement sur {host} (API catalogue de {product}) : {symptom} Peux-tu corriger "
                      "deploy/deploy.sh pour que les déploiements remarchent, puis déployer {target} et la mettre en "
                      "ligne ?",
    "deploy_symptom": {
        "symlink": "j'ai lancé `deploy/deploy.sh {target}` il y a une heure, il a affiché `deployed {target}`, mais "
                   "`curl http://127.0.0.1:{api}/healthz` indique toujours la version {live}.",
        "strip": "`deploy/deploy.sh {target}` a échoué en cours de route (`api: failed`) et l'API catalogue est arrêtée "
                 "depuis ; plus rien ne répond sur le port {api}.",
        "mkdir": "`deploy/deploy.sh {target}` s'arrête avec `tar: could not chdir to 'releases/{target}'` et l'API est "
                 "toujours en {live}.",
        "unbound": "`deploy/deploy.sh {target}` s'arrête aussitôt avec `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound "
                   "variable` et l'API est toujours en {live}.",
        "prune": "hier, le déploiement de {live} a supprimé la version {major}.10.0 au lieu de la plus ancienne, si bien "
                 "qu'on n'a pas pu y revenir quand il a fallu. La {target} est construite et attend.",
    },
    "env_api": "Environnement de l'API catalogue (lu par etc/units/api.service).",
    "env_worker": "Environnement du worker de préparation (lu par etc/units/worker.service).",
    "gateway_comment": "Passerelle de {product} sur {host}. Les ports viennent de docs/ports.md.",
    "unit_api": "API catalogue de {product}",
    "unit_worker": "Worker de préparation de {product}",
    "unit_gateway": "Passerelle de {product}",
    "deploy_head": "# Déploie un build de l'API catalogue sur cette machine.\n# usage : deploy/deploy.sh <version>     "
                   "(voir docs/deploy.md)",
    "deploy_prune": "# Garder les ${KEEP} versions les plus récentes par numéro de version ; ne jamais supprimer celle en "
                    "ligne.",
    "doc_api": "API catalogue de {product} : sert le catalogue des produits à la boutique (via la passerelle).",
    "doc_worker": "Worker de préparation de {product} : traite les tâches déposées dans le répertoire de file d'attente.",
    "doc_gateway": "Passerelle de {product} : seul point d'entrée de la machine ; renvoie chaque préfixe de chemin vers "
                   "son service.",
}

# ---------------------------------------------------------------------------------------------------- ru
T["ru"] = {
    "readme": "# Магазин {product}: сервисы на {host}\n\nВ этом репозитории лежат сервисы бэкенда магазина {product} и всё, "
              "что нужно, чтобы запускать их на {host}:\n\n{items}\n\nШлюз на порту {gw} — единственная внешняя точка "
              "входа: `/api/...` уходит в API каталога, `/worker/...` — в обработчик заказов.\n",
    "readme_items": "- `services/` — API каталога (`api`), шлюз (`gateway`) и обработчик заказов (`worker`)\n"
                    "- `etc/units/` — по одному unit-файлу на сервис; `etc/*.env` и `etc/gateway.ini` — их настройки\n"
                    "- `bin/stackctl` — запуск, остановка и состояние юнитов (`python3 bin/stackctl --help`)\n"
                    "- `var/log/` — по одному журналу на юнит\n"
                    "- `docs/` — реестр портов, регламенты и стандарты",
    "readme_items_deploy": "- `releases/<версия>/` и символическая ссылка `current` — развёрнутые сборки API каталога "
                           "(`api`), см. docs/deploy.md\n"
                           "- `services/` — шлюз (`gateway`) и обработчик заказов (`worker`)\n"
                           "- `deploy/`, `dist/` — скрипт развёртывания и сборки, которые он разворачивает\n"
                           "- `etc/units/` — по одному unit-файлу на сервис; `etc/*.env` и `etc/gateway.ini` — их "
                           "настройки\n"
                           "- `bin/stackctl` — запуск, остановка и состояние юнитов (`python3 bin/stackctl --help`)\n"
                           "- `var/log/` — по одному журналу на юнит\n"
                           "- `docs/` — реестр портов, регламенты и стандарты",
    "runbook": "# Регламент эксплуатации: {host}\n\n## Запуск и остановка\n\nВсе команды выполняются из корня репозитория. "
               "`python3 bin/stackctl status` показывает состояние юнитов; `python3 bin/stackctl restart <юнит>` "
               "перезапускает юнит после изменения конфигурации; `python3 bin/stackctl verify` проверяет все unit-файлы. "
               "Каждый юнит пишет журнал в `var/log/<юнит>.log`.\n\n## Соглашения о конфигурации\n\n"
               "- Порты берутся из `docs/ports.md`. При смене порта сначала обновляют реестр, затем все файлы, где этот "
               "порт упоминается.\n"
               "- `APP_ENV` — одно из значений `production`, `staging`, `development`. Этот сервер — продакшен.\n"
               "- `LOG_LEVEL` — одно из значений `debug`, `info`, `warning`, `error`. В продакшене используется `info`. "
               "`debug` включают только на время открытого инцидента и возвращают обратно после его закрытия.\n"
               "- Секреты лежат в `secrets/`, читать их может только сервисная учётная запись (права 0600).\n"
               "- Пути в unit-файлах указываются относительно корня репозитория; `WorkingDirectory=.` — это корень.\n\n"
               "## После изменения\n\nПерезапустите юнит и проверьте `GET /healthz` напрямую на порту сервиса и через "
               "шлюз.\n",
    "ports": "# Реестр портов: {host}\n\nЛюбой порт, который слушают на этом сервере, сначала регистрируется здесь; "
             "unit-файлы, env-файлы и конфигурация шлюза должны совпадать с этой таблицей.\n\n"
             "| Сервис | Юнит | Порт | Ответственные |\n| --- | --- | --- | --- |\n"
             "| Шлюз (внешняя точка входа) | gateway | {gw} | платформа |\n"
             "| API каталога | api | {api} | команда каталога |\n"
             "| Обработчик заказов (эндпоинт состояния) | worker | {worker} | команда логистики |\n",
    "changes_head": "# Журнал изменений: {host}\n\nНовые записи сверху. Одна строка на каждое изменение конфигурации.\n",
    "colon": ": ",
    "change": {
        "gateway-port": "API каталога переехал с порта {old} на {new} (docs/ports.md обновлён); api перезапущен на новом "
                        "порту",
        "api-port": "шлюз: /api/ теперь направляется на порт {new} — порт API каталога в обновлённом реестре "
                    "(docs/ports.md); шлюз перезапущен",
        "log-level": "api: LOG_LEVEL=verbose, чтобы разобраться с медленными запросами к каталогу ({inc})",
        "app-env": "api: APP_ENV={bad}, чтобы совпадало с именованием в новом инструменте деплоя",
        "envfile-path": "{old_name} переименован в etc/api.env, чтобы env-файлы назывались по своим юнитам",
        "secret-mode": "api: заменён ключ API каталога (новый secrets/api.key)",
        "workdir": "worker: unit-файл перенесён со старого сервера при переезде на {host}",
    },
    "earlier": ["шлюз: добавлен маршрут /worker/", "worker: POLL_SECONDS=2", "api: обновлён каталог"],
    "cfg_request": "Сегодня ({date}) у меня дежурство по магазину {product}. Сервисы на {host} запускаются из этого "
                   "репозитория. Проблема: {symptom} Когда пошли алерты, я остановил все сервисы, так что сейчас ничего не "
                   "запущено. Посмотри, пожалуйста, по логам, что сломалось, исправь конфигурацию и подними сервисы "
                   "снова, чтобы всё отвечало. Меняй только то, что действительно сломано.",
    "cfg_symptom": {
        "gateway-port": "после вчерашнего вечернего изменения `curl http://127.0.0.1:{gw}/api/healthz` отвечает 502 Bad "
                        "Gateway, и витрина не может загрузить каталог.",
        "api-port": "со вчерашнего вечера витрина получает 502 от `http://127.0.0.1:{gw}/api/v1/items`, и на порту API "
                    "каталога {api} тоже никто не отвечает.",
        "log-level": "API каталога лежит со вчерашнего вечера, после изменения конфигурации; "
                     "`curl http://127.0.0.1:{gw}/api/healthz` отдаёт 502. Разбор медленных запросов мы сегодня утром "
                     "закрыли, так что подробные логи больше не нужны.",
        "app-env": "API каталога лежит со вчерашнего вечера, после изменения конфигурации; "
                   "`curl http://127.0.0.1:{gw}/api/healthz` отдаёт 502.",
        "envfile-path": "после вчерашней чистки конфигурации API каталога больше не запускается, а "
                        "`http://127.0.0.1:{gw}/api/v1/items` отвечает 502.",
        "secret-mode": "API каталога упал вчера вечером, когда мы сменили его ключ, и так и не поднялся; шлюз "
                       "(`http://127.0.0.1:{gw}/api/healthz`) отвечает 502. Новый ключ нужно оставить.",
        "workdir": "обработчик заказов не работает с тех пор, как мы вчера перенесли сервисы на {host}: "
                   "`curl http://127.0.0.1:{gw}/worker/status` отвечает 502, заказы копятся.",
    },
    "retention": "# Хранение журналов: {host}\n\nНа каждом сервере это делает ночное задание. Если оно не отработало, то же "
                 "самое делают вручную. Даты — календарные дни по UTC.\n\n## Журналы сервисов: `var/log/<юнит>.log`\n\n"
                 "- Журнал сервиса ротируется, когда он больше {max_kb} КиБ ({limit_bytes}). Если размер журнала не превышает этот порог, "
                 "ни сам журнал, ни его старые копии не трогают.\n"
                 "- Старые копии нумеруются от новых к старым: `<юнит>.log.1` — обычный текст, более старые сжаты gzip: "
                 "`<юнит>.log.2.gz`, `<юнит>.log.3.gz` и так далее.\n"
                 "- Для каждого юнита хранится не больше {keep} старых копий.\n"
                 "- Как ротировать: удалить старые копии, которые получили бы номер больше {keep}; остальные "
                 "перенумеровать на единицу вверх, сжимая `.1`, когда она становится `.2.gz`; переименовать "
                 "`<юнит>.log` в `<юнит>.log.1`; создать новый пустой `<юнит>.log`. Содержимое каждой оставшейся копии "
                 "должно остаться прежним.\n\n## Журналы заданий: `var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- Дата в имени — день, когда выполнялось задание. Возраст = сегодняшняя дата минус эта дата, в днях.\n"
                 "- Журналы заданий старше {delete_days} удаляются (и сжатые, и несжатые).\n"
                 "- Если возраст журнала задания превышает {compress_days} и журнал ещё не сжат, его сжимают gzip на месте: "
                 "`job-YYYY-MM-DD.log` становится `job-YYYY-MM-DD.log.gz`.\n"
                 "- Более новые журналы остаются как есть.\n\n## Не трогать никогда\n\n"
                 "- `var/log/audit/`: журнал аудита хранится семь лет по требованиям комплаенса. Ничего там не "
                 "ротировать, не сжимать, не перемещать и не удалять, независимо от размера журнала аудита.\n",
    "logs_request": "Диск на {host} заполнен на {used}%, а ночное задание по журналам не запускалось с тех пор, как мы "
                    "перенесли сюда сервисы. Сделай, пожалуйста, сегодняшнее обслуживание журналов вручную — строго по "
                    "docs/log-retention.md. Сегодня {date}",
    "standard": "# Стандарт сервиса\n\nВсе постоянно работающие сервисы на {host} следуют этим правилам. Команда платформы "
                "проверяет по ним каждый новый или изменённый сервис.\n\n## Эндпоинт проверки здоровья\n\n"
                "- Сервис отвечает на `GET /healthz` на своём порту.\n"
                "- Когда он может выполнять свою работу, он отвечает `200` с JSON-объектом, в котором `status` равен "
                "`\"ok\"`.\n"
                "- Когда нужная ему зависимость недоступна, он отвечает `503` с JSON-объектом, в котором `status` равен "
                "`\"unavailable\"`, а `reason` называет зависимость. Сам сервис продолжает работать.\n"
                "- Проверка выполняется при каждом запросе. Не кэшируйте результат, полученный при запуске.\n"
                "- Зависимости: API каталога нужен существующий `$DATA_DIR/catalog.json` с корректным JSON; обработчику "
                "заказов нужен существующий и доступный на запись `$QUEUE_DIR`.\n\n"
                "## Политика перезапуска\n\nКаждый юнит в `etc/units/` задаёт в секции `[Service]`:\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` — целое число секунд от {lo} до {hi}\n"
                "- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "Доработки по итогам разбора инцидента в магазине {product}: API каталога на {host} был убит {date} в {time} "
               "UTC и лежал, пока в {noticed} кто-то не заметил. Алертов не было: у него нет эндпоинта проверки здоровья, "
               "а юнит его не перезапускает. Приведи, пожалуйста, API каталога (порт {port}) в соответствие с "
               "docs/service-standard.md: эндпоинт здоровья и политика перезапуска. Остальные сервисы не трогай.",
        "worker": "Доработки по итогам разбора инцидента в магазине {product}: обработчик заказов на {host} был убит {date} "
                  "в {time} UTC и лежал, пока в {noticed} кто-то не заметил. Алертов не было: у него нет эндпоинта "
                  "проверки здоровья, а юнит его не перезапускает. Приведи, пожалуйста, обработчик заказов (порт {port}) "
                  "в соответствие с docs/service-standard.md: эндпоинт здоровья и политика перезапуска. Остальные "
                  "сервисы не трогай.",
    },
    "deploy_doc": "# Развёртывание: API каталога на {host}\n\n"
                  "- Сборки приходят в виде `dist/shop-api-<версия>.tar.gz`. В каждом архиве один каталог верхнего "
                  "уровня, `shop-api-<версия>/`, а в нём `app.py` и `VERSION`.\n"
                  "- Версия распаковывается в `releases/<версия>/`, файлы лежат прямо в нём: `releases/<версия>/app.py`.\n"
                  "- `current` — символическая ссылка на рабочую версию (`current -> releases/<версия>`); юнит api "
                  "запускает `current/app.py`.\n"
                  "- Развёртывание: `deploy/deploy.sh <версия>` из корня репозитория. Скрипт распаковывает версию, "
                  "переключает `current`, перезапускает api через stackctl и удаляет старые версии.\n"
                  "- После развёртывания `GET /healthz` на порту API ({api}) сообщает новую версию.\n"
                  "- Для отката храним {keep} самые новые версии по номеру версии (1.10.0 новее, чем 1.9.4). Рабочая "
                  "версия не удаляется никогда.\n"
                  "- `DEPLOY_ENV` на этом сервере по умолчанию `production`; вручную его никто не задаёт.\n",
    "deploy_request": "Проблема с деплоем на {host} (API каталога магазина {product}): {symptom} Исправь, пожалуйста, "
                      "deploy/deploy.sh, чтобы деплой снова работал, и выкати {target} в прод.",
    "deploy_symptom": {
        "symlink": "час назад я запустил `deploy/deploy.sh {target}`, он написал `deployed {target}`, но "
                   "`curl http://127.0.0.1:{api}/healthz` по-прежнему показывает версию {live}.",
        "strip": "`deploy/deploy.sh {target}` упал на полпути (`api: failed`), и API каталога с тех пор лежит: на порту "
                 "{api} никто не отвечает.",
        "mkdir": "`deploy/deploy.sh {target}` останавливается с ошибкой `tar: could not chdir to 'releases/{target}'`, а "
                 "API всё ещё на {live}.",
        "unbound": "`deploy/deploy.sh {target}` сразу падает с `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound "
                   "variable`, а API всё ещё на {live}.",
        "prune": "вчерашний деплой {live} удалил релиз {major}.10.0 вместо самого старого, и когда понадобилось "
                 "откатиться на него, мы не смогли. {target} уже собран и ждёт.",
    },
    "env_api": "Окружение API каталога (читается из etc/units/api.service).",
    "env_worker": "Окружение обработчика заказов (читается из etc/units/worker.service).",
    "gateway_comment": "Шлюз магазина {product} на {host}. Порты берутся из docs/ports.md.",
    "unit_api": "API каталога магазина {product}",
    "unit_worker": "Обработчик заказов магазина {product}",
    "unit_gateway": "Шлюз магазина {product}",
    "deploy_head": "# Разворачивает сборку API каталога на этом сервере.\n# запуск: deploy/deploy.sh <версия>     (см. "
                   "docs/deploy.md)",
    "deploy_prune": "# Оставляем ${KEEP} самых новых версий по номеру; рабочую версию не удаляем никогда.",
    "doc_api": "API каталога магазина {product}: отдаёт каталог товаров витрине (через шлюз).",
    "doc_worker": "Обработчик заказов магазина {product}: забирает задания, положенные в каталог очереди.",
    "doc_gateway": "Шлюз магазина {product}: единственная точка входа на сервере; перенаправляет префиксы путей сервисам.",
}

# ---------------------------------------------------------------------------------------------------- ar
T["ar"] = {
    "readme": "# {product}: حزمة الخدمات على {host}\n\nيضم هذا المستودع خدمات الواجهة الخلفية لمتجر {product} وكل ما يلزم "
              "لتشغيلها على {host}:\n\n{items}\n\nالبوابة على المنفذ {gw} هي نقطة الدخول العامة: يذهب `/api/...` إلى "
              "واجهة الكتالوج و`/worker/...` إلى معالج الطلبات.\n",
    "readme_items": "- `services/`: واجهة برمجة الكتالوج (`api`) والبوابة (`gateway`) ومعالج الطلبات (`worker`)\n"
                    "- `etc/units/`: ملف وحدة لكل خدمة، و`etc/*.env` و`etc/gateway.ini`: إعداداتها\n"
                    "- `bin/stackctl`: لتشغيل الوحدات وإيقافها وفحص حالتها (`python3 bin/stackctl --help`)\n"
                    "- `var/log/`: سجل واحد لكل وحدة\n"
                    "- `docs/`: سجل المنافذ وأدلة التشغيل والمعايير",
    "readme_items_deploy": "- `releases/<الإصدار>/` والرابط الرمزي `current`: إصدارات واجهة الكتالوج (`api`) المنشورة، "
                           "انظر docs/deploy.md\n"
                           "- `services/`: البوابة (`gateway`) ومعالج الطلبات (`worker`)\n"
                           "- `deploy/` و`dist/`: سكربت النشر والحزم التي ينشرها\n"
                           "- `etc/units/`: ملف وحدة لكل خدمة، و`etc/*.env` و`etc/gateway.ini`: إعداداتها\n"
                           "- `bin/stackctl`: لتشغيل الوحدات وإيقافها وفحص حالتها (`python3 bin/stackctl --help`)\n"
                           "- `var/log/`: سجل واحد لكل وحدة\n"
                           "- `docs/`: سجل المنافذ وأدلة التشغيل والمعايير",
    "runbook": "# دليل التشغيل: {host}\n\n## التشغيل والإيقاف\n\nنفّذ كل الأوامر من جذر المستودع. يعرض "
               "`python3 bin/stackctl status` حالة الوحدات، ويعيد `python3 bin/stackctl restart <الوحدة>` تشغيل وحدة بعد "
               "أي تغيير في الإعدادات، ويفحص `python3 bin/stackctl verify` جميع ملفات الوحدات. تكتب كل وحدة سجلها في "
               "`var/log/<الوحدة>.log`.\n\n## أعراف الإعداد\n\n"
               "- المنافذ مأخوذة من `docs/ports.md`. عند تغيير منفذ يُحدَّث السجل أولًا، ثم كل ملف يشير إلى ذلك المنفذ.\n"
               "- قيمة `APP_ENV` واحدة من `production` أو `staging` أو `development`. هذا الخادم خادم إنتاج.\n"
               "- قيمة `LOG_LEVEL` واحدة من `debug` أو `info` أو `warning` أو `error`. تعمل بيئة الإنتاج على `info`، ولا "
               "يُستخدم `debug` إلا طوال مدة حادثة مفتوحة، ثم يُعاد إلى قيمة الإنتاج عند إغلاقها.\n"
               "- الأسرار محفوظة في `secrets/` ولا يجوز أن يقرأها إلا حساب الخدمة (الصلاحيات 0600).\n"
               "- مسارات ملفات الوحدات نسبية إلى جذر المستودع، و`WorkingDirectory=.` تعني الجذر.\n\n"
               "## بعد أي تغيير\n\nأعد تشغيل الوحدة، ثم تحقّق من `GET /healthz` على منفذ الخدمة مباشرة وعبر البوابة.\n",
    "ports": "# سجل المنافذ: {host}\n\nيُسجَّل هنا أولًا كل منفذ تستمع عليه خدمة في هذا الخادم، ويجب أن تطابق ملفات الوحدات "
             "وملفات env وإعدادات البوابة هذا الجدول.\n\n"
             "| الخدمة | الوحدة | المنفذ | الفريق المسؤول |\n| --- | --- | --- | --- |\n"
             "| البوابة (نقطة الدخول العامة) | gateway | {gw} | فريق المنصة |\n"
             "| واجهة برمجة الكتالوج | api | {api} | فريق الكتالوج |\n"
             "| معالج الطلبات (نقطة الحالة) | worker | {worker} | فريق التوصيل |\n",
    "changes_head": "# سجل التغييرات: {host}\n\nالأحدث في الأعلى. سطر واحد لكل تغيير في إعدادات الخدمات.\n",
    "colon": ": ",
    "change": {
        "gateway-port": "نقل واجهة الكتالوج من المنفذ {old} إلى {new} (حُدِّث docs/ports.md)، وأُعيد تشغيل api على المنفذ "
                        "الجديد",
        "api-port": "البوابة: صار /api/ يُوجَّه إلى المنفذ {new}، وهو منفذ واجهة الكتالوج في السجل المحدَّث "
                    "(docs/ports.md)، وأُعيد تشغيل البوابة",
        "log-level": "api: ضبط LOG_LEVEL=verbose لتتبّع طلبات الكتالوج البطيئة ({inc})",
        "app-env": "api: ضبط APP_ENV={bad} ليتوافق مع التسمية التي تستخدمها أداة النشر الجديدة",
        "envfile-path": "إعادة تسمية {old_name} إلى etc/api.env لتحمل ملفات env أسماء وحداتها",
        "secret-mode": "api: تدوير مفتاح واجهة الكتالوج (ملف secrets/api.key جديد)",
        "workdir": "worker: نسخ ملف الوحدة من الخادم القديم أثناء الانتقال إلى {host}",
    },
    "earlier": ["البوابة: إضافة المسار /worker/", "worker: ضبط POLL_SECONDS=2", "api: تحديث الكتالوج"],
    "cfg_request": "أنا المناوب اليوم ({date}) على أنظمة {product}، وحزمة الخدمات على {host} تعمل من هذا المستودع. "
                   "المشكلة: {symptom} أوقفتُ حزمة الخدمات كلها حين وصلت التنبيهات، فلا شيء يعمل الآن. أرجو أن تعرف من "
                   "السجلات ما الذي تعطّل، وأن تصلح الإعدادات، ثم تعيد تشغيل الخدمات حتى تستجيب كلها من جديد. لا تغيّر "
                   "إلا ما هو معطّل فعلًا.",
    "cfg_symptom": {
        "gateway-port": "منذ تغيير الليلة الماضية يردّ `curl http://127.0.0.1:{gw}/api/healthz` بالخطأ 502 Bad Gateway، "
                        "فلا تستطيع واجهة المتجر تحميل الكتالوج.",
        "api-port": "منذ مساء أمس تتلقى واجهة المتجر الخطأ 502 من `http://127.0.0.1:{gw}/api/v1/items`، ولا شيء يستجيب "
                    "أيضًا على منفذ واجهة الكتالوج {api}.",
        "log-level": "واجهة الكتالوج متوقفة منذ تغيير الإعدادات الليلة الماضية، و`curl http://127.0.0.1:{gw}/api/healthz` "
                     "يعيد 502. أغلقنا صباح اليوم التحقيق في الطلبات البطيئة، فلم نعد بحاجة إلى السجلات الإضافية.",
        "app-env": "واجهة الكتالوج متوقفة منذ تغيير الإعدادات الليلة الماضية، و`curl http://127.0.0.1:{gw}/api/healthz` "
                   "يعيد 502.",
        "envfile-path": "بعد ترتيب الإعدادات الليلة الماضية لم تعد واجهة الكتالوج تبدأ، و"
                        "`http://127.0.0.1:{gw}/api/v1/items` يردّ بالخطأ 502.",
        "secret-mode": "توقفت واجهة الكتالوج عندما دوّرنا مفتاحها الليلة الماضية ولم تعد بعدها، والبوابة "
                       "(`http://127.0.0.1:{gw}/api/healthz`) تردّ بالخطأ 502. أبقِ على المفتاح الجديد.",
        "workdir": "لم يعمل معالج الطلبات منذ نقلنا الخدمات إلى {host} أمس: `curl http://127.0.0.1:{gw}/worker/status` "
                   "يردّ بالخطأ 502 والطلبات تتراكم.",
    },
    "retention": "# الاحتفاظ بالسجلات: {host}\n\nتتولى المهمة الليلية هذا العمل على كل خادم، وإذا لم تعمل نقوم به يدويًا "
                 "بالطريقة نفسها. التواريخ أيام تقويمية بتوقيت UTC.\n\n## سجلات الخدمات: `var/log/<الوحدة>.log`\n\n"
                 "- يُدوَّر سجل الخدمة إذا زاد حجمه على {max_kb} كيبيبايت ({limit} بايت). أما السجل الذي يساوي هذا الحجم "
                 "أو يقل عنه فيُترك كما هو مع نسخه القديمة.\n"
                 "- تُرقَّم النسخ القديمة من الأحدث إلى الأقدم: `<الوحدة>.log.1` نص عادي، والنسخ الأقدم مضغوطة بـ gzip: "
                 "`<الوحدة>.log.2.gz` ثم `<الوحدة>.log.3.gz` وهكذا.\n"
                 "- يُحتفظ بـ {keep} نسخ قديمة على الأكثر لكل وحدة.\n"
                 "- طريقة التدوير: احذف النسخ القديمة التي سيصبح رقمها أكبر من {keep}، وزِد رقم كل نسخة باقية واحدًا مع "
                 "ضغط `.1` حين تصبح `.2.gz`، ثم انقل `<الوحدة>.log` إلى `<الوحدة>.log.1`، وأنشئ ملف `<الوحدة>.log` جديدًا "
                 "فارغًا. يجب ألا يتغير محتوى أي نسخة يُحتفظ بها.\n\n"
                 "## سجلات المهام: `var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- التاريخ في اسم الملف هو يوم تشغيل المهمة. عمر السجل = تاريخ اليوم ناقص ذلك التاريخ، بالأيام.\n"
                 "- تُحذف سجلات المهام التي مضى عليها أكثر من {delete_days} (مضغوطة كانت أم لا).\n"
                 "- تُضغط في مكانها بـ gzip سجلات المهام التي مضى عليها أكثر من {compress_days} وما زالت نصًا عاديًا: "
                 "يصبح `job-YYYY-MM-DD.log` هو `job-YYYY-MM-DD.log.gz`.\n"
                 "- تبقى سجلات المهام الأحدث كما هي.\n\n## لا تلمس أبدًا\n\n"
                 "- `var/log/audit/`: سجل التدقيق محفوظ سبع سنوات لأغراض الامتثال. لا تدوّر أي شيء فيه ولا تضغطه ولا "
                 "تنقله ولا تحذفه، مهما كان حجمه.\n",
    "logs_request": "امتلأ قرص {host} بنسبة {used}%، ولم تعمل مهمة السجلات الليلية منذ نقلنا الخدمات إلى هنا. أرجو أن تجري "
                    "صيانة السجلات لهذا اليوم يدويًا، كما ينص عليه docs/log-retention.md بالضبط. تاريخ اليوم {date}.",
    "standard": "# معيار الخدمات\n\nتلتزم كل خدمة تعمل باستمرار على {host} بهذه القواعد، ويراجع فريق المنصة كل خدمة جديدة "
                "أو معدَّلة على أساسها.\n\n## نقطة فحص الصحة\n\n"
                "- تستجيب الخدمة لطلب `GET /healthz` على منفذها الخاص.\n"
                "- إذا كانت قادرة على أداء عملها ترد بـ `200` مع كائن JSON قيمة `status` فيه `\"ok\"`.\n"
                "- إذا كانت إحدى التبعيات التي تحتاجها غير صالحة للاستخدام ترد بـ `503` مع كائن JSON قيمة `status` فيه "
                "`\"unavailable\"`، ويذكر الحقل `reason` اسم التبعية. وتبقى الخدمة تعمل.\n"
                "- يُجرى الفحص مع كل طلب، فلا تخزّن النتيجة التي حصلت عليها عند بدء التشغيل.\n"
                "- التبعيات: تحتاج واجهة الكتالوج إلى وجود `$DATA_DIR/catalog.json` وأن يكون JSON صالحًا، ويحتاج معالج "
                "الطلبات إلى وجود `$QUEUE_DIR` وأن يكون قابلًا للكتابة.\n\n"
                "## سياسة إعادة التشغيل\n\nتضبط كل وحدة في `etc/units/` في قسم `[Service]` ما يلي:\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` بعدد صحيح من الثواني بين {lo} و{hi}\n"
                "- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "متابعة لمراجعة الحادثة في {product}: أُوقفت واجهة الكتالوج على {host} قسرًا في الساعة {time} بتوقيت UTC يوم "
               "{date}، وبقيت متوقفة حتى انتبه أحدهم في الساعة {noticed}. لم يصدر أي تنبيه لأنها بلا نقطة فحص صحة، "
               "ووحدتها لا تعيد تشغيلها أبدًا. أرجو أن تجعل واجهة الكتالوج (المنفذ {port}) مطابقة لـ "
               "docs/service-standard.md: نقطة فحص الصحة وسياسة إعادة التشغيل. اترك بقية الخدمات كما هي.",
        "worker": "متابعة لمراجعة الحادثة في {product}: أُوقف معالج الطلبات على {host} قسرًا في الساعة {time} بتوقيت UTC يوم "
                  "{date}، وبقي متوقفًا حتى انتبه أحدهم في الساعة {noticed}. لم يصدر أي تنبيه لأنه بلا نقطة فحص صحة، "
                  "ووحدته لا تعيد تشغيله أبدًا. أرجو أن تجعل معالج الطلبات (المنفذ {port}) مطابقًا لـ "
                  "docs/service-standard.md: نقطة فحص الصحة وسياسة إعادة التشغيل. اترك بقية الخدمات كما هي.",
    },
    "deploy_doc": "# النشر: واجهة الكتالوج على {host}\n\n"
                  "- تصل الحزم بالشكل `dist/shop-api-<الإصدار>.tar.gz`. في كل حزمة مجلد واحد في المستوى الأعلى هو "
                  "`shop-api-<الإصدار>/`، وفيه `app.py` و`VERSION`.\n"
                  "- يُفك كل إصدار في `releases/<الإصدار>/` والملفات داخله مباشرة، أي `releases/<الإصدار>/app.py`.\n"
                  "- `current` رابط رمزي إلى الإصدار العامل (`current -> releases/<الإصدار>`)، ووحدة api تشغّل "
                  "`current/app.py`.\n"
                  "- يتم النشر بالأمر `deploy/deploy.sh <الإصدار>` من جذر المستودع. يفك السكربت الإصدار ويحوّل `current` "
                  "ويعيد تشغيل api عبر stackctl ثم يحذف الإصدارات القديمة.\n"
                  "- بعد النشر يُظهر `GET /healthz` على منفذ الواجهة ({api}) رقم الإصدار الجديد.\n"
                  "- نحتفظ بأحدث {keep} إصدارات حسب رقم الإصدار (1.10.0 أحدث من 1.9.4) لنتمكن من التراجع. ولا يُحذف "
                  "الإصدار العامل أبدًا.\n"
                  "- قيمة `DEPLOY_ENV` الافتراضية على هذا الخادم هي `production`، ولا يضبطها أحد يدويًا.\n",
    "deploy_request": "مشكلة في النشر على {host} (واجهة كتالوج {product}): {symptom} أرجو إصلاح deploy/deploy.sh حتى يعود "
                      "النشر إلى العمل، ثم نشر الإصدار {target} وتشغيله.",
    "deploy_symptom": {
        "symlink": "شغّلت `deploy/deploy.sh {target}` قبل ساعة وطبع `deployed {target}`، لكن "
                   "`curl http://127.0.0.1:{api}/healthz` ما زال يُظهر الإصدار {live}.",
        "strip": "فشل `deploy/deploy.sh {target}` في منتصف الطريق (`api: failed`)، وواجهة الكتالوج متوقفة منذ ذلك الحين؛ "
                 "لا شيء يستجيب على المنفذ {api}.",
        "mkdir": "يتوقف `deploy/deploy.sh {target}` بالخطأ `tar: could not chdir to 'releases/{target}'`، والواجهة ما زالت "
                 "على الإصدار {live}.",
        "unbound": "يتوقف `deploy/deploy.sh {target}` فورًا بالخطأ `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound "
                   "variable`، والواجهة ما زالت على الإصدار {live}.",
        "prune": "نشرُ الإصدار {live} أمس حذف الإصدار {major}.10.0 بدلًا من أقدم إصدار، فلم نتمكن من التراجع إليه حين "
                 "احتجنا. الإصدار {target} مبني وجاهز.",
    },
    "env_api": "متغيرات بيئة واجهة الكتالوج (يقرؤها etc/units/api.service).",
    "env_worker": "متغيرات بيئة معالج الطلبات (يقرؤها etc/units/worker.service).",
    "gateway_comment": "بوابة {product} على {host}. المنافذ مأخوذة من docs/ports.md.",
    "unit_api": "واجهة كتالوج {product}",
    "unit_worker": "معالج طلبات {product}",
    "unit_gateway": "بوابة {product}",
    "deploy_head": "# ينشر نسخة مبنية من واجهة الكتالوج على هذا الخادم.\n# الاستخدام: deploy/deploy.sh <الإصدار>     "
                   "(انظر docs/deploy.md)",
    "deploy_prune": "# نحتفظ بأحدث ${KEEP} إصدارات حسب رقم الإصدار، ولا نحذف الإصدار العامل أبدًا.",
    "doc_api": "واجهة كتالوج {product}: تقدّم كتالوج المنتجات لواجهة المتجر (عبر البوابة).",
    "doc_worker": "معالج طلبات {product}: يلتقط المهام الموضوعة في مجلد الطابور.",
    "doc_gateway": "بوابة {product}: نقطة الدخول الوحيدة على هذا الخادم، توجّه كل بادئة مسار إلى خدمتها.",
}

# ---------------------------------------------------------------------------------------------------- ja
T["ja"] = {
    "readme": "# {product}：{host} のサービス構成\n\nこのリポジトリには、{product}ショップのバックエンドを構成するサービスと、"
              "{host} で動かすために必要な設定一式が入っています。\n\n{items}\n\nゲートウェイ（ポート {gw}）が外部からの唯一の"
              "入口です。`/api/...` はカタログ API へ、`/worker/...` はワーカーへ転送されます。\n",
    "readme_items": "- `services/`：商品カタログ API（`api`）、ゲートウェイ（`gateway`）、出荷ワーカー（`worker`）\n"
                    "- `etc/units/`：サービスごとのユニットファイル。`etc/*.env` と `etc/gateway.ini` は各サービスの設定\n"
                    "- `bin/stackctl`：ユニットの起動・停止・状態確認（`python3 bin/stackctl --help`）\n"
                    "- `var/log/`：ユニットごとのログ\n"
                    "- `docs/`：ポート台帳、運用手順書、規約",
    "readme_items_deploy": "- `releases/<バージョン>/` とシンボリックリンク `current`：デプロイ済みのカタログ API（`api`）。"
                           "docs/deploy.md を参照\n"
                           "- `services/`：ゲートウェイ（`gateway`）と出荷ワーカー（`worker`）\n"
                           "- `deploy/`、`dist/`：デプロイスクリプトとデプロイ対象のビルド\n"
                           "- `etc/units/`：サービスごとのユニットファイル。`etc/*.env` と `etc/gateway.ini` は各サービスの"
                           "設定\n"
                           "- `bin/stackctl`：ユニットの起動・停止・状態確認（`python3 bin/stackctl --help`）\n"
                           "- `var/log/`：ユニットごとのログ\n"
                           "- `docs/`：ポート台帳、運用手順書、規約",
    "runbook": "# 運用手順書：{host}\n\n## 起動と停止\n\nコマンドはすべてリポジトリのルートで実行します。"
               "`python3 bin/stackctl status` でユニットの状態を確認し、設定を変更したら "
               "`python3 bin/stackctl restart <ユニット>` で再起動します。`python3 bin/stackctl verify` はすべてのユニット"
               "ファイルを検査します。各ユニットのログは `var/log/<ユニット>.log` に出力されます。\n\n## 設定のルール\n\n"
               "- ポートは `docs/ports.md` に従います。ポートを変更するときは、まず台帳を更新し、そのポートを参照している"
               "すべてのファイルを合わせます。\n"
               "- `APP_ENV` は `production`・`staging`・`development` のいずれかです。このホストは本番環境です。\n"
               "- `LOG_LEVEL` は `debug`・`info`・`warning`・`error` のいずれかです。本番は `info` で運用します。`debug` "
               "は障害対応中に限って一時的に使い、障害がクローズしたら元に戻します。\n"
               "- 秘密情報は `secrets/` に置き、サービスアカウントだけが読めるようにします（パーミッション 0600）。\n"
               "- ユニットファイルのパスはリポジトリのルートからの相対パスです。`WorkingDirectory=.` はルートを指します。\n\n"
               "## 変更後の確認\n\nユニットを再起動し、サービスのポートに直接、およびゲートウェイ経由で `GET /healthz` を"
               "確認します。\n",
    "ports": "# ポート台帳：{host}\n\nこのホストで待ち受けるポートは、すべてまずここに登録します。ユニットファイル、env "
             "ファイル、ゲートウェイ設定はこの表と一致させてください。\n\n"
             "| サービス | ユニット | ポート | 担当 |\n| --- | --- | --- | --- |\n"
             "| ゲートウェイ（外部入口） | gateway | {gw} | 基盤チーム |\n"
             "| 商品カタログ API | api | {api} | カタログチーム |\n"
             "| 出荷ワーカー（ステータス用） | worker | {worker} | 物流チーム |\n",
    "changes_head": "# 変更履歴：{host}\n\n新しいものが上です。構成を変更するたびに 1 行書きます。\n",
    "colon": "：",
    "change": {
        "gateway-port": "カタログ API のポートを {old} から {new} に変更（docs/ports.md 更新済み）。api は新ポートで再起動済み",
        "api-port": "ゲートウェイ：/api/ の転送先を、更新後の台帳（docs/ports.md）にあるカタログ API のポート {new} に変更。"
                    "ゲートウェイ再起動済み",
        "log-level": "api：カタログの遅いリクエストを調べるため LOG_LEVEL=verbose に変更（{inc}）",
        "app-env": "api：新しいデプロイツールの命名に合わせて APP_ENV={bad} に変更",
        "envfile-path": "env ファイル名をユニット名にそろえるため、{old_name} を etc/api.env にリネーム",
        "secret-mode": "api：カタログ API のキーをローテーション（新しい secrets/api.key）",
        "workdir": "worker：{host} への移行時に旧ホストのユニットファイルをそのままコピー",
    },
    "earlier": ["ゲートウェイ：/worker/ ルートを追加", "worker：POLL_SECONDS=2 に変更", "api：カタログを更新"],
    "cfg_request": "本日（{date}）、{product}のオンコール担当です。{host} のサービスはこのリポジトリから動いています。"
                   "症状：{symptom}アラートが来た時点でサービスをすべて停止したので、今は何も動いていません。ログから"
                   "何が壊れたのかを突き止めて設定を直し、すべてのサービスが応答するように起動し直してください。実際に"
                   "壊れているところ以外は変更しないでください。",
    "cfg_symptom": {
        "gateway-port": "昨夜の変更以降、`curl http://127.0.0.1:{gw}/api/healthz` が 502 Bad Gateway を返し、"
                        "ストアフロントでカタログが表示できません。",
        "api-port": "昨日の夕方から、ストアフロントが `http://127.0.0.1:{gw}/api/v1/items` で 502 を受け取っています。"
                    "カタログ API のポート {api} でも何も応答しません。",
        "log-level": "昨夜の設定変更からカタログ API が落ちたままで、`curl http://127.0.0.1:{gw}/api/healthz` は 502 です。"
                     "遅延リクエストの調査は今朝クローズしたので、詳細ログはもう不要です。",
        "app-env": "昨夜の設定変更からカタログ API が落ちたままで、`curl http://127.0.0.1:{gw}/api/healthz` は 502 です。",
        "envfile-path": "昨夜の設定整理のあと、カタログ API が起動しなくなり、`http://127.0.0.1:{gw}/api/v1/items` が 502 を"
                        "返します。",
        "secret-mode": "昨夜キーをローテーションしたらカタログ API が落ち、それきり復旧していません。ゲートウェイ"
                       "（`http://127.0.0.1:{gw}/api/healthz`）は 502 を返します。新しいキーはそのまま使ってください。",
        "workdir": "昨日サービスを {host} に移してから、出荷ワーカーが一度も動いていません。"
                   "`curl http://127.0.0.1:{gw}/worker/status` は 502 で、注文がたまっています。",
    },
    "retention": "# ログ保持ルール：{host}\n\n各ホストでは夜間ジョブがこれを行います。ジョブが動かなかったときは、同じことを"
                 "手作業で行います。日付は UTC の暦日で数えます。\n\n## サービスログ：`var/log/<ユニット>.log`\n\n"
                 "- サービスログが {max_kb} KiB（{limit} バイト）を超えたらローテーションします。このサイズ以下のログは、"
                 "古いコピーも含めてそのままにします。\n"
                 "- 古いコピーは新しい順に番号を振ります。`<ユニット>.log.1` はプレーンテキスト、それより古いものは gzip で"
                 "圧縮し、`<ユニット>.log.2.gz`、`<ユニット>.log.3.gz` のように続けます。\n"
                 "- 古いコピーはユニットごとに最大 {keep} 個まで残します。\n"
                 "- ローテーションの手順：番号が {keep} を超えることになる古いコピーを削除し、残りの番号を 1 つずつ繰り上げ"
                 "ます（`.1` は `.2.gz` になるときに圧縮）。`<ユニット>.log` を `<ユニット>.log.1` に移し、空の "
                 "`<ユニット>.log` を新しく作ります。残すコピーの中身は一切変えてはいけません。\n\n"
                 "## ジョブログ：`var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- ファイル名の日付はジョブが実行された日です。経過日数 ＝ 今日の日付 − その日付（日数）。\n"
                 "- {delete_after} 日より古いジョブログは削除します（圧縮済みかどうかは問いません）。\n"
                 "- {compress_after} 日より古く、まだプレーンテキストのジョブログは、その場で gzip 圧縮します。"
                 "`job-YYYY-MM-DD.log` は `job-YYYY-MM-DD.log.gz` になります。\n"
                 "- それより新しいジョブログはそのままにします。\n\n## 絶対に触らないもの\n\n"
                 "- `var/log/audit/`：監査ログはコンプライアンス上 7 年間保管します。サイズにかかわらず、ローテーション・"
                 "圧縮・移動・削除のいずれもしないでください。\n",
    "logs_request": "{host} のディスク使用率が {used}% になっていて、サービスをこちらに移してから夜間のログジョブが一度も"
                    "動いていません。docs/log-retention.md のとおりに、今日のログ整理を手作業でお願いします。今日は "
                    "{date} です。",
    "standard": "# サービス規約\n\n{host} で常時稼働するサービスは、すべて次のルールに従います。新規・変更のサービスは基盤チーム"
                "がこのルールでチェックします。\n\n## ヘルスチェック用エンドポイント\n\n"
                "- サービスは自分のポートで `GET /healthz` に応答します。\n"
                "- 処理を行える状態なら、`status` が `\"ok\"` の JSON オブジェクトで `200` を返します。\n"
                "- 必要な依存先が使えないときは、`status` が `\"unavailable\"` で、`reason` にその依存先を書いた JSON "
                "オブジェクトで `503` を返します。サービス自体は動き続けます。\n"
                "- チェックはリクエストのたびに行います。起動時の結果をキャッシュしないでください。\n"
                "- 依存先：カタログ API は `$DATA_DIR/catalog.json` が存在し、正しい JSON であること。出荷ワーカーは "
                "`$QUEUE_DIR` が存在し、書き込み可能であること。\n\n## 再起動ポリシー\n\n"
                "`etc/units/` のすべてのユニットは、`[Service]` セクションで次を設定します。\n\n"
                "- `Restart=on-failure`\n- `RestartSec=` は {lo} 〜 {hi} の整数（秒）\n- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "{product}の障害振り返りのフォローアップです。{host} のカタログ API が {date} {time}（UTC）に強制終了され、"
               "{noticed} に誰かが気づくまで止まったままでした。ヘルスチェック用エンドポイントがなく、ユニットも再起動しない"
               "設定だったため、アラートは一切出ませんでした。カタログ API（ポート {port}）を docs/service-standard.md に"
               "沿って直してください。ヘルスチェック用エンドポイントと再起動ポリシーの 2 点です。ほかのサービスには手を"
               "入れないでください。",
        "worker": "{product}の障害振り返りのフォローアップです。{host} の出荷ワーカーが {date} {time}（UTC）に強制終了され、"
                  "{noticed} に誰かが気づくまで止まったままでした。ヘルスチェック用エンドポイントがなく、ユニットも再起動"
                  "しない設定だったため、アラートは一切出ませんでした。出荷ワーカー（ポート {port}）を "
                  "docs/service-standard.md に沿って直してください。ヘルスチェック用エンドポイントと再起動ポリシーの 2 点"
                  "です。ほかのサービスには手を入れないでください。",
    },
    "deploy_doc": "# デプロイ：{host} のカタログ API\n\n"
                  "- ビルドは `dist/shop-api-<バージョン>.tar.gz` として届きます。各アーカイブには最上位のフォルダ "
                  "`shop-api-<バージョン>/` が 1 つだけあり、その中に `app.py` と `VERSION` が入っています。\n"
                  "- 各リリースは `releases/<バージョン>/` に展開し、ファイルはその直下に置きます"
                  "（`releases/<バージョン>/app.py`）。\n"
                  "- `current` は稼働中のリリースを指すシンボリックリンクです（`current -> releases/<バージョン>`）。api "
                  "ユニットは `current/app.py` を実行します。\n"
                  "- デプロイはリポジトリのルートで `deploy/deploy.sh <バージョン>` を実行します。スクリプトはリリースを"
                  "展開し、`current` を切り替え、stackctl で api を再起動してから、古いリリースを削除します。\n"
                  "- デプロイ後は、API のポート（{api}）の `GET /healthz` が新しいバージョンを返します。\n"
                  "- ロールバックできるよう、バージョン番号の新しい順に {keep} つのリリースを残します（1.10.0 は 1.9.4 より"
                  "新しい）。稼働中のリリースは絶対に削除しません。\n"
                  "- このホストでは `DEPLOY_ENV` の既定値は `production` で、手で設定する人はいません。\n",
    "deploy_request": "{host} でデプロイのトラブルです（{product}のカタログ API）。{symptom}deploy/deploy.sh を直してデプロイ"
                      "できる状態に戻し、{target} をデプロイして本番に出してください。",
    "deploy_symptom": {
        "symlink": "1 時間前に `deploy/deploy.sh {target}` を実行したら `deployed {target}` と出ましたが、"
                   "`curl http://127.0.0.1:{api}/healthz` はまだバージョン {live} を返します。",
        "strip": "`deploy/deploy.sh {target}` が途中で失敗し（`api: failed`）、それからカタログ API が止まったままです。"
                 "ポート {api} では何も応答しません。",
        "mkdir": "`deploy/deploy.sh {target}` が `tar: could not chdir to 'releases/{target}'` で止まり、API は {live} の"
                 "ままです。",
        "unbound": "`deploy/deploy.sh {target}` が `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound variable` ですぐに"
                   "落ち、API は {live} のままです。",
        "prune": "昨日 {live} をデプロイしたとき、いちばん古いリリースではなく {major}.10.0 が削除されてしまい、必要になった"
                 "ときにそこへロールバックできませんでした。{target} はビルド済みで待機中です。",
    },
    "env_api": "カタログ API の環境変数（etc/units/api.service が読み込む）",
    "env_worker": "出荷ワーカーの環境変数（etc/units/worker.service が読み込む）",
    "gateway_comment": "{host} 上の{product}ゲートウェイ。ポートは docs/ports.md に従う。",
    "unit_api": "{product}のカタログ API",
    "unit_worker": "{product}の出荷ワーカー",
    "unit_gateway": "{product}のゲートウェイ",
    "deploy_head": "# このホストにカタログ API のビルドをデプロイする。\n# 使い方: deploy/deploy.sh <バージョン>     "
                   "（docs/deploy.md を参照）",
    "deploy_prune": "# バージョン番号の新しい順に ${KEEP} 個残す。稼働中のリリースは消さない。",
    "doc_api": "{product}のカタログ API：ゲートウェイ経由でストアフロントに商品カタログを返す。",
    "doc_worker": "{product}の出荷ワーカー：キューディレクトリに置かれたジョブを処理する。",
    "doc_gateway": "{product}のゲートウェイ：このホストの唯一の入口。パスのプレフィックスごとに各サービスへ転送する。",
}

# ---------------------------------------------------------------------------------------------------- ko
T["ko"] = {
    "readme": "# {product}: {host} 서비스 스택\n\n이 저장소에는 {product} 쇼핑몰 백엔드 서비스와 {host}에서 이를 운영하는 데 "
              "필요한 설정이 모두 들어 있습니다.\n\n{items}\n\n포트 {gw}의 게이트웨이가 외부에 열린 유일한 입구입니다. "
              "`/api/...`는 카탈로그 API로, `/worker/...`는 워커로 전달됩니다.\n",
    "readme_items": "- `services/`: 상품 카탈로그 API(`api`), 게이트웨이(`gateway`), 주문 처리 워커(`worker`)\n"
                    "- `etc/units/`: 서비스별 유닛 파일, `etc/*.env`와 `etc/gateway.ini`: 각 서비스 설정\n"
                    "- `bin/stackctl`: 유닛 시작·중지·상태 확인(`python3 bin/stackctl --help`)\n"
                    "- `var/log/`: 유닛별 로그\n"
                    "- `docs/`: 포트 대장, 운영 런북, 표준 문서",
    "readme_items_deploy": "- `releases/<버전>/`과 심볼릭 링크 `current`: 배포된 카탈로그 API(`api`) 빌드, docs/deploy.md "
                           "참고\n"
                           "- `services/`: 게이트웨이(`gateway`)와 주문 처리 워커(`worker`)\n"
                           "- `deploy/`, `dist/`: 배포 스크립트와 배포할 빌드\n"
                           "- `etc/units/`: 서비스별 유닛 파일, `etc/*.env`와 `etc/gateway.ini`: 각 서비스 설정\n"
                           "- `bin/stackctl`: 유닛 시작·중지·상태 확인(`python3 bin/stackctl --help`)\n"
                           "- `var/log/`: 유닛별 로그\n"
                           "- `docs/`: 포트 대장, 운영 런북, 표준 문서",
    "runbook": "# 운영 런북: {host}\n\n## 시작과 중지\n\n모든 명령은 저장소 루트에서 실행합니다. `python3 bin/stackctl status`로 "
               "유닛 상태를 보고, 설정을 바꾼 뒤에는 `python3 bin/stackctl restart <유닛>`으로 해당 유닛을 재시작합니다. "
               "`python3 bin/stackctl verify`는 모든 유닛 파일을 검사합니다. 유닛 로그는 `var/log/<유닛>.log`에 남습니다.\n\n"
               "## 설정 규칙\n\n"
               "- 포트는 `docs/ports.md`를 따릅니다. 포트를 바꿀 때는 대장을 먼저 고치고, 그 포트를 참조하는 모든 파일을 "
               "맞춥니다.\n"
               "- `APP_ENV`는 `production`, `staging`, `development` 중 하나입니다. 이 서버는 운영 환경입니다.\n"
               "- `LOG_LEVEL`은 `debug`, `info`, `warning`, `error` 중 하나입니다. 운영 환경은 `info`로 운영합니다. "
               "`debug`는 장애가 열려 있는 동안에만 쓰고, 장애가 종료되면 되돌립니다.\n"
               "- 비밀 정보는 `secrets/`에 두며 서비스 계정만 읽을 수 있어야 합니다(권한 0600).\n"
               "- 유닛 파일의 경로는 저장소 루트 기준 상대 경로이며, `WorkingDirectory=.`가 루트입니다.\n\n"
               "## 변경 후 확인\n\n유닛을 재시작한 다음, 서비스 포트에 직접, 그리고 게이트웨이를 거쳐 `GET /healthz`를 "
               "확인합니다.\n",
    "ports": "# 포트 대장: {host}\n\n이 서버에서 여는 모든 포트는 먼저 여기에 등록합니다. 유닛 파일, env 파일, 게이트웨이 "
             "설정은 이 표와 일치해야 합니다.\n\n| 서비스 | 유닛 | 포트 | 담당 |\n| --- | --- | --- | --- |\n"
             "| 게이트웨이(외부 진입점) | gateway | {gw} | 플랫폼팀 |\n"
             "| 상품 카탈로그 API | api | {api} | 카탈로그팀 |\n"
             "| 주문 처리 워커(상태 확인용) | worker | {worker} | 물류팀 |\n",
    "changes_head": "# 변경 이력: {host}\n\n최신 항목이 위에 옵니다. 스택 설정을 바꿀 때마다 한 줄씩 적습니다.\n",
    "colon": ": ",
    "change": {
        "gateway-port": "카탈로그 API 포트를 {old}번에서 {new}번으로 변경(docs/ports.md 반영), api를 새 포트로 재시작",
        "api-port": "게이트웨이: /api/ 전달 대상을 갱신된 대장(docs/ports.md)의 카탈로그 API 포트 {new}번으로 변경, "
                    "게이트웨이 재시작",
        "log-level": "api: 카탈로그 느린 요청 추적용으로 LOG_LEVEL=verbose 설정({inc})",
        "app-env": "api: 새 배포 도구의 명명 규칙에 맞춰 APP_ENV={bad} 설정",
        "envfile-path": "env 파일 이름을 유닛 이름에 맞추려고 {old_name} 파일 이름을 etc/api.env로 변경",
        "secret-mode": "api: 카탈로그 API 키 교체(새 secrets/api.key)",
        "workdir": "worker: {host} 이전 때 예전 서버의 유닛 파일을 그대로 복사",
    },
    "earlier": ["게이트웨이: /worker/ 경로 추가", "worker: POLL_SECONDS=2로 변경", "api: 카탈로그 갱신"],
    "cfg_request": "오늘({date}) {product} 온콜 담당입니다. {host}의 서비스 스택은 이 저장소에서 돌아갑니다. 문제: {symptom} "
                   "알림이 오자마자 스택 전체를 내려서 지금은 아무것도 돌고 있지 않습니다. 로그를 보고 무엇이 고장 났는지 "
                   "찾아서 설정을 고치고, 모든 서비스가 다시 응답하도록 스택을 다시 올려 주세요. 실제로 고장 난 부분만 바꿔 "
                   "주세요.",
    "cfg_symptom": {
        "gateway-port": "어젯밤 변경 이후로 `curl http://127.0.0.1:{gw}/api/healthz`가 502 Bad Gateway를 반환해서 "
                        "스토어프런트에 카탈로그가 안 뜹니다.",
        "api-port": "어제 저녁부터 스토어프런트가 `http://127.0.0.1:{gw}/api/v1/items`에서 502를 받고 있고, 카탈로그 API "
                    "포트 {api}에서도 아무 응답이 없습니다.",
        "log-level": "어젯밤 설정 변경 이후 카탈로그 API가 내려가 있고, `curl http://127.0.0.1:{gw}/api/healthz`는 502를 "
                     "반환합니다. 느린 요청 조사는 오늘 아침에 종료했으니 추가 로그는 더 필요 없습니다.",
        "app-env": "어젯밤 설정 변경 이후 카탈로그 API가 내려가 있고, `curl http://127.0.0.1:{gw}/api/healthz`는 502를 "
                   "반환합니다.",
        "envfile-path": "어젯밤 설정 정리 후로 카탈로그 API가 아예 뜨지 않고, `http://127.0.0.1:{gw}/api/v1/items`는 502를 "
                        "반환합니다.",
        "secret-mode": "어젯밤 키를 교체한 뒤 카탈로그 API가 내려가서 아직 안 올라옵니다. 게이트웨이"
                       "(`http://127.0.0.1:{gw}/api/healthz`)는 502를 반환합니다. 새 키는 그대로 써야 합니다.",
        "workdir": "어제 스택을 {host} 서버로 옮긴 뒤로 주문 처리 워커가 한 번도 돌지 않았습니다. "
                   "`curl http://127.0.0.1:{gw}/worker/status`는 502를 반환하고 주문이 쌓이고 있습니다.",
    },
    "retention": "# 로그 보존 규칙: {host}\n\n모든 서버에서 야간 작업이 이 일을 합니다. 작업이 돌지 않았을 때는 같은 방식으로 "
                 "직접 처리합니다. 날짜는 UTC 기준 달력 날짜로 셉니다.\n\n## 서비스 로그: `var/log/<유닛>.log`\n\n"
                 "- 서비스 로그가 {max_kb} KiB({limit}바이트)보다 크면 로테이션합니다. 이 크기 이하인 로그는 이전 사본까지 "
                 "포함해 그대로 둡니다.\n"
                 "- 이전 사본은 최신부터 오래된 순으로 번호를 붙입니다. `<유닛>.log.1`은 일반 텍스트이고, 그보다 오래된 "
                 "사본은 gzip으로 압축해 `<유닛>.log.2.gz`, `<유닛>.log.3.gz`처럼 이어집니다.\n"
                 "- 유닛마다 이전 사본은 최대 {keep}개까지 보관합니다.\n"
                 "- 로테이션 방법: 번호가 {keep}보다 커지게 될 이전 사본을 지우고, 나머지는 번호를 하나씩 올립니다(`.1`이 "
                 "`.2.gz`가 될 때 압축). `<유닛>.log`를 `<유닛>.log.1`로 옮기고, 빈 `<유닛>.log`를 새로 만듭니다. "
                 "보관하는 사본의 내용은 하나도 바뀌면 안 됩니다.\n\n"
                 "## 작업 로그: `var/log/jobs/job-YYYY-MM-DD.log`\n\n"
                 "- 파일 이름의 날짜는 작업이 실행된 날입니다. 경과 일수 = 오늘 날짜 − 그 날짜(일 단위).\n"
                 "- {delete_after}일이 넘은 작업 로그는 지웁니다(압축 여부와 상관없음).\n"
                 "- {compress_after}일이 넘었고 아직 일반 텍스트인 작업 로그는 그 자리에서 gzip으로 압축합니다. "
                 "`job-YYYY-MM-DD.log`가 `job-YYYY-MM-DD.log.gz`가 됩니다.\n"
                 "- 그보다 최근 작업 로그는 그대로 둡니다.\n\n## 절대 건드리지 말 것\n\n"
                 "- `var/log/audit/`: 감사 로그는 컴플라이언스 때문에 7년간 보관합니다. 크기와 상관없이 로테이션, 압축, "
                 "이동, 삭제 모두 하지 마세요.\n",
    "logs_request": "{host} 디스크 사용률이 {used}%이고, 스택을 이 서버로 옮긴 뒤로 야간 로그 작업이 한 번도 돌지 않았습니다. "
                    "docs/log-retention.md에 적힌 그대로 오늘 로그 정리를 직접 해 주세요. 오늘은 {date}입니다.",
    "standard": "# 서비스 표준\n\n{host}에서 상시 실행되는 모든 서비스는 다음 규칙을 따릅니다. 새로 만들거나 바꾼 서비스는 "
                "플랫폼팀이 이 규칙으로 점검합니다.\n\n## 헬스 체크 엔드포인트\n\n"
                "- 서비스는 자기 포트에서 `GET /healthz`에 응답합니다.\n"
                "- 정상적으로 일할 수 있으면 `status`가 `\"ok\"`인 JSON 객체와 함께 `200`을 반환합니다.\n"
                "- 필요한 의존 대상을 쓸 수 없으면 `status`가 `\"unavailable\"`이고 `reason`에 그 의존 대상을 적은 JSON "
                "객체와 함께 `503`을 반환합니다. 서비스 자체는 계속 실행됩니다.\n"
                "- 검사는 요청마다 새로 합니다. 시작할 때의 결과를 캐시하지 마세요.\n"
                "- 의존 대상: 카탈로그 API는 `$DATA_DIR/catalog.json`이 존재하고 올바른 JSON이어야 하며, 주문 처리 워커는 "
                "`$QUEUE_DIR`이 존재하고 쓰기 가능해야 합니다.\n\n## 재시작 정책\n\n"
                "`etc/units/`의 모든 유닛은 `[Service]` 섹션에 다음을 설정합니다.\n\n"
                "- `Restart=on-failure`\n- `RestartSec=`는 {lo}~{hi} 사이의 정수(초)\n- `StartLimitBurst={burst}`\n",
    "health_request": {
        "api": "{product} 장애 회고 후속 조치입니다. {host}의 카탈로그 API가 {date} {time}(UTC)에 강제 종료된 뒤, {noticed}에 "
               "누군가 알아챌 때까지 계속 내려가 있었습니다. 헬스 체크 엔드포인트가 없고 유닛도 재시작하지 않게 되어 있어서 "
               "알림이 전혀 오지 않았습니다. 카탈로그 API(포트 {port})를 docs/service-standard.md에 맞게 고쳐 주세요. "
               "헬스 체크 엔드포인트와 재시작 정책입니다. 다른 서비스는 건드리지 마세요.",
        "worker": "{product} 장애 회고 후속 조치입니다. {host}의 주문 처리 워커가 {date} {time}(UTC)에 강제 종료된 뒤, "
                  "{noticed}에 누군가 알아챌 때까지 계속 내려가 있었습니다. 헬스 체크 엔드포인트가 없고 유닛도 재시작하지 "
                  "않게 되어 있어서 알림이 전혀 오지 않았습니다. 주문 처리 워커(포트 {port})를 docs/service-standard.md에 "
                  "맞게 고쳐 주세요. 헬스 체크 엔드포인트와 재시작 정책입니다. 다른 서비스는 건드리지 마세요.",
    },
    "deploy_doc": "# 배포: {host}의 카탈로그 API\n\n"
                  "- 빌드는 `dist/shop-api-<버전>.tar.gz`로 들어옵니다. 각 압축 파일에는 최상위 폴더 `shop-api-<버전>/` "
                  "하나가 있고, 그 안에 `app.py`와 `VERSION`이 있습니다.\n"
                  "- 각 릴리스는 `releases/<버전>/`에 풀며, 파일은 그 바로 아래에 둡니다(`releases/<버전>/app.py`).\n"
                  "- `current`는 운영 중인 릴리스를 가리키는 심볼릭 링크입니다(`current -> releases/<버전>`). api 유닛은 "
                  "`current/app.py`를 실행합니다.\n"
                  "- 배포는 저장소 루트에서 `deploy/deploy.sh <버전>`으로 합니다. 스크립트가 릴리스를 풀고, `current`를 "
                  "바꾸고, stackctl로 api를 재시작한 다음 오래된 릴리스를 지웁니다.\n"
                  "- 배포가 끝나면 API 포트({api})의 `GET /healthz`가 새 버전을 알려 줍니다.\n"
                  "- 롤백할 수 있도록 버전 번호 기준으로 최신 릴리스 {keep}개를 남깁니다(1.10.0이 1.9.4보다 최신). 운영 중인 "
                  "릴리스는 절대 지우지 않습니다.\n"
                  "- 이 서버에서 `DEPLOY_ENV`의 기본값은 `production`이며, 아무도 직접 설정하지 않습니다.\n",
    "deploy_request": "{host}에서 배포 문제가 생겼습니다({product} 카탈로그 API). {symptom} deploy/deploy.sh를 고쳐서 배포가 "
                      "다시 되게 하고, {target} 버전을 배포해서 운영에 올려 주세요.",
    "deploy_symptom": {
        "symlink": "한 시간 전에 `deploy/deploy.sh {target}` 명령을 실행했더니 `deployed {target}` 메시지가 나왔는데, "
                   "`curl http://127.0.0.1:{api}/healthz` 결과는 여전히 버전 {live}입니다.",
        "strip": "`deploy/deploy.sh {target}` 실행이 중간에 실패했고(`api: failed`), 그 뒤로 카탈로그 API가 계속 내려가 "
                 "있습니다. 포트 {api}에서 아무 응답이 없습니다.",
        "mkdir": "`deploy/deploy.sh {target}` 실행이 `tar: could not chdir to 'releases/{target}'` 오류로 멈추고, API는 "
                 "아직 {live} 버전입니다.",
        "unbound": "`deploy/deploy.sh {target}` 실행이 시작하자마자 `deploy/deploy.sh: line {line}: DEPLOY_ENV: unbound "
                   "variable` 오류로 끝나고, API는 아직 {live} 버전입니다.",
        "prune": "어제 {live} 버전을 배포할 때 가장 오래된 릴리스가 아니라 {major}.10.0 릴리스가 지워져서, 필요할 때 그 "
                 "버전으로 롤백하지 못했습니다. {target} 버전은 빌드가 끝나 대기 중입니다.",
    },
    "env_api": "카탈로그 API 환경 변수(etc/units/api.service가 읽음)",
    "env_worker": "주문 처리 워커 환경 변수(etc/units/worker.service가 읽음)",
    "gateway_comment": "{host}의 {product} 게이트웨이. 포트는 docs/ports.md를 따름.",
    "unit_api": "{product} 카탈로그 API",
    "unit_worker": "{product} 주문 처리 워커",
    "unit_gateway": "{product} 게이트웨이",
    "deploy_head": "# 이 서버에 카탈로그 API 빌드를 배포한다.\n# 사용법: deploy/deploy.sh <버전>     (docs/deploy.md 참고)",
    "deploy_prune": "# 버전 번호 기준 최신 릴리스 ${KEEP}개만 남긴다. 운영 중인 릴리스는 지우지 않는다.",
    "doc_api": "{product} 카탈로그 API: 게이트웨이를 거쳐 스토어프런트에 상품 카탈로그를 제공한다.",
    "doc_worker": "{product} 주문 처리 워커: 큐 디렉터리에 들어온 작업을 처리한다.",
    "doc_gateway": "{product} 게이트웨이: 이 서버의 유일한 입구로, 경로 접두사별로 각 서비스에 전달한다.",
}


def check():
    """七种语言的键一致；模板里的占位符一致（漏一个就是漏译）。"""
    import string

    def fields(value):
        if isinstance(value, dict):
            return {k: fields(v) for k, v in value.items()}
        if isinstance(value, list):
            return len(value)
        return sorted({f for _, f, _, _ in string.Formatter().parse(value) if f})
    base = {k: fields(v) for k, v in T["en"].items()}
    for lang in LANGS:
        assert set(T[lang]) == set(T["en"]), (lang, set(T["en"]) ^ set(T[lang]))
        for key, value in T[lang].items():
            got, want = fields(value), base[key]
            if key in ("retention",):  # 俄语、阿拉伯语用带名词变格的天数
                continue
            assert got == want, (lang, key, got, want)


# 补健康检查与重启策略之后，要把这个服务用 stackctl 重启，修改才生效（运维家族三的请求末尾接这一句）
HEALTH_RESTART = {
    "en": {"api": "When the change is in, restart the catalog API with stackctl so it runs with the fix.",
           "worker": "When the change is in, restart the worker with stackctl so it runs with the fix."},
    "zh": {"api": "改完之后用 stackctl 重启商品目录 API，让修改生效。",
           "worker": "改完之后用 stackctl 重启履约后台作业，让修改生效。"},
    "fr": {"api": "Une fois la modification faite, redémarre l'API catalogue avec stackctl pour qu'elle tourne avec le "
                  "correctif.",
           "worker": "Une fois la modification faite, redémarre le worker avec stackctl pour qu'il tourne avec le "
                     "correctif."},
    "ru": {"api": "Когда всё будет готово, перезапусти API каталога через stackctl, чтобы исправление заработало.",
           "worker": "Когда всё будет готово, перезапусти обработчик заказов через stackctl, чтобы исправление "
                     "заработало."},
    "ar": {"api": "وبعد التعديل أعد تشغيل واجهة الكتالوج عبر stackctl حتى يسري الإصلاح.",
           "worker": "وبعد التعديل أعد تشغيل معالج الطلبات عبر stackctl حتى يسري الإصلاح."},
    "ja": {"api": "変更したら stackctl でカタログ API を再起動して、修正を反映させてください。",
           "worker": "変更したら stackctl で出荷ワーカーを再起動して、修正を反映させてください。"},
    "ko": {"api": "수정이 끝나면 stackctl로 카탈로그 API를 재시작해서 변경 사항이 반영되게 해 주세요.",
           "worker": "수정이 끝나면 stackctl로 주문 처리 워커를 재시작해서 변경 사항이 반영되게 해 주세요."},
}
