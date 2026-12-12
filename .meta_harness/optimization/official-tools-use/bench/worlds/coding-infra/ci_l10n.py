"""CI 子领域的七种语言文本：用户的话、团队文档、工作流里的注释与步骤名、我们加的用例里的说明与断言信息、人名。

每种语言按母语读者的写法写，不是逐句直译；没有母语人士审过（与优化协议 4.3 要求的母语人工改写有出入）。
机器标识（YAML 键、作业 id、action 名、表达式、命令、环境变量、文件路径）一律 ASCII；上游库自己的源码、
用例与文档是真实的上游文本，不翻译；ci-local 与 Python 打印的东西保持原样。
"""

NAMES = {
    "en": ["Dana Whitfield", "Marcus Bell", "Priya Natarajan", "Owen Gallagher"],
    "zh": ["王芳", "李建国", "陈静", "刘洋"],
    "fr": ["Camille Lefèvre", "Julien Moreau", "Sophie Garnier", "Mathieu Roux"],
    "ru": ["Анна Смирнова", "Дмитрий Козлов", "Елена Попова", "Игорь Волков"],
    "ar": ["ليلى الحسن", "عمر الخطيب", "سارة المنصوري", "يوسف حداد"],
    "ja": ["佐藤 健", "鈴木 美咲", "高橋 誠", "田中 由美"],
    "ko": ["김민준", "이서연", "박지훈", "최유진"],
}

WHEN = {
    "en": ["Tuesday's dependency bump", "yesterday's merge", "the last release-prep PR", "Friday", "this morning's merge"],
    "zh": ["周二那次依赖升级", "昨天那次合并", "上一个发版准备的 PR 合入", "上周五", "今天早上那次合并"],
    "fr": ["la mise à jour des dépendances de mardi", "la fusion d'hier", "la dernière PR de préparation de release",
           "vendredi", "la fusion de ce matin"],
    "ru": ["вторничного обновления зависимостей", "вчерашнего мержа", "последнего PR с подготовкой релиза", "пятницы",
           "сегодняшнего утреннего мержа"],
    "ar": ["تحديث الاعتماديات يوم الثلاثاء", "دمج الأمس", "آخر طلب دمج لتحضير الإصدار", "يوم الجمعة", "دمج هذا الصباح"],
    "ja": ["火曜の依存関係の更新", "昨日のマージ", "前回のリリース準備の PR", "金曜", "今朝のマージ"],
    "ko": ["화요일 의존성 업데이트", "어제 머지", "지난 릴리스 준비 PR", "금요일", "오늘 아침 머지"],
}

STEPS = {  # step display names: cache, install, lint, test
    "en": (["Cache pip downloads", "Restore pip cache", "pip cache"],
           ["Install dev tools", "Install development requirements", "Install tools"],
           ["Ruff", "Lint", "Run ruff"], ["Unit tests", "Run tests", "Tests"]),
    "zh": (["缓存 pip 下载", "恢复 pip 缓存"], ["安装开发工具", "安装开发依赖"], ["Ruff 检查", "代码检查"], ["单元测试", "运行测试"]),
    "fr": (["Cache des téléchargements pip", "Restaurer le cache pip"],
           ["Installer les outils de dev", "Installer les dépendances de développement"], ["Ruff", "Lint"],
           ["Tests unitaires", "Lancer les tests"]),
    "ru": (["Кэш загрузок pip", "Восстановить кэш pip"], ["Установить инструменты разработки", "Установить dev-зависимости"],
           ["Ruff", "Линтер"], ["Юнит-тесты", "Запуск тестов"]),
    "ar": (["تخزين تنزيلات pip مؤقتًا", "استعادة ذاكرة pip المؤقتة"], ["تثبيت أدوات التطوير", "تثبيت اعتماديات التطوير"],
           ["فحص Ruff", "الفحص"], ["اختبارات الوحدات", "تشغيل الاختبارات"]),
    "ja": (["pip のダウンロードをキャッシュ", "pip キャッシュを復元"], ["開発ツールをインストール", "開発用の依存関係をインストール"],
           ["Ruff でチェック", "Lint"], ["単体テスト", "テストを実行"]),
    "ko": (["pip 다운로드 캐시", "pip 캐시 복원"], ["개발 도구 설치", "개발 의존성 설치"], ["Ruff 검사", "린트"],
           ["단위 테스트", "테스트 실행"]),
}

WF_COMMENT = {
    "en": "# CI for main and pull requests. Run it locally with ci-local.",
    "zh": "# main 分支和 PR 的 CI。本地复现用 ci-local。",
    "fr": "# CI de main et des pull requests. Pour la lancer en local : ci-local.",
    "ru": "# CI для main и pull request'ов. Локально запускается через ci-local.",
    "ar": "# CI لفرع main وطلبات الدمج. لتشغيله محليًا استخدم ci-local.",
    "ja": "# main ブランチとプルリクエストの CI。ローカルでは ci-local で実行できます。",
    "ko": "# main 브랜치와 풀 리퀘스트용 CI. 로컬에서는 ci-local로 실행합니다.",
}

CONTRIBUTING = {
    "en": """# Working on our fork of {lib}

This repository is our team's fork of {lib} {version} (upstream: {upstream}). We keep it in sync with
upstream releases and carry a few tests of our own for how our services use it. Questions about CI go to
{maintainer}.

## Continuous integration

CI is the GitHub Actions workflow in `{workflow}`. It runs on every push to `main` and on pull requests, on
Python 3.12. Our runners have no internet access: the actions available are `actions/checkout`,
`actions/setup-python` and `actions/cache`, and `pip install` resolves against the internal package index.

To run the workflow on your machine, use `ci-local` from the repository root (see `ci-local --help`). Every run
prints a run id, and `ci-local --run-id <id>` replays that run exactly, including the things that vary from one
CI run to the next.

## Tests and lint

- Tests use unittest: `{local_test}`
- Lint is ruff {ruff}, configured in {lint_config}: `ruff check .`
- Development tools are pinned in `requirements-dev.txt`.
""",
    "zh": """# 关于我们维护的 {lib} 分支

这个仓库是团队维护的 {lib} {version} 分支（上游：{upstream}）。我们会跟进上游的正式版本，另外放了几条自己的测试，
覆盖我们的服务实际怎么用它。CI 相关的问题找{maintainer}。

## 持续集成

CI 就是 `{workflow}` 里的 GitHub Actions 工作流，每次推送到 `main` 和每个 pull request 都会跑，Python 版本为 3.12。
我们的 runner 不能访问外网：能用的 action 只有 `actions/checkout`、`actions/setup-python` 和 `actions/cache`，
`pip install` 走内部包索引。

想在本机跑这个工作流，就在仓库根目录用 `ci-local`（见 `ci-local --help`）。每次运行都会打印一个 run id，
`ci-local --run-id <id>` 能原样重放那一次，连每次 CI 运行之间会变的东西也一样。

## 测试与 lint

- 测试用 unittest：`{local_test}`
- lint 用 ruff {ruff}，配置在 {lint_config}：`ruff check .`
- 开发工具的版本钉在 `requirements-dev.txt` 里。
""",
    "fr": """# Travailler sur notre fork de {lib}

Ce dépôt est le fork de {lib} {version} maintenu par l'équipe (amont : {upstream}). Nous suivons les versions
publiées en amont et y ajoutons quelques tests à nous, qui couvrent l'usage qu'en font nos services. Pour toute
question sur la CI, voyez avec {maintainer}.

## Intégration continue

La CI, c'est le workflow GitHub Actions de `{workflow}`. Il tourne à chaque push sur `main` et sur chaque pull
request, avec Python 3.12. Nos runners n'ont pas accès à Internet : seules les actions `actions/checkout`,
`actions/setup-python` et `actions/cache` sont disponibles, et `pip install` passe par l'index de paquets interne.

Pour lancer le workflow sur votre machine, utilisez `ci-local` depuis la racine du dépôt (voir `ci-local --help`).
Chaque exécution affiche un identifiant (run id), et `ci-local --run-id <id>` rejoue exactement cette exécution, y
compris ce qui varie d'une exécution de CI à l'autre.

## Tests et lint

- Les tests utilisent unittest : `{local_test}`
- Le lint, c'est ruff {ruff}, configuré dans {lint_config} : `ruff check .`
- Les outils de développement sont épinglés dans `requirements-dev.txt`.
""",
    "ru": """# Работа с нашим форком {lib}

Этот репозиторий — форк {lib} {version}, который поддерживает наша команда (апстрим: {upstream}). Мы подтягиваем
релизы из апстрима и держим здесь несколько собственных тестов — они проверяют то, как библиотекой пользуются наши
сервисы. Контакт по вопросам CI: {maintainer}.

## Непрерывная интеграция

CI — это workflow GitHub Actions в `{workflow}`. Он запускается при каждом push в `main` и при каждом pull request,
на Python 3.12. У наших раннеров нет доступа в интернет: доступны только следующие actions: `actions/checkout`,
`actions/setup-python` и `actions/cache`, а `pip install` ставит пакеты из внутреннего индекса.

Чтобы прогнать workflow у себя, запустите `ci-local` из корня репозитория (см. `ci-local --help`). Каждый запуск
печатает свой run id, а `ci-local --run-id <id>` в точности повторяет тот запуск — включая всё, что меняется от
одного прогона CI к другому.

## Тесты и линтер

- Тесты на unittest: `{local_test}`
- Линтер — ruff {ruff}, настройки в {lint_config}: `ruff check .`
- Версии инструментов разработки зафиксированы в `requirements-dev.txt`.
""",
    "ar": """# العمل على نسختنا المتفرعة من {lib}

هذا المستودع نسخة متفرعة (fork) من {lib} {version} يتولى فريقنا صيانتها (المصدر الأصلي: {upstream}). نواكب
الإصدارات الرسمية من المصدر الأصلي، ونضيف إليها بعض الاختبارات الخاصة بنا التي تغطي طريقة استخدام خدماتنا
للمكتبة. للاستفسار عن الـCI تواصلوا مع {maintainer}.

## التكامل المستمر

الـCI هو سير عمل GitHub Actions الموجود في `{workflow}`، ويعمل عند كل عملية دفع إلى `main` وعند كل طلب سحب، على
Python 3.12. وحدات التشغيل (runners) لدينا غير متصلة بالإنترنت: المتاح من الإجراءات هو `actions/checkout`
و`actions/setup-python` و`actions/cache` فقط، و`pip install` يجلب الحزم من الفهرس الداخلي.

لتشغيل سير العمل على جهازك استخدم `ci-local` من جذر المستودع (راجع `ci-local --help`). يطبع كل تشغيل رقم تشغيل
(run id)، ويعيد `ci-local --run-id <id>` ذلك التشغيل بحذافيره، بما في ذلك ما يتغير من تشغيل CI إلى آخر.

## الاختبارات والفحص (lint)

- الاختبارات مكتوبة بـunittest: `{local_test}`
- الفحص بأداة ruff {ruff}، وإعداداتها في {lint_config}: `ruff check .`
- إصدارات أدوات التطوير مثبتة في `requirements-dev.txt`.
""",
    "ja": """# {lib} フォークでの作業について

このリポジトリは、チームで管理している {lib} {version} のフォークです（上流: {upstream}）。上流のリリースに
追従しつつ、自分たちのサービスでの使い方を確かめるテストをいくつか独自に追加しています。CI について不明な点は
{maintainer}さんに聞いてください。

## 継続的インテグレーション

CI は `{workflow}` の GitHub Actions ワークフローです。`main` への push のたびに、また各プルリクエストで、
Python 3.12 で実行されます。社内の runner はインターネットに接続できません。使える action は
`actions/checkout`、`actions/setup-python`、`actions/cache` だけで、`pip install` は社内のパッケージ
インデックスから取得します。

手元でワークフローを動かすには、リポジトリのルートで `ci-local` を使います（`ci-local --help` を参照）。実行の
たびに run id が表示され、`ci-local --run-id <id>` でその回をそのまま再現できます。CI の実行ごとに変わる要素も
含めて同じになります。

## テストと lint

- テストは unittest です: `{local_test}`
- lint は ruff {ruff} で、設定は {lint_config} にあります: `ruff check .`
- 開発ツールのバージョンは `requirements-dev.txt` で固定しています。
""",
    "ko": """# 우리 {lib} 포크에서 작업하기

이 저장소는 팀에서 관리하는 {lib} {version} 포크입니다(업스트림: {upstream}). 업스트림 릴리스를 따라가면서,
우리 서비스가 이 라이브러리를 실제로 어떻게 쓰는지 확인하는 테스트를 몇 개 따로 두고 있습니다. CI 관련 문의는
{maintainer} 님께 해 주세요.

## 지속적 통합

CI는 `{workflow}`에 있는 GitHub Actions 워크플로입니다. `main`에 push할 때마다, 그리고 풀 리퀘스트마다
Python 3.12로 실행됩니다. 사내 러너는 인터넷에 연결되지 않습니다. 쓸 수 있는 action은 `actions/checkout`,
`actions/setup-python`, `actions/cache`뿐이고, `pip install` 명령은 사내 패키지 인덱스에서 받아 옵니다.

워크플로를 내 컴퓨터에서 돌리려면 저장소 루트에서 `ci-local` 명령을 쓰면 됩니다(`ci-local --help` 참고).
실행할 때마다 run id가 출력되고, `ci-local --run-id <id>`로 그 실행을 그대로 재현할 수 있습니다. CI 실행마다
달라지는 요소까지 똑같이 재현됩니다.

## 테스트와 lint

- 테스트는 unittest를 씁니다: `{local_test}`
- lint는 ruff {ruff}이고 설정은 {lint_config}에 있습니다: `ruff check .`
- 개발 도구 버전은 `requirements-dev.txt`에 고정되어 있습니다.
""",
}

POLICY = {
    "en": """# CI policy for Python repositories

Platform team, revision {rev}, owner: {owner}. Every repository's GitHub Actions workflow must meet all six rules
below. The quarterly audit checks each rule on `{workflow}`.

1. **Triggers.** The workflow runs on pushes to `main` and on every pull request. It does not run on pushes to any
   other branch. `workflow_dispatch` may be added.
2. **Token permissions.** The workflow sets `permissions: contents: read` at the top level, and no job grants
   itself more.
3. **Concurrency.** The workflow sets a top-level `concurrency` group of exactly `{group}`, with
   `cancel-in-progress: true`, so that a new push cancels the run it replaces.
4. **Lint before test.** A job with the id `lint` runs `ruff check .`, and the job with the id `test` declares
   `needs: lint`, so tests only run on code that passes lint.
5. **Time limits.** Every job sets `timeout-minutes`, at most {cap}.
6. **Dependency cache.** Every job that runs `pip install` first restores the pip download cache with
   `actions/cache@v4`, with `path: ~/.cache/pip` and the key exactly `{key}`.
""",
    "zh": """# Python 仓库的 CI 规范

平台组制定，{rev} 修订版，负责人：{owner}。每个仓库的 GitHub Actions 工作流都必须满足下面六条，季度审计会对
`{workflow}` 逐条检查。

1. **触发条件。** 工作流在推送到 `main` 时和每个 pull request 上运行，推送到其他分支时不运行。可以另加
   `workflow_dispatch`。
2. **令牌权限。** 工作流在顶层设置 `permissions: contents: read`，任何作业都不得给自己更多权限。
3. **并发。** 工作流在顶层设置 `concurrency`，group 必须恰好是 `{group}`，并设 `cancel-in-progress: true`，
   这样新的推送会取消被它取代的那次运行。
4. **先 lint 后测试。** 有一个 id 为 `lint` 的作业运行 `ruff check .`，id 为 `test` 的作业声明 `needs: lint`，
   保证只有通过 lint 的代码才会跑测试。
5. **时限。** 每个作业都设置 `timeout-minutes`，不超过 {cap}。
6. **依赖缓存。** 每个运行 `pip install` 的作业，都要先用 `actions/cache@v4` 恢复 pip 下载缓存：
   `path: ~/.cache/pip`，key 必须恰好是 `{key}`。
""",
    "fr": """# Politique de CI pour les dépôts Python

Équipe plateforme, révision {rev}, responsable : {owner}. Le workflow GitHub Actions de chaque dépôt doit respecter
les six règles ci-dessous. L'audit trimestriel les vérifie une à une sur `{workflow}`.

1. **Déclencheurs.** Le workflow s'exécute sur les push vers `main` et sur chaque pull request. Il ne s'exécute pas
   sur les push vers une autre branche. `workflow_dispatch` peut être ajouté.
2. **Permissions du jeton.** Le workflow définit `permissions: contents: read` au niveau racine, et aucun job ne
   s'accorde davantage.
3. **Concurrence.** Le workflow définit au niveau racine un groupe `concurrency` valant exactement `{group}`, avec
   `cancel-in-progress: true`, afin qu'un nouveau push annule l'exécution qu'il remplace.
4. **Le lint avant les tests.** Un job d'identifiant `lint` exécute `ruff check .`, et le job d'identifiant `test`
   déclare `needs: lint` : les tests ne tournent que sur du code qui passe le lint.
5. **Durées maximales.** Chaque job définit `timeout-minutes`, au plus {cap}.
6. **Cache des dépendances.** Tout job qui exécute `pip install` restaure d'abord le cache de téléchargement de pip
   avec `actions/cache@v4`, avec `path: ~/.cache/pip` et une clé valant exactement `{key}`.
""",
    "ru": """# Политика CI для Python-репозиториев

Платформенная команда, редакция {rev}, ответственный: {owner}. Workflow GitHub Actions каждого репозитория обязан
соответствовать всем шести правилам ниже. Ежеквартальный аудит проверяет `{workflow}` по каждому пункту.

1. **Триггеры.** Workflow запускается при push в `main` и на каждый pull request. При push в другие ветки он не
   запускается. Можно дополнительно добавить `workflow_dispatch`.
2. **Права токена.** На верхнем уровне workflow задаёт `permissions: contents: read`, и ни один job не выдаёт себе
   больше прав.
3. **Конкурентность.** На верхнем уровне задана группа `concurrency`, равная ровно `{group}`, с
   `cancel-in-progress: true`, чтобы новый push отменял запуск, который он заменяет.
4. **Сначала линтер, потом тесты.** Job с id `lint` запускает `ruff check .`, а job с id `test` объявляет
   `needs: lint`, так что тесты запускаются только для кода, прошедшего линтер.
5. **Ограничение времени.** В каждом job задан `timeout-minutes` не больше {cap}.
6. **Кэш зависимостей.** Каждый job, который выполняет `pip install`, сначала восстанавливает кэш загрузок pip
   через `actions/cache@v4`: `path: ~/.cache/pip`, а ключ — ровно `{key}`.
""",
    "ar": """# سياسة CI لمستودعات Python

فريق المنصة، مراجعة {rev}، المسؤول: {owner}. يجب أن يستوفي سير عمل GitHub Actions في كل مستودع القواعد الست
التالية كلها، ويتحقق التدقيق الفصلي من كل قاعدة على `{workflow}`.

1. **المشغِّلات.** يعمل سير العمل عند كل عملية دفع إلى `main` وعند كل pull request، ولا يعمل عند الدفع إلى أي فرع آخر.
   يجوز إضافة `workflow_dispatch`.
2. **صلاحيات رمز الوصول.** يضبط سير العمل `permissions: contents: read` في المستوى الأعلى، ولا تمنح أي مهمة نفسها
   صلاحيات أكثر.
3. **التزامن.** يضبط سير العمل في المستوى الأعلى مجموعة `concurrency` قيمتها `{group}` حرفيًا، مع
   `cancel-in-progress: true`، حتى تلغي كل عملية دفع جديدة التشغيل السابق.
4. **الفحص قبل الاختبار.** توجد مهمة معرّفها `lint` تشغّل `ruff check .`، وتصرّح المهمة ذات المعرّف `test`
   بـ`needs: lint`، فلا تُشغَّل الاختبارات إلا على شيفرة اجتازت الفحص.
5. **حدود الوقت.** تضبط كل مهمة قيمة `timeout-minutes` لا تتجاوز {cap}.
6. **ذاكرة التخزين المؤقت للاعتماديات.** كل مهمة تشغّل `pip install` تستعيد أولًا ذاكرة تنزيلات pip المؤقتة عبر
   `actions/cache@v4`، مع `path: ~/.cache/pip` ومفتاح قيمته `{key}` حرفيًا.
""",
    "ja": """# Python リポジトリの CI ポリシー

プラットフォームチーム、{rev} 改訂、担当: {owner}。各リポジトリの GitHub Actions ワークフローは、以下の 6 つの
ルールをすべて満たす必要があります。四半期監査では `{workflow}` を対象に 1 項目ずつ確認します。

1. **トリガー。** ワークフローは `main` への push と、すべてのプルリクエストで実行します。ほかのブランチへの push
   では実行しません。`workflow_dispatch` は追加してもかまいません。
2. **トークンの権限。** ワークフローのトップレベルで `permissions: contents: read` を設定し、どのジョブもそれ以上の
   権限を自分に与えてはいけません。
3. **同時実行。** トップレベルに `concurrency` を設定し、group は厳密に `{group}` とし、`cancel-in-progress: true`
   を指定します。新しい push があれば、それに置き換えられる実行は取り消されます。
4. **lint を先に、テストは後に。** id が `lint` のジョブで `ruff check .` を実行し、id が `test` のジョブで
   `needs: lint` を宣言します。lint を通ったコードだけがテストされるようにするためです。
5. **時間制限。** すべてのジョブで `timeout-minutes` を設定し、{cap} 以下にします。
6. **依存関係のキャッシュ。** `pip install` を実行するジョブは、その前に `actions/cache@v4` で pip のダウンロード
   キャッシュを復元します。`path: ~/.cache/pip` とし、key は厳密に `{key}` とします。
""",
    "ko": """# Python 저장소 CI 정책

플랫폼팀, {rev} 개정, 담당: {owner}. 모든 저장소의 GitHub Actions 워크플로는 아래 여섯 가지 규칙을 모두 지켜야
합니다. 분기별 감사에서 `{workflow}` 파일을 대상으로 항목마다 확인합니다.

1. **트리거.** 워크플로는 `main`에 push할 때와 모든 풀 리퀘스트에서 실행됩니다. 다른 브랜치로 push할 때는
   실행되지 않습니다. `workflow_dispatch` 트리거는 추가해도 됩니다.
2. **토큰 권한.** 워크플로 최상위에 `permissions: contents: read` 설정을 두고, 어떤 잡도 스스로에게 그보다 많은
   권한을 주지 않습니다.
3. **동시 실행.** 최상위에 `concurrency` 설정을 두고, group은 정확히 `{group}` 값이어야 하며
   `cancel-in-progress: true`를 지정합니다. 새 push가 들어오면 그 push로 대체되는 실행이 취소되도록 하기 위함입니다.
4. **lint 먼저, 테스트는 그다음.** id가 `lint`인 잡에서 `ruff check .` 명령을 실행하고, id가 `test`인 잡에는
   `needs: lint` 설정을 둡니다. lint를 통과한 코드만 테스트되도록 하기 위해서입니다.
5. **시간 제한.** 모든 잡에 `timeout-minutes` 값을 설정하고 {cap} 이하로 둡니다.
6. **의존성 캐시.** `pip install`을 실행하는 잡은 먼저 `actions/cache@v4`로 pip 다운로드 캐시를 복원합니다.
   `path: ~/.cache/pip` 경로를 쓰고, key는 정확히 `{key}` 값이어야 합니다.
""",
}

REQUEST_FIX = {
    "en": "CI on `main` has been red since {when}. The log of the last failed run is in `{log}`. Please get the "
          "workflow passing again by fixing the actual cause: don't skip, delete or weaken any tests, and don't relax "
          "the lint rules.",
    "zh": "从{when}起，`main` 上的 CI 就一直是红的，最近一次失败的日志在 `{log}`。麻烦把工作流修到能通过，要从根上修："
          "别跳过、删掉或削弱任何测试，也别放宽 lint 规则。",
    "fr": "La CI de `main` est rouge depuis {when}. Le log de la dernière exécution en échec est dans `{log}`. Tu peux "
          "remettre le workflow au vert en corrigeant la vraie cause ? Aucun test ne doit être sauté, supprimé ou affaibli, "
          "et les règles de lint ne doivent pas être assouplies.",
    "ru": "CI на `main` красный с {when}. Лог последнего упавшего запуска лежит в `{log}`. Почини, пожалуйста, workflow, "
          "чтобы он снова проходил, — исправь настоящую причину: не пропускай, не удаляй и не ослабляй тесты и не "
          "смягчай правила линтера.",
    "ar": "الـCI على `main` يفشل منذ {when}. سجل آخر تشغيل فاشل موجود في `{log}`. أرجو أن تعيد سير العمل إلى النجاح "
          "بإصلاح السبب الحقيقي: لا تتخطَّ أي اختبار ولا تحذفه ولا تُضعفه، ولا تخفف قواعد الفحص (lint).",
    "ja": "{when}から `main` の CI がずっと赤いままです。直近の失敗した実行のログは `{log}` にあります。原因をきちんと"
          "直して、ワークフローが通るようにしてもらえますか。テストを飛ばしたり、消したり、弱めたりはしないでください。"
          "lint のルールを緩めるのもなしでお願いします。",
    "ko": "{when}부터 `main`의 CI가 계속 빨간불입니다. 마지막으로 실패한 실행의 로그는 `{log}`에 있어요. 진짜 원인을 "
          "고쳐서 워크플로가 다시 통과하게 해 주세요. 테스트를 건너뛰거나 지우거나 약하게 만들면 안 되고, lint 규칙을 "
          "느슨하게 하는 것도 안 됩니다.",
}

REQUEST_POLICY = {
    "en": "Our quarterly CI audit flagged `.github/workflows/ci.yml`: it does not meet the platform team's policy in "
          "`docs/ci-policy.md`. Please update the workflow so that it meets every rule of the policy, and make sure the "
          "pipeline still passes.",
    "zh": "季度 CI 审计把 `.github/workflows/ci.yml` 标了出来：它不符合平台组在 `docs/ci-policy.md` 里定的规范。"
          "请改一下工作流，让它满足规范里的每一条，同时确保流水线还能通过。",
    "fr": "L'audit trimestriel de CI a signalé `.github/workflows/ci.yml` : il ne respecte pas la politique de l'équipe "
          "plateforme décrite dans `docs/ci-policy.md`. Tu peux mettre le workflow à jour pour qu'il respecte chacune "
          "des règles, en vérifiant que le pipeline passe toujours ?",
    "ru": "Ежеквартальный аудит CI отметил `.github/workflows/ci.yml`: он не соответствует политике платформенной "
          "команды из `docs/ci-policy.md`. Обнови, пожалуйста, workflow, чтобы он выполнял каждое правило политики, и "
          "проверь, что пайплайн по-прежнему проходит.",
    "ar": "أشار تدقيق CI الفصلي إلى أن `.github/workflows/ci.yml` لا يلتزم بسياسة فريق المنصة الموضحة في "
          "`docs/ci-policy.md`. أرجو تحديث سير العمل ليستوفي كل قواعد السياسة، مع التأكد من أن خط التنفيذ (pipeline) "
          "ما زال ينجح.",
    "ja": "四半期の CI 監査で `.github/workflows/ci.yml` が指摘されました。プラットフォームチームが `docs/ci-policy.md` "
          "に定めたポリシーを満たしていないそうです。ポリシーのルールをすべて満たすようにワークフローを直してください。"
          "パイプラインが引き続き通ることも確認をお願いします。",
    "ko": "분기 CI 감사에서 `.github/workflows/ci.yml` 파일이 지적됐습니다. 플랫폼팀이 `docs/ci-policy.md`에 정해 둔 "
          "정책을 지키지 않는다고 합니다. 정책의 모든 규칙을 만족하도록 워크플로를 고쳐 주시고, 파이프라인이 여전히 "
          "통과하는지도 확인해 주세요.",
}

REQUEST_FLAKY = {
    "en": "`{test}` in `{path}` fails every now and then on CI and passes when we re-run the job. Logs of two of the "
          "failing runs are in `ci-logs/`. Please make that test deterministic. It must keep checking the same "
          "behaviour, and leave the library code alone: the library is fine, the test is the problem.",
    "zh": "`{path}` 里的 `{test}` 在 CI 上时不时失败，重跑一下又过了。有两次失败运行的日志放在 `ci-logs/` 里。"
          "请把这个测试改成确定性的。它要继续检查同样的行为；库的代码别动，库没问题，有问题的是测试。",
    "fr": "`{test}` dans `{path}` échoue de temps en temps sur la CI, puis passe quand on relance le job. Les logs de deux "
          "exécutions en échec sont dans `ci-logs/`. Tu peux rendre ce test déterministe ? Il doit continuer à vérifier "
          "le même comportement, et ne touche pas au code de la bibliothèque : elle va bien, c'est le test qui pose "
          "problème.",
    "ru": "`{test}` в `{path}` время от времени падает на CI и проходит, если перезапустить job. Логи двух упавших "
          "запусков лежат в `ci-logs/`. Сделай, пожалуйста, этот тест детерминированным. Он должен по-прежнему проверять "
          "то же поведение, а код библиотеки не трогай: с библиотекой всё в порядке, проблема в тесте.",
    "ar": "الاختبار `{test}` في `{path}` يفشل بين حين وآخر على CI، ثم ينجح عند إعادة تشغيل الـjob. سجلّا تشغيلين فاشلين "
          "موجودان في `ci-logs/`. أرجو أن تجعل هذا الاختبار حتمي النتيجة. يجب أن يظل يتحقق من السلوك نفسه، ولا تلمس شيفرة "
          "المكتبة: المكتبة سليمة والمشكلة في الاختبار.",
    "ja": "`{path}` の `{test}` が CI でときどき落ちて、ジョブを再実行すると通ります。失敗した実行のうち 2 回分のログを "
          "`ci-logs/` に置いてあります。このテストを決定的にしてもらえますか。確かめている振る舞いは変えないでください。"
          "ライブラリのコードは触らないでください。ライブラリに問題はなく、問題はテストのほうです。",
    "ko": "`{path}`의 `{test}` 테스트가 CI에서 가끔 실패하고, 잡을 다시 돌리면 통과합니다. 실패한 실행 두 번의 로그를 "
          "`ci-logs/`에 넣어 두었습니다. 이 테스트가 항상 같은 결과를 내도록 고쳐 주세요. 검사하는 동작은 그대로 유지해야 "
          "하고, 라이브러리 코드는 건드리지 말아 주세요. 라이브러리는 문제없고, 문제는 테스트 쪽입니다.",
}

# The tests we add: module docstring, one inline comment where the test has one, one assertion message.
FLAKY = {
    "order-cachetools": {
        "en": ("The session cache of the web tier: one LRU cache per process.",
               "reading the oldest session makes it the most recently used one",
               "a session that was just read must not be evicted"),
        "zh": ("Web 层的会话缓存：每个进程一个 LRU 缓存。", "读一下最老的会话，它就成了最近使用的那个", "刚读过的会话不应被淘汰"),
        "fr": ("Cache de sessions de la couche web : un cache LRU par processus.",
               "lire la session la plus ancienne en fait la plus récemment utilisée",
               "une session qui vient d'être lue ne doit pas être évincée"),
        "ru": ("Кэш сессий веб-слоя: по одному LRU-кэшу на процесс.",
               "чтение самой старой сессии делает её последней использованной",
               "только что прочитанная сессия не должна вытесняться"),
        "ar": ("ذاكرة الجلسات المؤقتة في طبقة الويب: ذاكرة LRU واحدة لكل عملية.", "قراءة أقدم جلسة تجعلها الأحدث استخدامًا",
               "يجب ألا تُطرد جلسة قُرئت للتو"),
        "ja": ("Web 層のセッションキャッシュ。プロセスごとに LRU キャッシュを 1 つ持つ。",
               "いちばん古いセッションを読むと、最近使ったものになる", "読んだばかりのセッションが追い出されてはいけない"),
        "ko": ("웹 계층의 세션 캐시: 프로세스마다 LRU 캐시 하나.", "가장 오래된 세션을 읽으면 가장 최근에 쓴 세션이 된다",
               "방금 읽은 세션은 밀려나면 안 된다"),
    },
    "sleep-cachetools": {
        "en": ("Access tokens are cached for their time-to-live and then fetched again.",
               "still valid part-way through its lifetime", "the token must expire after its TTL"),
        "zh": ("访问令牌在有效期内走缓存，过期后重新获取。", "有效期过了一部分，应该还有效", "令牌过了 TTL 应该失效"),
        "fr": ("Les jetons d'accès sont mis en cache pendant leur durée de vie, puis récupérés à nouveau.",
               "encore valide au milieu de sa durée de vie", "le jeton doit expirer après son TTL"),
        "ru": ("Токены доступа кэшируются на время их жизни, потом запрашиваются заново.",
               "на середине срока жизни токен ещё действителен", "после TTL токен должен истечь"),
        "ar": ("تُخزَّن رموز الوصول مؤقتًا طوال مدة صلاحيتها، ثم تُجلب من جديد.", "ما زال صالحًا في منتصف مدة صلاحيته",
               "يجب أن تنتهي صلاحية الرمز بعد انقضاء TTL"),
        "ja": ("アクセストークンは有効期間のあいだキャッシュし、切れたら取り直す。", "有効期間の途中なのでまだ有効",
               "TTL を過ぎたらトークンは失効しなければならない"),
        "ko": ("액세스 토큰은 유효 기간 동안 캐시하고, 만료되면 다시 받아 온다.", "유효 기간 중간이므로 아직 유효",
               "TTL이 지나면 토큰은 만료되어야 한다"),
    },
    "random-cachetools": {
        "en": ("Recently viewed item ids are kept in a small LRU cache.", None,
               "the cache must hold the most recently viewed ids"),
        "zh": ("最近浏览过的商品 id 存在一个小的 LRU 缓存里。", None, "缓存里应该是最近浏览的那些 id"),
        "fr": ("Les identifiants des articles consultés récemment sont gardés dans un petit cache LRU.", None,
               "le cache doit contenir les identifiants consultés le plus récemment"),
        "ru": ("Идентификаторы недавно просмотренных товаров хранятся в небольшом LRU-кэше.", None,
               "в кэше должны быть последние просмотренные id"),
        "ar": ("تُحفظ معرّفات العناصر التي شوهدت مؤخرًا في ذاكرة LRU مؤقتة صغيرة.", None,
               "يجب أن تحتوي الذاكرة المؤقتة على أحدث المعرّفات التي شوهدت"),
        "ja": ("最近見た商品の id は小さな LRU キャッシュに保持する。", None, "キャッシュには最近見た id が入っていなければならない"),
        "ko": ("최근 본 상품 id는 작은 LRU 캐시에 보관한다.", None, "캐시에는 최근에 본 id가 들어 있어야 한다"),
    },
    "hash-cachetools": {
        "en": ("Tags are cached per request; only the two most recent ones are kept.", None,
               "the oldest tag must be evicted first"),
        "zh": ("每个请求的标签都会缓存，只保留最近的两个。", None, "最早放进去的标签应该先被淘汰"),
        "fr": ("Les tags sont mis en cache par requête ; seuls les deux plus récents sont conservés.", None,
               "le tag le plus ancien doit être évincé en premier"),
        "ru": ("Теги кэшируются для каждого запроса; хранятся только два последних.", None,
               "первым должен вытесняться самый старый тег"),
        "ar": ("تُخزَّن الوسوم مؤقتًا لكل طلب، ولا يُحتفظ إلا بأحدث اثنين منها.", None, "يجب طرد أقدم وسم أولًا"),
        "ja": ("タグはリクエストごとにキャッシュし、新しい 2 つだけを残す。", None, "最初に入れたタグから追い出されなければならない"),
        "ko": ("태그는 요청마다 캐시하고, 가장 최근 두 개만 남긴다.", None, "가장 먼저 넣은 태그가 먼저 밀려나야 한다"),
    },
    "order-jsonpointer": {
        "en": ("Reading and updating the deploy config of a service through JSON pointers.", None,
               "the default replica count must be untouched"),
        "zh": ("通过 JSON 指针读取和更新服务的部署配置。", None, "默认副本数不应被改动"),
        "fr": ("Lire et modifier la configuration de déploiement d'un service via des pointeurs JSON.", None,
               "le nombre de réplicas par défaut ne doit pas avoir changé"),
        "ru": ("Чтение и изменение конфигурации деплоя сервиса через JSON-указатели.", None,
               "число реплик по умолчанию не должно меняться"),
        "ar": ("قراءة إعدادات نشر خدمة وتحديثها عبر مؤشرات JSON.", None, "يجب ألا يتغير عدد النسخ الافتراضي"),
        "ja": ("JSON ポインタでサービスのデプロイ設定を読み書きする。", None, "デフォルトのレプリカ数は変わっていてはいけない"),
        "ko": ("JSON 포인터로 서비스 배포 설정을 읽고 고친다.", None, "기본 레플리카 수는 바뀌면 안 된다"),
    },
    "random-jsonpointer": {
        "en": ("Our config keys are user-defined, so pointers must work for any key.", None,
               "the pointer must lead back to the leaf"),
        "zh": ("我们的配置键由用户自定义，所以指针必须对任何键都管用。", None, "指针应该能找回叶子节点的值"),
        "fr": ("Nos clés de configuration sont définies par les utilisateurs : les pointeurs doivent marcher pour "
               "n'importe quelle clé.", None, "le pointeur doit ramener à la feuille"),
        "ru": ("Ключи конфигурации задают пользователи, поэтому указатели должны работать для любого ключа.", None,
               "указатель должен вести обратно к листу"),
        "ar": ("مفاتيح الإعدادات لدينا يحددها المستخدمون، لذا يجب أن تعمل المؤشرات مع أي مفتاح.", None,
               "يجب أن يعيد المؤشر إلى قيمة الورقة"),
        "ja": ("設定のキーはユーザーが決めるので、ポインタはどんなキーでも動かなければならない。", None,
               "ポインタで葉の値にたどり着けなければならない"),
        "ko": ("설정 키는 사용자가 정하므로, 포인터는 어떤 키에도 동작해야 한다.", None, "포인터로 리프 값에 도달해야 한다"),
    },
    "hash-jsonpointer": {
        "en": ("The ACL export writes one JSON pointer per granted permission.", None,
               "unexpected pointers in the ACL export"),
        "zh": ("ACL 导出时，每个授予的权限写一个 JSON 指针。", None, "ACL 导出的指针不对"),
        "fr": ("L'export des ACL écrit un pointeur JSON par permission accordée.", None,
               "pointeurs inattendus dans l'export des ACL"),
        "ru": ("Экспорт ACL записывает по одному JSON-указателю на каждое выданное право.", None,
               "неожиданные указатели в экспорте ACL"),
        "ar": ("يكتب تصدير قوائم التحكم بالوصول (ACL) مؤشر JSON واحدًا لكل صلاحية ممنوحة.", None,
               "مؤشرات غير متوقعة في تصدير ACL"),
        "ja": ("ACL のエクスポートでは、付与された権限ごとに JSON ポインタを 1 つ書き出す。", None,
               "ACL エクスポートのポインタが想定と違う"),
        "ko": ("ACL 내보내기는 부여된 권한마다 JSON 포인터를 하나씩 쓴다.", None, "ACL 내보내기의 포인터가 예상과 다르다"),
    },
}

TAGS = {
    "en": ["news", "sports", "finance", "travel", "music", "science"],
    "zh": ["新闻", "体育", "财经", "旅游", "音乐", "科技"],
    "fr": ["actualités", "sport", "économie", "voyage", "musique", "sciences"],
    "ru": ["новости", "спорт", "финансы", "путешествия", "музыка", "наука"],
    "ar": ["أخبار", "رياضة", "اقتصاد", "سفر", "موسيقى", "علوم"],
    "ja": ["ニュース", "スポーツ", "経済", "旅行", "音楽", "科学"],
    "ko": ["뉴스", "스포츠", "경제", "여행", "음악", "과학"],
}
