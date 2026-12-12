"""数据库子领域的本地化文字：七种语言各写一份（不是逐句翻译）。没有母语者人工审读过。

只放人写的东西：README、变更单、报表口径、规则、回填说明、迁移注释、用户的话、人名与新客户。
表名、列名、取值、文件路径与命令一律 ASCII，原样出现在每种语言里。
"""

MONTHS = {
    "en": ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
           "November", "December"],
    "fr": ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
           "décembre"],
    "ru": ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября",
           "декабря"],
    "ar": ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
}


def date(lang, d):
    """一个日期照该语言的写法。"""
    if lang == "en":
        return f"{d.day} {MONTHS['en'][d.month - 1]} {d.year}"
    if lang == "fr":
        return f"{'1er' if d.day == 1 else d.day} {MONTHS['fr'][d.month - 1]} {d.year}"
    if lang == "ru":
        return f"{d.day} {MONTHS['ru'][d.month - 1]} {d.year} г."
    if lang == "ar":
        return f"{d.day} {MONTHS['ar'][d.month - 1]} {d.year}"
    if lang in ("zh", "ja"):
        return f"{d.year}年{d.month}月{d.day}日"
    return f"{d.year}년 {d.month}월 {d.day}일"


def month_first(lang, month):
    """「某月 1 日」（财年起点）。"""
    if lang == "en":
        return f"1 {MONTHS['en'][month - 1]}"
    if lang == "fr":
        return f"1er {MONTHS['fr'][month - 1]}"
    if lang == "ru":
        return f"1 {MONTHS['ru'][month - 1]}"
    if lang == "ar":
        return f"1 {MONTHS['ar'][month - 1]}"
    if lang in ("zh", "ja"):
        return f"{month}月1日"
    return f"{month}월 1일"


def number(lang, value):
    """两位小数；法语与俄语用逗号作小数点。"""
    text = f"{value:.2f}"
    return text.replace(".", ",") if lang in ("fr", "ru") else text


JOIN = {"en": ", ", "zh": "、", "fr": ", ", "ru": ", ", "ar": "، ", "ja": "、", "ko": ", "}
LEFT = {"en": "{name} (EmployeeId {id})", "zh": "{name}（EmployeeId {id}）", "fr": "{name} (EmployeeId {id})",
        "ru": "{name} (EmployeeId {id})", "ar": "{name} (EmployeeId {id})", "ja": "{name}（EmployeeId {id}）",
        "ko": "{name}(EmployeeId {id})"}

# (全名, 请求里称呼的形式)
PEOPLE = {
    "en": [("Emma Clarke", "Emma"), ("Daniel Hughes", "Daniel"), ("Priya Natarajan", "Priya"), ("Tom Fletcher", "Tom"),
           ("Grace Okafor", "Grace"), ("Liam Byrne", "Liam")],
    "zh": [("王芳", "王芳"), ("李强", "李强"), ("陈静", "陈静"), ("张伟", "张伟"), ("刘洋", "刘洋"), ("赵敏", "赵敏")],
    "fr": [("Camille Lefèvre", "Camille"), ("Julien Moreau", "Julien"), ("Sophie Garnier", "Sophie"),
           ("Antoine Rousseau", "Antoine"), ("Élodie Martin", "Élodie"), ("Nicolas Faure", "Nicolas")],
    "ru": [("Анна Смирнова", "Анна Смирнова"), ("Дмитрий Козлов", "Дмитрий Козлов"), ("Ольга Васильева", "Ольга Васильева"),
           ("Сергей Морозов", "Сергей Морозов"), ("Екатерина Новикова", "Екатерина Новикова"),
           ("Алексей Соколов", "Алексей Соколов")],
    "ar": [("ليلى حداد", "ليلى حداد"), ("عمر الخطيب", "عمر الخطيب"), ("سارة المصري", "سارة المصري"),
           ("يوسف النجار", "يوسف النجار"), ("منى العلي", "منى العلي"), ("خالد السعدي", "خالد السعدي")],
    "ja": [("佐藤 美咲", "佐藤"), ("鈴木 健太", "鈴木"), ("高橋 由美", "高橋"), ("田中 翔", "田中"), ("伊藤 彩", "伊藤"),
           ("渡辺 大輔", "渡辺")],
    "ko": [("김민지", "김민지"), ("이준호", "이준호"), ("박서연", "박서연"), ("최현우", "최현우"), ("정하은", "정하은"),
           ("강도윤", "강도윤")],
}

# 生成器新加进库里的客户：(名, 姓, 城市, 国家（库里的英文值）, 邮箱前缀, 电话)
NEW_CUSTOMERS = {
    "en": [("Megan", "Doyle", "Leeds", "United Kingdom", "megan.doyle", "+44 113 496 0712"),
           ("Jordan", "Price", "Denver", "USA", "jordan.price", "+1 303 555 0148")],
    "zh": [("芳", "王", "杭州", "China", "wang.fang", "+86 571 8823 4410"),
           ("建国", "刘", "成都", "China", "liu.jianguo", "+86 28 8655 1203")],
    "fr": [("Hélène", "Dubois", "Lyon", "France", "helene.dubois", "+33 4 72 10 45 88"),
           ("Mathéo", "Girard", "Bordeaux", "France", "matheo.girard", "+33 5 56 21 07 34")],
    "ru": [("Ирина", "Кузнецова", "Санкт-Петербург", "Russia", "irina.kuznetsova", "+7 812 555-21-43"),
           ("Павел", "Орлов", "Казань", "Russia", "pavel.orlov", "+7 843 555-07-19")],
    "ar": [("ليلى", "حداد", "عمّان", "Jordan", "layla.haddad", "+962 6 555 0182"),
           ("كريم", "منصور", "القاهرة", "Egypt", "karim.mansour", "+20 2 2555 0147")],
    "ja": [("陽菜", "中村", "横浜", "Japan", "hina.nakamura", "+81 45-555-0193"),
           ("蓮", "小林", "福岡", "Japan", "ren.kobayashi", "+81 92-555-0127")],
    "ko": [("지우", "윤", "부산", "South Korea", "jiwoo.yoon", "+82 51-555-0164"),
           ("서준", "한", "대전", "South Korea", "seojun.han", "+82 42-555-0138")],
}

COMPANY = {"en": "Harbor Lane Music", "zh": "声海音像", "fr": "Disques Mistral", "ru": "Северная пластинка",
           "ar": "تسجيلات نغم", "ja": "みなと音楽堂", "ko": "한빛뮤직"}

TEAMS = {
    "en": {"support": "Customer Support", "finance": "Finance", "marketing": "Marketing", "hr": "People Ops"},
    "zh": {"support": "客服部", "finance": "财务部", "marketing": "市场部", "hr": "人力资源部"},
    "fr": {"support": "Service client", "finance": "Comptabilité", "marketing": "Marketing", "hr": "Ressources humaines"},
    "ru": {"support": "служба поддержки", "finance": "бухгалтерия", "marketing": "отдел маркетинга", "hr": "отдел кадров"},
    "ar": {"support": "خدمة العملاء", "finance": "المالية", "marketing": "التسويق", "hr": "الموارد البشرية"},
    "ja": {"support": "カスタマーサポート", "finance": "経理部", "marketing": "マーケティング部", "hr": "人事部"},
    "ko": {"support": "고객지원팀", "finance": "재무팀", "marketing": "마케팅팀", "hr": "인사팀"},
}

REGIONS = {  # 欧洲、北美、拉美、亚太、其他：看板上原样显示的区域名
    "en": ["Europe", "North America", "Latin America", "Asia-Pacific", "Other"],
    "zh": ["欧洲", "北美", "拉丁美洲", "亚太", "其他"],
    "fr": ["Europe", "Amérique du Nord", "Amérique latine", "Asie-Pacifique", "Autres"],
    "ru": ["Европа", "Северная Америка", "Латинская Америка", "Азиатско-Тихоокеанский регион", "Прочие"],
    "ar": ["أوروبا", "أمريكا الشمالية", "أمريكا اللاتينية", "آسيا والمحيط الهادئ", "أخرى"],
    "ja": ["ヨーロッパ", "北米", "中南米", "アジア太平洋", "その他"],
    "ko": ["유럽", "북미", "중남미", "아시아태평양", "기타"],
}

_GENRES = ["Rock", "Jazz", "Metal", "Alternative & Punk", "Rock And Roll", "Blues", "Latin", "Reggae", "Pop",
           "Soundtrack", "Bossa Nova", "Easy Listening", "Heavy Metal", "R&B/Soul", "Electronica/Dance", "World",
           "Hip Hop/Rap", "Science Fiction", "TV Shows", "Sci Fi & Fantasy", "Drama", "Comedy", "Alternative",
           "Classical", "Opera"]
_DISPLAY = {
    "en": ["Rock", "Jazz", "Metal", "Punk & Alternative", "Rock & Roll", "Blues", "Latin", "Reggae", "Pop",
           "Film Scores", "Bossa Nova & MPB", "Easy Listening & Lounge", "Classic Heavy Metal", "R&B and Soul",
           "Electronic & Dance", "World Music", "Hip-Hop & Rap", "Sci-Fi Series", "TV Series", "Sci-Fi & Fantasy",
           "Drama Series", "Comedy", "Alternative Rock", "Classical Music", "Opera"],
    "zh": ["摇滚", "爵士", "金属", "另类与朋克", "早期摇滚", "蓝调", "拉丁", "雷鬼", "流行", "影视原声", "波萨诺瓦", "轻音乐", "重金属",
           "节奏布鲁斯与灵魂乐", "电子舞曲", "世界音乐", "嘻哈与说唱", "科幻剧", "电视节目", "科幻与奇幻", "剧集", "喜剧", "另类", "古典",
           "歌剧"],
    "fr": ["Rock", "Jazz", "Métal", "Alternatif et punk", "Rock'n'roll", "Blues", "Musique latine", "Reggae", "Pop",
           "Bandes originales", "Bossa nova", "Musique d'ambiance", "Heavy metal", "R&B et soul", "Électro et dance",
           "Musiques du monde", "Hip-hop et rap", "Science-fiction", "Séries TV", "SF et fantasy", "Drame", "Comédie",
           "Alternatif", "Classique", "Opéra"],
    "ru": ["Рок", "Джаз", "Метал", "Альтернатива и панк", "Рок-н-ролл", "Блюз", "Латиноамериканская музыка", "Регги",
           "Поп", "Саундтреки", "Босса-нова", "Лёгкая музыка", "Хеви-метал", "R&B и соул",
           "Электроника и танцевальная музыка", "Музыка мира", "Хип-хоп и рэп", "Научная фантастика", "Телешоу",
           "Фантастика и фэнтези", "Драма", "Комедия", "Альтернатива", "Классика", "Опера"],
    "ar": ["روك", "جاز", "ميتال", "بديل وبانك", "روك أند رول", "بلوز", "لاتيني", "ريغي", "بوب", "موسيقى تصويرية",
           "بوسا نوفا", "موسيقى هادئة", "هيفي ميتال", "آر أند بي وسول", "إلكترونية وراقصة", "موسيقى العالم", "هيب هوب وراب",
           "خيال علمي", "برامج تلفزيونية", "خيال علمي وفانتازيا", "دراما", "كوميديا", "بديل", "كلاسيكي", "أوبرا"],
    "ja": ["ロック", "ジャズ", "メタル", "オルタナティブ／パンク", "ロックンロール", "ブルース", "ラテン", "レゲエ", "ポップス",
           "サウンドトラック", "ボサノヴァ", "イージーリスニング", "ヘヴィメタル", "R&B／ソウル", "エレクトロニカ／ダンス",
           "ワールドミュージック", "ヒップホップ／ラップ", "SFドラマ", "テレビ番組", "SF＆ファンタジー", "ドラマ", "コメディ",
           "オルタナティブ", "クラシック", "オペラ"],
    "ko": ["록", "재즈", "메탈", "얼터너티브/펑크", "로큰롤", "블루스", "라틴", "레게", "팝", "사운드트랙", "보사노바", "이지 리스닝",
           "헤비메탈", "R&B/소울", "일렉트로니카/댄스", "월드 뮤직", "힙합/랩", "SF 드라마", "TV 프로그램", "SF와 판타지", "드라마",
           "코미디", "얼터너티브", "클래식", "오페라"],
}
GENRE_DISPLAY = {lang: dict(zip(_GENRES, names)) for lang, names in _DISPLAY.items()}

REFUND_REASONS = {
    "en": ["Charged twice after a payment timeout", "Customer could not download the files",
           "Ordered the wrong album by mistake", "Corrupted audio in two tracks"],
    "zh": ["支付超时后被重复扣款", "客户无法下载文件", "客户误购了另一张专辑", "有两首曲目的音频损坏"],
    "fr": ["Débité deux fois après un délai de paiement dépassé", "Le client n'a pas pu télécharger les fichiers",
           "Mauvais album commandé par erreur", "Audio corrompu sur deux titres"],
    "ru": ["Двойное списание после тайм-аута оплаты", "Клиент не смог скачать файлы", "По ошибке заказан не тот альбом",
           "Повреждённый звук в двух треках"],
    "ar": ["خصم المبلغ مرتين بعد انتهاء مهلة الدفع", "لم يتمكن العميل من تنزيل الملفات", "طلب ألبومًا آخر عن طريق الخطأ",
           "صوت تالف في مقطوعتين"],
    "ja": ["決済タイムアウト後に二重請求された", "お客様がファイルをダウンロードできなかった", "誤って別のアルバムを注文した",
           "2 曲で音声データが破損していた"],
    "ko": ["결제 시간 초과 후 이중 결제됨", "고객이 파일을 내려받지 못함", "실수로 다른 앨범을 주문함", "두 곡의 음원 파일이 손상됨"],
}

# ---------------------------------------------------------------- README 与迁移注释

README = {
    "en": """# {company}: back-office database

This repository holds the SQLite database behind the {company} web shop and the scripts we use to change it.

- `data/chinook.db`: the local copy of the database (SQLite 3).
- `migrations/`: every schema change, one numbered file each, named `NNNN_short_description.sql` (four digits, then lowercase letters, digits and underscores).
- `scripts/migrate.py`: applies the migrations that have not been applied yet, in number order, and records each one in the `schema_migrations` table. Run it from the repository root: `python3 scripts/migrate.py`.
{reports}- `docs/`: change requests, rules and report specifications.

## House rules

1. The schema changes only through a new migration file applied with `scripts/migrate.py`. Never edit a migration that has already been applied: the script refuses to run if an applied file has changed.
2. A migration keeps the existing data. SQLite cannot change every constraint in place; when a table has to be rebuilt, copy its rows over and recreate its indexes and triggers.
3. The application opens the database with `PRAGMA foreign_keys = ON`.
4. One-off data fixes (backfills) are kept as SQL files in `scripts/`, so that we can run the same fix on staging and production.
""",
    "zh": """# {company} 后台数据库

本仓库存放{company}网店背后的 SQLite 数据库，以及我们修改它时用的脚本。

- `data/chinook.db`：数据库的本地副本（SQLite 3）。
- `migrations/`：每次结构变更一个带编号的文件，命名为 `NNNN_short_description.sql`（四位数字，后接小写字母、数字和下划线）。
- `scripts/migrate.py`：按编号顺序执行尚未执行的迁移，并把每一次记入 `schema_migrations` 表。在仓库根目录运行：`python3 scripts/migrate.py`。
{reports}- `docs/`：变更申请、规则和报表口径。

## 约定

1. 表结构只能通过新的迁移文件修改，并用 `scripts/migrate.py` 执行。已经执行过的迁移一律不改：文件被改过，脚本会拒绝运行。
2. 迁移必须保留现有数据。SQLite 并非所有约束都能原地修改；需要重建表时，要把数据搬过去，并重建它的索引和触发器。
3. 应用程序打开数据库时会执行 `PRAGMA foreign_keys = ON`。
4. 一次性的数据修补（回填）以 SQL 文件的形式保存在 `scripts/` 下，方便在预发和生产环境上跑同样的修补。
""",
    "fr": """# {company} : base de données du back-office

Ce dépôt contient la base SQLite qui fait tourner la boutique en ligne {company}, ainsi que les scripts que nous utilisons pour la modifier.

- `data/chinook.db` : la copie locale de la base (SQLite 3).
- `migrations/` : chaque changement de schéma, un fichier numéroté par changement, nommé `NNNN_short_description.sql` (quatre chiffres, puis des minuscules, des chiffres et des tirets bas).
- `scripts/migrate.py` : applique, dans l'ordre des numéros, les migrations qui ne l'ont pas encore été, et enregistre chacune dans la table `schema_migrations`. À lancer depuis la racine du dépôt : `python3 scripts/migrate.py`.
{reports}- `docs/` : demandes de changement, règles et spécifications des rapports.

## Règles de la maison

1. Le schéma ne change que par un nouveau fichier de migration appliqué avec `scripts/migrate.py`. On ne modifie jamais une migration déjà appliquée : le script refuse de tourner si un fichier appliqué a changé.
2. Une migration conserve les données existantes. SQLite ne sait pas modifier toutes les contraintes sur place ; quand il faut reconstruire une table, on recopie ses lignes et on recrée ses index et ses déclencheurs.
3. L'application ouvre la base avec `PRAGMA foreign_keys = ON`.
4. Les corrections ponctuelles de données (rattrapages) sont conservées sous forme de fichiers SQL dans `scripts/`, pour pouvoir rejouer la même correction en préproduction et en production.
""",
    "ru": """# {company}: база данных бэк-офиса

В этом репозитории лежит база данных SQLite, на которой работает интернет-магазин «{company}», и скрипты, которыми мы её меняем.

- `data/chinook.db` — локальная копия базы (SQLite 3).
- `migrations/` — все изменения схемы, по одному пронумерованному файлу на изменение, с именем `NNNN_short_description.sql` (четыре цифры, затем строчные латинские буквы, цифры и подчёркивания).
- `scripts/migrate.py` — применяет ещё не применённые миграции по порядку номеров и записывает каждую в таблицу `schema_migrations`. Запускать из корня репозитория: `python3 scripts/migrate.py`.
{reports}- `docs/` — заявки на изменения, правила и описания отчётов.

## Правила

1. Схема меняется только новым файлом миграции, который применяется через `scripts/migrate.py`. Уже применённые миграции не редактируются: если такой файл изменился, скрипт откажется работать.
2. Миграция сохраняет существующие данные. SQLite умеет менять на месте не все ограничения; если таблицу приходится пересоздавать, строки переносятся, а её индексы и триггеры создаются заново.
3. Приложение открывает базу с `PRAGMA foreign_keys = ON`.
4. Разовые исправления данных (бэкфиллы) хранятся в виде SQL-файлов в `scripts/`, чтобы то же исправление можно было повторить на стейджинге и в продакшене.
""",
    "ar": """# {company}: قاعدة بيانات المكتب الخلفي

يضم هذا المستودع قاعدة بيانات SQLite التي يعمل عليها متجر {company} الإلكتروني، والسكربتات التي نستخدمها لتعديلها.

- `data/chinook.db`: النسخة المحلية من قاعدة البيانات (SQLite 3).
- `migrations/`: كل تغيير في المخطط في ملف مرقّم خاص به، باسم `NNNN_short_description.sql` (أربعة أرقام، ثم أحرف لاتينية صغيرة وأرقام وشرطات سفلية).
- `scripts/migrate.py`: يطبّق الترحيلات التي لم تُطبَّق بعد بترتيب أرقامها، ويسجّل كل ترحيل في جدول `schema_migrations`. يُشغَّل من جذر المستودع: `python3 scripts/migrate.py`.
{reports}- `docs/`: طلبات التغيير والقواعد ومواصفات التقارير.

## قواعد العمل

1. لا يتغيّر المخطط إلا بملف ترحيل جديد يُطبَّق عبر `scripts/migrate.py`. لا نعدّل أبدًا ترحيلًا طُبِّق من قبل، فالسكربت يرفض العمل إذا تغيّر ملف ترحيل سبق تطبيقه.
2. يحافظ الترحيل على البيانات الموجودة. لا يستطيع SQLite تعديل كل القيود في مكانها؛ وإذا لزم إعادة بناء جدول، تُنسخ صفوفه ويُعاد إنشاء فهارسه ومشغّلاته.
3. يفتح التطبيق قاعدة البيانات مع `PRAGMA foreign_keys = ON`.
4. تُحفظ إصلاحات البيانات التي تُجرى مرة واحدة (التعبئة اللاحقة) في ملفات SQL في `scripts/`، حتى نشغّل الإصلاح نفسه على بيئتي الاختبار والإنتاج.
""",
    "ja": """# {company} バックオフィス データベース

このリポジトリには、{company}のオンラインショップを支える SQLite データベースと、その変更に使うスクリプトが入っています。

- `data/chinook.db`：データベースのローカルコピー（SQLite 3）。
- `migrations/`：スキーマ変更を 1 件につき 1 ファイル、番号付きで置きます。ファイル名は `NNNN_short_description.sql`（4 桁の数字のあとに英小文字・数字・アンダースコア）。
- `scripts/migrate.py`：未適用のマイグレーションを番号順に適用し、1 件ずつ `schema_migrations` テーブルに記録します。リポジトリのルートで `python3 scripts/migrate.py` を実行してください。
{reports}- `docs/`：変更依頼、ルール、帳票の仕様。

## 運用ルール

1. スキーマの変更は、新しいマイグレーションファイルを `scripts/migrate.py` で適用する方法に限ります。適用済みのマイグレーションは絶対に編集しないでください。適用済みのファイルが変わっていると、スクリプトは実行を拒否します。
2. マイグレーションでは既存データを残してください。SQLite ではすべての制約をその場で変更できるわけではありません。テーブルを作り直す場合は、行を移し替え、インデックスとトリガーも作り直してください。
3. アプリケーションは `PRAGMA foreign_keys = ON` でデータベースを開きます。
4. 一回限りのデータ修正（バックフィル）は SQL ファイルとして `scripts/` に残し、ステージングと本番でも同じ修正を実行できるようにします。
""",
    "ko": """# {company} 백오피스 데이터베이스

이 저장소에는 {company} 온라인 스토어가 쓰는 SQLite 데이터베이스와, 이를 변경할 때 쓰는 스크립트가 들어 있습니다.

- `data/chinook.db`: 데이터베이스의 로컬 사본(SQLite 3).
- `migrations/`: 스키마 변경을 건마다 번호를 붙인 파일 하나로 둡니다. 파일 이름은 `NNNN_short_description.sql`(숫자 네 자리 뒤에 영문 소문자, 숫자, 밑줄)입니다.
- `scripts/migrate.py`: 아직 적용하지 않은 마이그레이션을 번호 순서대로 적용하고, 하나씩 `schema_migrations` 테이블에 기록합니다. 저장소 루트에서 `python3 scripts/migrate.py`로 실행합니다.
{reports}- `docs/`: 변경 요청, 규칙, 리포트 명세.

## 운영 규칙

1. 스키마는 새 마이그레이션 파일을 `scripts/migrate.py`로 적용하는 방법으로만 바꿉니다. 이미 적용된 마이그레이션은 절대 고치지 않습니다. 적용된 파일이 바뀌면 스크립트가 실행을 거부합니다.
2. 마이그레이션은 기존 데이터를 보존해야 합니다. SQLite는 모든 제약 조건을 제자리에서 바꿀 수 없습니다. 테이블을 다시 만들어야 할 때는 행을 옮기고 인덱스와 트리거도 다시 만듭니다.
3. 애플리케이션은 `PRAGMA foreign_keys = ON`으로 데이터베이스를 엽니다.
4. 일회성 데이터 수정(백필)은 `scripts/`에 SQL 파일로 남겨, 스테이징과 운영 환경에서도 같은 수정을 실행할 수 있게 합니다.
""",
}

README_REPORTS = {
    "en": "- `reports/`: the SQL of each finance report. `python3 scripts/report.py <name>` runs `reports/<name>.sql` against the database and writes `out/<name>.csv`.\n",
    "zh": "- `reports/`：各张财务报表的 SQL。`python3 scripts/report.py <name>` 会对数据库执行 `reports/<name>.sql`，结果写到 `out/<name>.csv`。\n",
    "fr": "- `reports/` : le SQL de chaque rapport financier. `python3 scripts/report.py <name>` exécute `reports/<name>.sql` sur la base et écrit `out/<name>.csv`.\n",
    "ru": "- `reports/` — SQL финансовых отчётов. `python3 scripts/report.py <name>` выполняет `reports/<name>.sql` на базе и записывает результат в `out/<name>.csv`.\n",
    "ar": "- `reports/`: استعلام SQL لكل تقرير مالي. يشغّل الأمر `python3 scripts/report.py <name>` الملف `reports/<name>.sql` على قاعدة البيانات ويكتب النتيجة في `out/<name>.csv`.\n",
    "ja": "- `reports/`：各経理帳票の SQL。`python3 scripts/report.py <name>` で `reports/<name>.sql` をデータベースに対して実行し、結果を `out/<name>.csv` に書き出します。\n",
    "ko": "- `reports/`: 재무 리포트별 SQL. `python3 scripts/report.py <name>`을 실행하면 `reports/<name>.sql`을 데이터베이스에 실행하고 결과를 `out/<name>.csv`에 씁니다.\n",
}

COMMENTS = {
    "en": {"initial": "Initial schema, imported from the Chinook sample database.",
           "playlist_name_index": "Speed up playlist search by name.",
           "track_name_index": "Speed up the track search box.",
           "invoice_date_index": "Monthly reports filter invoices by date.",
           "album_title_index": "Album lookups by title on the storefront.",
           "rule_guard": "Enforce {rule} with triggers (our usual way for CHECK-like rules).",
           "unique_rule": "Enforce {rule} with a unique index.",
           "add_column": "Add {column} (empty for now; to be backfilled).",
           "oracle_mig": "{chg}: {title}",
           "oracle_rules": "Bring the database in line with docs/db-rules.md ({rules}).",
           "oracle_backfill": "Backfill {column} as described in docs/backfills/{doc}.md."},
    "zh": {"initial": "初始表结构，取自 Chinook 示例数据库。",
           "playlist_name_index": "加快按名称搜索歌单。",
           "track_name_index": "加快曲目搜索框的查询。",
           "invoice_date_index": "月度报表按日期筛选发票。",
           "album_title_index": "商城按标题查专辑。",
           "rule_guard": "用触发器落实 {rule}（类 CHECK 规则的惯用做法）。",
           "unique_rule": "用唯一索引落实 {rule}。",
           "add_column": "新增 {column}（暂时为空，待回填）。",
           "oracle_mig": "{chg}：{title}",
           "oracle_rules": "使数据库符合 docs/db-rules.md（{rules}）。",
           "oracle_backfill": "按 docs/backfills/{doc}.md 回填 {column}。"},
    "fr": {"initial": "Schéma initial, importé de la base d'exemple Chinook.",
           "playlist_name_index": "Accélère la recherche de playlists par nom.",
           "track_name_index": "Accélère la recherche de titres.",
           "invoice_date_index": "Les rapports mensuels filtrent les factures par date.",
           "album_title_index": "Recherche d'albums par titre sur la boutique.",
           "rule_guard": "Applique {rule} par des déclencheurs (notre façon de faire pour les règles de type CHECK).",
           "unique_rule": "Applique {rule} par un index unique.",
           "add_column": "Ajoute {column} (vide pour l'instant, à remplir par rattrapage).",
           "oracle_mig": "{chg} : {title}",
           "oracle_rules": "Met la base en conformité avec docs/db-rules.md ({rules}).",
           "oracle_backfill": "Rattrapage de {column} selon docs/backfills/{doc}.md."},
    "ru": {"initial": "Исходная схема из демонстрационной базы Chinook.",
           "playlist_name_index": "Ускоряет поиск плейлистов по названию.",
           "track_name_index": "Ускоряет поиск треков.",
           "invoice_date_index": "Ежемесячные отчёты фильтруют счета по дате.",
           "album_title_index": "Поиск альбомов по названию на витрине.",
           "rule_guard": "Правило {rule} через триггеры (наш обычный способ для правил вроде CHECK).",
           "unique_rule": "Правило {rule} через уникальный индекс.",
           "add_column": "Добавляет {column} (пока пустой, заполнится бэкфиллом).",
           "oracle_mig": "{chg}: {title}",
           "oracle_rules": "Приводит базу в соответствие с docs/db-rules.md ({rules}).",
           "oracle_backfill": "Бэкфилл {column} по docs/backfills/{doc}.md."},
    "ar": {"initial": "المخطط الأولي، مستورد من قاعدة بيانات Chinook التجريبية.",
           "playlist_name_index": "تسريع البحث عن قوائم التشغيل بالاسم.",
           "track_name_index": "تسريع مربع البحث عن المقطوعات.",
           "invoice_date_index": "التقارير الشهرية تصفّي الفواتير حسب التاريخ.",
           "album_title_index": "البحث عن الألبومات بالعنوان في واجهة المتجر.",
           "rule_guard": "تطبيق {rule} بمشغّلات (طريقتنا المعتادة للقواعد الشبيهة بـ CHECK).",
           "unique_rule": "تطبيق {rule} بفهرس فريد.",
           "add_column": "إضافة {column} (فارغ حاليًا، يُعبّأ لاحقًا).",
           "oracle_mig": "{chg}: {title}",
           "oracle_rules": "مطابقة قاعدة البيانات مع docs/db-rules.md ({rules}).",
           "oracle_backfill": "تعبئة {column} وفق docs/backfills/{doc}.md."},
    "ja": {"initial": "初期スキーマ（Chinook サンプルデータベースより）。",
           "playlist_name_index": "プレイリストの名前検索を速くする。",
           "track_name_index": "曲検索ボックスを速くする。",
           "invoice_date_index": "月次帳票は請求書を日付で絞り込むため。",
           "album_title_index": "ストアでのアルバムのタイトル検索用。",
           "rule_guard": "{rule} をトリガーで担保する（CHECK 相当のルールのいつものやり方）。",
           "unique_rule": "{rule} をユニークインデックスで担保する。",
           "add_column": "{column} を追加（当面は空。後でバックフィルする）。",
           "oracle_mig": "{chg}：{title}",
           "oracle_rules": "docs/db-rules.md に合わせる（{rules}）。",
           "oracle_backfill": "docs/backfills/{doc}.md に従い {column} をバックフィル。"},
    "ko": {"initial": "초기 스키마(Chinook 샘플 데이터베이스에서 가져옴).",
           "playlist_name_index": "플레이리스트 이름 검색 속도 개선.",
           "track_name_index": "곡 검색창 속도 개선.",
           "invoice_date_index": "월간 리포트가 인보이스를 날짜로 거르기 때문에 추가.",
           "album_title_index": "스토어에서 앨범을 제목으로 찾을 때 사용.",
           "rule_guard": "{rule} 규칙을 트리거로 보장(CHECK 성격 규칙에 쓰는 기본 방식).",
           "unique_rule": "{rule} 규칙을 유니크 인덱스로 보장.",
           "add_column": "{column} 컬럼 추가(당분간 비워 두고 나중에 백필).",
           "oracle_mig": "{chg}: {title}",
           "oracle_rules": "docs/db-rules.md에 맞춤({rules}).",
           "oracle_backfill": "docs/backfills/{doc}.md에 따라 {column} 백필."},
}

# ---------------------------------------------------------------- 变更单（迁移家族）

CHG_HEAD = {
    "en": "# {chg}: {title}\n\n- Requested by: {requester} ({team})\n- Date: {date}\n- Status: approved\n\n## Why\n\n{why}\n\n## Change\n\n{change}\n\n## Data\n\n{data}\n",
    "zh": "# {chg}：{title}\n\n- 申请人：{requester}（{team}）\n- 日期：{date}\n- 状态：已批准\n\n## 原因\n\n{why}\n\n## 变更内容\n\n{change}\n\n## 数据\n\n{data}\n",
    "fr": "# {chg} : {title}\n\n- Demandé par : {requester} ({team})\n- Date : {date}\n- Statut : approuvé\n\n## Pourquoi\n\n{why}\n\n## Changement\n\n{change}\n\n## Données\n\n{data}\n",
    "ru": "# {chg}: {title}\n\n- Заявитель: {requester} ({team})\n- Дата: {date}\n- Статус: одобрено\n\n## Зачем\n\n{why}\n\n## Что меняем\n\n{change}\n\n## Данные\n\n{data}\n",
    "ar": "# {chg}: {title}\n\n- مقدّم الطلب: {requester} ({team})\n- التاريخ: {date}\n- الحالة: موافَق عليه\n\n## السبب\n\n{why}\n\n## التغيير\n\n{change}\n\n## البيانات\n\n{data}\n",
    "ja": "# {chg}：{title}\n\n- 依頼者：{requester}（{team}）\n- 日付：{date}\n- ステータス：承認済み\n\n## 背景\n\n{why}\n\n## 変更内容\n\n{change}\n\n## データ\n\n{data}\n",
    "ko": "# {chg}: {title}\n\n- 요청자: {requester}({team})\n- 날짜: {date}\n- 상태: 승인됨\n\n## 배경\n\n{why}\n\n## 변경 내용\n\n{change}\n\n## 데이터\n\n{data}\n",
}

REFUND_TABLE = "\n\n| InvoiceId | RefundedOn | Reason |\n| --- | --- | --- |\n{rows}"

CHG = {
    "contact": {
        "team": "support",
        "en": ("Move customer phone and fax numbers into their own table",
               "Support wants to keep more than one way to reach a customer, and the phone columns on `Customer` are in the way.",
               "1. Create the table `CustomerPhone`:\n   - `CustomerId` INTEGER, not null, references `Customer(CustomerId)` with `ON DELETE CASCADE`;\n   - `Kind` TEXT, not null, either `phone` or `fax`;\n   - `Number` TEXT, not null;\n   - primary key (`CustomerId`, `Kind`).\n2. Remove the columns `Phone` and `Fax` from `Customer`.",
               "Each customer's current phone number becomes a `phone` row and each fax number a `fax` row, with the number copied exactly as stored. A customer whose number is NULL or empty gets no row of that kind."),
        "zh": ("把客户的电话和传真号码移到单独的表",
               "客服希望一个客户能留多种联系方式，`Customer` 上的电话字段成了障碍。",
               "1. 新建表 `CustomerPhone`：\n   - `CustomerId` INTEGER，非空，引用 `Customer(CustomerId)`，带 `ON DELETE CASCADE`；\n   - `Kind` TEXT，非空，取值为 `phone` 或 `fax`；\n   - `Number` TEXT，非空；\n   - 主键为（`CustomerId`, `Kind`）。\n2. 从 `Customer` 删除 `Phone` 和 `Fax` 两列。",
               "每位客户现有的电话号码变成一行 `phone`，传真号码变成一行 `fax`，号码按原样照抄。号码为 NULL 或空字符串的，不生成对应类型的行。"),
        "fr": ("Déplacer les numéros de téléphone et de fax des clients dans une table dédiée",
               "Le service client veut pouvoir enregistrer plusieurs moyens de joindre un client, et les colonnes de téléphone de `Customer` le bloquent.",
               "1. Créer la table `CustomerPhone` :\n   - `CustomerId` INTEGER, non nul, référence `Customer(CustomerId)` avec `ON DELETE CASCADE` ;\n   - `Kind` TEXT, non nul, `phone` ou `fax` ;\n   - `Number` TEXT, non nul ;\n   - clé primaire (`CustomerId`, `Kind`).\n2. Supprimer les colonnes `Phone` et `Fax` de `Customer`.",
               "Le numéro de téléphone actuel de chaque client devient une ligne `phone`, et son numéro de fax une ligne `fax`, recopiés exactement tels qu'ils sont stockés. Un client dont le numéro est NULL ou vide n'a pas de ligne de ce type."),
        "ru": ("Вынести телефоны и факсы клиентов в отдельную таблицу",
               "Служба поддержки хочет хранить несколько способов связи с клиентом, а телефонные колонки в `Customer` этому мешают.",
               "1. Создать таблицу `CustomerPhone`:\n   - `CustomerId` INTEGER, не NULL, ссылается на `Customer(CustomerId)` с `ON DELETE CASCADE`;\n   - `Kind` TEXT, не NULL, `phone` или `fax`;\n   - `Number` TEXT, не NULL;\n   - первичный ключ (`CustomerId`, `Kind`).\n2. Удалить из `Customer` колонки `Phone` и `Fax`.",
               "Текущий телефон каждого клиента становится строкой `phone`, номер факса — строкой `fax`; номер копируется ровно в том виде, в каком хранится. Если номер NULL или пустой, строки такого вида у клиента нет."),
        "ar": ("نقل أرقام هواتف العملاء والفاكس إلى جدول مستقل",
               "يريد فريق خدمة العملاء حفظ أكثر من وسيلة للتواصل مع العميل، وأعمدة الهاتف في `Customer` تعيق ذلك.",
               "1. إنشاء الجدول `CustomerPhone`:\n   - `CustomerId` من النوع INTEGER، غير فارغ، يشير إلى `Customer(CustomerId)` مع `ON DELETE CASCADE`؛\n   - `Kind` من النوع TEXT، غير فارغ، قيمته `phone` أو `fax`؛\n   - `Number` من النوع TEXT، غير فارغ؛\n   - المفتاح الأساسي (`CustomerId`, `Kind`).\n2. حذف العمودين `Phone` و`Fax` من `Customer`.",
               "يصبح رقم الهاتف الحالي لكل عميل صفًّا من النوع `phone`، ورقم الفاكس صفًّا من النوع `fax`، ويُنسخ الرقم كما هو مخزَّن تمامًا. العميل الذي رقمه NULL أو فارغ لا يُنشأ له صف من ذلك النوع."),
        "ja": ("顧客の電話番号と FAX 番号を専用テーブルに移す",
               "カスタマーサポートから、1 人の顧客に複数の連絡手段を登録したいという要望があり、`Customer` の電話番号カラムが妨げになっています。",
               "1. テーブル `CustomerPhone` を作成する：\n   - `CustomerId` INTEGER、NOT NULL、`Customer(CustomerId)` を参照し `ON DELETE CASCADE`\n   - `Kind` TEXT、NOT NULL、`phone` または `fax`\n   - `Number` TEXT、NOT NULL\n   - 主キーは（`CustomerId`, `Kind`）\n2. `Customer` から `Phone` と `Fax` の 2 カラムを削除する。",
               "各顧客の現在の電話番号は `phone` の行に、FAX 番号は `fax` の行にします。番号は保存されているとおりにそのまま写してください。番号が NULL または空文字の場合、その種類の行は作りません。"),
        "ko": ("고객 전화번호와 팩스 번호를 별도 테이블로 옮기기",
               "고객지원팀에서 고객 한 명에게 여러 연락처를 저장하고 싶어 하는데, `Customer`의 전화번호 컬럼이 걸림돌입니다.",
               "1. `CustomerPhone` 테이블을 만듭니다.\n   - `CustomerId` INTEGER, NOT NULL, `Customer(CustomerId)` 참조, `ON DELETE CASCADE`\n   - `Kind` TEXT, NOT NULL, `phone` 또는 `fax`\n   - `Number` TEXT, NOT NULL\n   - 기본 키 (`CustomerId`, `Kind`)\n2. `Customer`에서 `Phone`, `Fax` 컬럼을 삭제합니다.",
               "각 고객의 현재 전화번호는 `phone` 행이 되고, 팩스 번호는 `fax` 행이 됩니다. 번호는 저장된 그대로 옮깁니다. 번호가 NULL이거나 빈 문자열이면 그 종류의 행은 만들지 않습니다."),
    },
    "cents": {
        "team": "finance",
        "en": ("Store invoice amounts as whole cents",
               "Rounding differences between the shop and the accounting export keep turning up. From now on amounts are stored as integers in cents.",
               "1. In `Invoice`, replace `Total` with `TotalCents`: INTEGER, not null, never negative.\n2. In `InvoiceLine`, replace `UnitPrice` with `UnitPriceCents`: INTEGER, not null, never negative.\n\nThe old columns are removed. Nothing else in the two tables changes.",
               "Convert each amount to cents: multiply by 100 and round to the nearest whole number (1.99 becomes 199)."),
        "zh": ("发票金额改为以分为单位的整数",
               "网店和会计导出之间总是出现四舍五入的差额。今后金额一律以整数（分）存储。",
               "1. 在 `Invoice` 中用 `TotalCents` 取代 `Total`：INTEGER，非空，不得为负。\n2. 在 `InvoiceLine` 中用 `UnitPriceCents` 取代 `UnitPrice`：INTEGER，非空，不得为负。\n\n旧列删除，两张表的其他部分不变。",
               "金额换算成分：乘以 100 后四舍五入到整数（1.99 变成 199）。"),
        "fr": ("Stocker les montants des factures en centimes entiers",
               "Des écarts d'arrondi reviennent sans cesse entre la boutique et l'export comptable. Désormais, les montants sont stockés en centimes, sous forme d'entiers.",
               "1. Dans `Invoice`, remplacer `Total` par `TotalCents` : INTEGER, non nul, jamais négatif.\n2. Dans `InvoiceLine`, remplacer `UnitPrice` par `UnitPriceCents` : INTEGER, non nul, jamais négatif.\n\nLes anciennes colonnes sont supprimées. Rien d'autre ne change dans ces deux tables.",
               "Convertir chaque montant en centimes : multiplier par 100 et arrondir à l'entier le plus proche (1.99 devient 199)."),
        "ru": ("Хранить суммы счетов в целых центах",
               "Расхождения из-за округления между магазином и выгрузкой для бухгалтерии всплывают снова и снова. Отныне суммы хранятся целыми числами в центах.",
               "1. В `Invoice` заменить `Total` на `TotalCents`: INTEGER, не NULL, не отрицательное.\n2. В `InvoiceLine` заменить `UnitPrice` на `UnitPriceCents`: INTEGER, не NULL, не отрицательное.\n\nСтарые колонки удаляются. Больше в этих двух таблицах ничего не меняется.",
               "Перевести каждую сумму в центы: умножить на 100 и округлить до ближайшего целого (1.99 превращается в 199)."),
        "ar": ("تخزين مبالغ الفواتير بالسنتات أعدادًا صحيحة",
               "تتكرر فروق التقريب بين المتجر وملف التصدير المحاسبي. من الآن تُخزَّن المبالغ أعدادًا صحيحة بالسنت.",
               "1. في `Invoice`، استبدال `Total` بالعمود `TotalCents`: من النوع INTEGER، غير فارغ، ولا يكون سالبًا.\n2. في `InvoiceLine`، استبدال `UnitPrice` بالعمود `UnitPriceCents`: من النوع INTEGER، غير فارغ، ولا يكون سالبًا.\n\nتُحذف الأعمدة القديمة، ولا يتغيّر شيء آخر في الجدولين.",
               "يُحوَّل كل مبلغ إلى سنتات: يُضرب في 100 ويُقرَّب إلى أقرب عدد صحيح (1.99 يصبح 199)."),
        "ja": ("請求金額を整数のセント単位で保存する",
               "ショップと会計エクスポートの間で端数処理の差が繰り返し出ています。今後、金額はセント単位の整数で保存します。",
               "1. `Invoice` の `Total` を `TotalCents` に置き換える：INTEGER、NOT NULL、負の値は不可。\n2. `InvoiceLine` の `UnitPrice` を `UnitPriceCents` に置き換える：INTEGER、NOT NULL、負の値は不可。\n\n旧カラムは削除します。2 つのテーブルのそれ以外の部分は変えません。",
               "各金額をセントに換算します。100 倍して最も近い整数に丸めます（1.99 は 199）。"),
        "ko": ("인보이스 금액을 센트 단위 정수로 저장하기",
               "스토어와 회계 내보내기 사이에 반올림 차이가 계속 생깁니다. 앞으로 금액은 센트 단위 정수로 저장합니다.",
               "1. `Invoice`의 `Total`을 `TotalCents`로 바꿉니다. INTEGER, NOT NULL, 음수 불가.\n2. `InvoiceLine`의 `UnitPrice`를 `UnitPriceCents`로 바꿉니다. INTEGER, NOT NULL, 음수 불가.\n\n기존 컬럼은 삭제합니다. 두 테이블의 나머지는 바꾸지 않습니다.",
               "금액마다 센트로 환산합니다. 100을 곱한 뒤 가장 가까운 정수로 반올림합니다(1.99는 199)."),
    },
    "country": {
        "team": "marketing",
        "en": ("Countries as a reference table",
               "New sign-ups spell the same country in different ways. Marketing wants a single list to choose from.",
               "1. Create the table `Country`: `CountryId` INTEGER PRIMARY KEY, `Name` TEXT, not null and unique.\n2. Add `CountryId` to `Customer`: INTEGER, may be NULL, references `Country(CountryId)`, with an index on it.\n3. Remove the column `Country` from `Customer`.",
               "Fill `Country` with the distinct non-empty values of `Customer.Country`, numbered 1, 2, 3, … in ascending byte order of the name. Each customer's `CountryId` points to the row for its old country name; a customer without a country gets NULL."),
        "zh": ("国家改用参照表",
               "新注册的用户把同一个国家写成好几种拼法，市场部希望有一份统一的列表可选。",
               "1. 新建表 `Country`：`CountryId` INTEGER PRIMARY KEY，`Name` TEXT，非空且唯一。\n2. 给 `Customer` 增加 `CountryId`：INTEGER，可为 NULL，引用 `Country(CountryId)`，并为它建索引。\n3. 从 `Customer` 删除 `Country` 列。",
               "`Country` 表填入 `Customer.Country` 中所有不同的非空值，按名称的字节序升序编号为 1、2、3……。每位客户的 `CountryId` 指向其原国家名对应的行；没有国家的客户填 NULL。"),
        "fr": ("Les pays dans une table de référence",
               "Les nouveaux inscrits écrivent le même pays de plusieurs façons. Le marketing veut une liste unique où choisir.",
               "1. Créer la table `Country` : `CountryId` INTEGER PRIMARY KEY, `Name` TEXT, non nul et unique.\n2. Ajouter `CountryId` à `Customer` : INTEGER, peut être NULL, référence `Country(CountryId)`, avec un index.\n3. Supprimer la colonne `Country` de `Customer`.",
               "Remplir `Country` avec les valeurs distinctes non vides de `Customer.Country`, numérotées 1, 2, 3… dans l'ordre croissant des octets du nom. Le `CountryId` de chaque client pointe vers la ligne de son ancien pays ; un client sans pays reçoit NULL."),
        "ru": ("Страны — в справочную таблицу",
               "Новые пользователи пишут одну и ту же страну по-разному. Маркетинг хочет единый список для выбора.",
               "1. Создать таблицу `Country`: `CountryId` INTEGER PRIMARY KEY, `Name` TEXT, не NULL и уникальное.\n2. Добавить в `Customer` колонку `CountryId`: INTEGER, может быть NULL, ссылается на `Country(CountryId)`, с индексом.\n3. Удалить из `Customer` колонку `Country`.",
               "Заполнить `Country` различными непустыми значениями `Customer.Country` и пронумеровать их 1, 2, 3, … по возрастанию названия в порядке байтов. `CountryId` каждого клиента указывает на строку с его прежним названием страны; клиенту без страны — NULL."),
        "ar": ("الدول في جدول مرجعي",
               "يكتب المسجّلون الجدد اسم الدولة نفسها بطرق مختلفة، ويريد فريق التسويق قائمة واحدة للاختيار منها.",
               "1. إنشاء الجدول `Country`: `CountryId` من النوع INTEGER PRIMARY KEY، و`Name` من النوع TEXT، غير فارغ وفريد.\n2. إضافة `CountryId` إلى `Customer`: من النوع INTEGER، يجوز أن يكون NULL، يشير إلى `Country(CountryId)`، مع فهرس عليه.\n3. حذف العمود `Country` من `Customer`.",
               "يُملأ `Country` بالقيم غير الفارغة المختلفة من `Customer.Country`، وتُرقَّم 1، 2، 3… تصاعديًا حسب ترتيب بايتات الاسم. يشير `CountryId` لكل عميل إلى صف اسم دولته القديم؛ والعميل الذي لا دولة له يأخذ NULL."),
        "ja": ("国を参照テーブルにする",
               "新規登録で同じ国がいろいろな表記で入力されています。マーケティング部は選択式の統一リストを求めています。",
               "1. テーブル `Country` を作成する：`CountryId` INTEGER PRIMARY KEY、`Name` TEXT（NOT NULL かつ一意）。\n2. `Customer` に `CountryId` を追加する：INTEGER、NULL 可、`Country(CountryId)` を参照、インデックスを張る。\n3. `Customer` から `Country` カラムを削除する。",
               "`Country` には `Customer.Country` の空でない値を重複なく入れ、名前のバイト順の昇順で 1, 2, 3, … と採番します。各顧客の `CountryId` は元の国名の行を指します。国が入っていない顧客は NULL にします。"),
        "ko": ("국가를 참조 테이블로 분리하기",
               "신규 가입자들이 같은 나라를 여러 가지로 표기합니다. 마케팅팀은 고를 수 있는 통일된 목록을 원합니다.",
               "1. `Country` 테이블을 만듭니다. `CountryId` INTEGER PRIMARY KEY, `Name` TEXT(NOT NULL, 고유).\n2. `Customer`에 `CountryId`를 추가합니다. INTEGER, NULL 허용, `Country(CountryId)` 참조, 인덱스 생성.\n3. `Customer`에서 `Country` 컬럼을 삭제합니다.",
               "`Country`에는 `Customer.Country`의 비어 있지 않은 값을 중복 없이 넣고, 이름의 바이트 순서 오름차순으로 1, 2, 3, … 번호를 매깁니다. 각 고객의 `CountryId`는 기존 국가명에 해당하는 행을 가리킵니다. 국가가 없는 고객은 NULL로 둡니다."),
    },
    "manager": {
        "team": "hr",
        "en": ("Rename ReportsTo and mark employees who have left",
               "The new HR system calls the reporting line \"manager\", and we need to keep former employees on file without deleting them.",
               "1. Rename `Employee.ReportsTo` to `ManagerId`. The foreign key to `Employee(EmployeeId)` and the index on the column stay.\n2. Add `IsActive` to `Employee`: INTEGER, not null, default 1, only 0 or 1 allowed.",
               "Everyone is active except these employees, who have left: {left}. Set `IsActive` to 0 for them."),
        "zh": ("重命名 ReportsTo，并标记已离职员工",
               "新的人事系统把汇报关系叫作“上级”（manager），而且离职员工的档案要保留，不能删除。",
               "1. 把 `Employee.ReportsTo` 重命名为 `ManagerId`。指向 `Employee(EmployeeId)` 的外键和该列上的索引都要保留。\n2. 给 `Employee` 增加 `IsActive`：INTEGER，非空，默认 1，只允许 0 或 1。",
               "除以下已离职员工外，其余人员都在职：{left}。把他们的 `IsActive` 设为 0。"),
        "fr": ("Renommer ReportsTo et signaler les salariés partis",
               "Le nouveau logiciel RH parle de « manager » pour la ligne hiérarchique, et nous devons garder la trace des anciens salariés sans les supprimer.",
               "1. Renommer `Employee.ReportsTo` en `ManagerId`. La clé étrangère vers `Employee(EmployeeId)` et l'index sur la colonne sont conservés.\n2. Ajouter `IsActive` à `Employee` : INTEGER, non nul, valeur par défaut 1, seulement 0 ou 1.",
               "Tout le monde est en poste, sauf ces salariés qui sont partis : {left}. Mettre leur `IsActive` à 0."),
        "ru": ("Переименовать ReportsTo и отметить уволившихся сотрудников",
               "В новой кадровой системе линия подчинения называется «руководитель» (manager), а бывших сотрудников нужно хранить, не удаляя.",
               "1. Переименовать `Employee.ReportsTo` в `ManagerId`. Внешний ключ на `Employee(EmployeeId)` и индекс по колонке сохраняются.\n2. Добавить в `Employee` колонку `IsActive`: INTEGER, не NULL, по умолчанию 1, допустимы только 0 и 1.",
               "Все работают, кроме этих уволившихся сотрудников: {left}. Им нужно поставить `IsActive` = 0."),
        "ar": ("إعادة تسمية ReportsTo ووسم الموظفين الذين غادروا",
               "يستخدم نظام الموارد البشرية الجديد تسمية «المدير» (manager) للإشارة إلى المسؤول المباشر، ونحتاج إلى الاحتفاظ بسجلات الموظفين السابقين دون حذفها.",
               "1. إعادة تسمية `Employee.ReportsTo` إلى `ManagerId`. يبقى المفتاح الخارجي إلى `Employee(EmployeeId)` والفهرس على العمود.\n2. إضافة `IsActive` إلى `Employee`: من النوع INTEGER، لا يقبل NULL، قيمته الافتراضية 1، ولا يقبل إلا 0 أو 1.",
               "الجميع على رأس العمل ما عدا هؤلاء الموظفين الذين غادروا: {left}. اضبط قيمة الحقل `IsActive` لهؤلاء الموظفين على 0."),
        "ja": ("ReportsTo の名前変更と退職者のフラグ付け",
               "新しい人事システムでは上長を「manager」と呼びます。また、退職者のデータは削除せずに残す必要があります。",
               "1. `Employee.ReportsTo` を `ManagerId` に名前変更する。`Employee(EmployeeId)` への外部キーとこのカラムのインデックスは残す。\n2. `Employee` に `IsActive` を追加する：INTEGER、NOT NULL、デフォルト 1、値は 0 か 1 のみ。",
               "次の退職者を除き、全員在籍中です：{left}。この人たちの `IsActive` を 0 にしてください。"),
        "ko": ("ReportsTo 이름 변경과 퇴사자 표시",
               "새 인사 시스템에서는 보고 라인을 'manager'라고 부르고, 퇴사자 기록은 지우지 않고 남겨야 합니다.",
               "1. `Employee.ReportsTo`의 이름을 `ManagerId`로 바꿉니다. `Employee(EmployeeId)`를 가리키는 외래 키와 이 컬럼의 인덱스는 유지합니다.\n2. `Employee`에 `IsActive`를 추가합니다. INTEGER, NOT NULL, 기본값 1, 0 또는 1만 허용.",
               "다음 퇴사자를 빼고는 모두 재직 중입니다: {left}. 이들의 `IsActive`를 0으로 설정하세요."),
    },
    "refund": {
        "team": "finance",
        "en": ("Invoice status and refunds",
               "Refunds are tracked in a spreadsheet today. Finance wants them in the database.",
               "1. Add `Status` to `Invoice`: TEXT, not null, default `paid`, one of `paid`, `refunded`, `void`.\n2. Create the table `Refund`: `RefundId` INTEGER PRIMARY KEY; `InvoiceId` INTEGER, not null, unique, references `Invoice(InvoiceId)`; `RefundedOn` TEXT, not null, a date written YYYY-MM-DD; `Reason` TEXT, not null.",
               "Bring over the refunds from the spreadsheet below. Number them `RefundId` 1, 2, … in the order listed, copy the reasons exactly, and set the `Status` of those invoices to `refunded`."),
        "zh": ("发票状态与退款",
               "退款目前记在一张电子表格里，财务部希望把它们放进数据库。",
               "1. 给 `Invoice` 增加 `Status`：TEXT，非空，默认 `paid`，取值为 `paid`、`refunded`、`void` 之一。\n2. 新建表 `Refund`：`RefundId` INTEGER PRIMARY KEY；`InvoiceId` INTEGER，非空，唯一，引用 `Invoice(InvoiceId)`；`RefundedOn` TEXT，非空，日期格式为 YYYY-MM-DD；`Reason` TEXT，非空。",
               "把下面表格里的退款迁移过来：按列出的顺序编号 `RefundId` 为 1、2……，原因一字不差地照抄，并把这些发票的 `Status` 设为 `refunded`。"),
        "fr": ("Statut des factures et remboursements",
               "Les remboursements sont suivis aujourd'hui dans un tableur. La comptabilité veut les avoir dans la base.",
               "1. Ajouter `Status` à `Invoice` : TEXT, non nul, valeur par défaut `paid`, parmi `paid`, `refunded`, `void`.\n2. Créer la table `Refund` : `RefundId` INTEGER PRIMARY KEY ; `InvoiceId` INTEGER, non nul, unique, référence `Invoice(InvoiceId)` ; `RefundedOn` TEXT, non nul, date au format YYYY-MM-DD ; `Reason` TEXT, non nul.",
               "Reprendre les remboursements du tableur ci-dessous : les numéroter `RefundId` 1, 2… dans l'ordre de la liste, recopier les motifs à l'identique et passer le `Status` de ces factures à `refunded`."),
        "ru": ("Статус счёта и возвраты",
               "Сейчас возвраты ведутся в таблице Excel. Бухгалтерия хочет видеть их в базе.",
               "1. Добавить в `Invoice` колонку `Status`: TEXT, не NULL, по умолчанию `paid`, одно из значений `paid`, `refunded`, `void`.\n2. Создать таблицу `Refund`: `RefundId` INTEGER PRIMARY KEY; `InvoiceId` INTEGER, не NULL, уникальный, ссылается на `Invoice(InvoiceId)`; `RefundedOn` TEXT, не NULL, дата в формате YYYY-MM-DD; `Reason` TEXT, не NULL.",
               "Перенести возвраты из таблицы ниже: пронумеровать `RefundId` 1, 2, … в порядке списка, причины скопировать дословно, а `Status` этих счетов поставить `refunded`."),
        "ar": ("حالة الفاتورة والمبالغ المستردة",
               "تُتابَع المبالغ المستردة اليوم في جدول بيانات، ويريدها فريق المالية في قاعدة البيانات.",
               "1. إضافة `Status` إلى `Invoice`: من النوع TEXT، غير فارغ، قيمته الافتراضية `paid`، وهو واحد من `paid` و`refunded` و`void`.\n2. إنشاء الجدول `Refund`: `RefundId` من النوع INTEGER PRIMARY KEY؛ `InvoiceId` من النوع INTEGER، غير فارغ، فريد، يشير إلى `Invoice(InvoiceId)`؛ `RefundedOn` من النوع TEXT، غير فارغ، تاريخ بصيغة YYYY-MM-DD؛ `Reason` من النوع TEXT، غير فارغ.",
               "انقل المبالغ المستردة من الجدول أدناه: رقّمها `RefundId` 1، 2… بترتيب القائمة، وانسخ الأسباب حرفيًا، واجعل `Status` لهذه الفواتير `refunded`."),
        "ja": ("請求書のステータスと返金",
               "返金は現在スプレッドシートで管理しています。経理部はこれをデータベースで管理したいと考えています。",
               "1. `Invoice` に `Status` を追加する：TEXT、NOT NULL、デフォルト `paid`、`paid`・`refunded`・`void` のいずれか。\n2. テーブル `Refund` を作成する：`RefundId` INTEGER PRIMARY KEY、`InvoiceId` INTEGER（NOT NULL、一意、`Invoice(InvoiceId)` を参照）、`RefundedOn` TEXT（NOT NULL、日付は YYYY-MM-DD）、`Reason` TEXT（NOT NULL）。",
               "下のスプレッドシートの返金を移してください。`RefundId` は記載順に 1, 2, … と振り、理由は一字一句そのまま写し、これらの請求書の `Status` を `refunded` にします。"),
        "ko": ("인보이스 상태와 환불",
               "환불은 지금 스프레드시트로 관리하고 있습니다. 재무팀은 이를 데이터베이스에서 관리하고 싶어 합니다.",
               "1. `Invoice`에 `Status`를 추가합니다. TEXT, NOT NULL, 기본값 `paid`, `paid`·`refunded`·`void` 중 하나.\n2. `Refund` 테이블을 만듭니다. `RefundId` INTEGER PRIMARY KEY, `InvoiceId` INTEGER(NOT NULL, 고유, `Invoice(InvoiceId)` 참조), `RefundedOn` TEXT(NOT NULL, YYYY-MM-DD 형식의 날짜), `Reason` TEXT(NOT NULL).",
               "아래 스프레드시트의 환불 내역을 옮깁니다. `RefundId`는 나열된 순서대로 1, 2, …로 매기고, 사유는 한 글자도 바꾸지 말고 옮기며, 해당 인보이스의 `Status`는 `refunded`로 설정합니다."),
    },
}

# ---------------------------------------------------------------- 报表口径（查询修错家族）

SPEC_INTRO = {
    "en": "# Finance report specifications\n\nEach report is a single SELECT in `reports/<name>.sql`; `scripts/report.py` writes its result to `out/<name>.csv`. An invoice belongs to the day, month, quarter and year of its `InvoiceDate`. Amounts are rounded to 2 decimals.\n",
    "zh": "# 财务报表口径\n\n每张报表是 `reports/<name>.sql` 中的一条 SELECT 语句；`scripts/report.py` 把结果写到 `out/<name>.csv`。发票按其 `InvoiceDate` 归属到对应的日、月、季度和年份。金额保留两位小数。\n",
    "fr": "# Spécifications des rapports financiers\n\nChaque rapport est un unique SELECT dans `reports/<name>.sql` ; `scripts/report.py` écrit son résultat dans `out/<name>.csv`. Une facture appartient au jour, au mois, au trimestre et à l'année de sa `InvoiceDate`. Les montants sont arrondis à 2 décimales.\n",
    "ru": "# Описание финансовых отчётов\n\nКаждый отчёт — один SELECT в `reports/<name>.sql`; `scripts/report.py` записывает результат в `out/<name>.csv`. Счёт относится к дню, месяцу, кварталу и году своей `InvoiceDate`. Суммы округляются до 2 знаков после запятой.\n",
    "ar": "# مواصفات التقارير المالية\n\nكل تقرير استعلام SELECT واحد في `reports/<name>.sql`، ويكتب `scripts/report.py` نتيجته في `out/<name>.csv`. تنتمي الفاتورة إلى يوم `InvoiceDate` وشهره وربعه وسنته. تُقرَّب المبالغ إلى منزلتين عشريتين.\n",
    "ja": "# 経理帳票の仕様\n\n各帳票は `reports/<name>.sql` にある 1 本の SELECT 文です。`scripts/report.py` が結果を `out/<name>.csv` に書き出します。請求書は `InvoiceDate` の日・月・四半期・年に属します。金額は小数第 2 位に丸めます。\n",
    "ko": "# 재무 리포트 명세\n\n리포트마다 `reports/<name>.sql`에 SELECT 문 하나가 있고, `scripts/report.py`가 결과를 `out/<name>.csv`에 씁니다. 인보이스는 `InvoiceDate`의 일·월·분기·연도에 속합니다. 금액은 소수점 둘째 자리까지 반올림합니다.\n",
}

SPEC = {
    "genre_revenue": {
        "en": "## `genre_revenue`: revenue by genre, {year}\n\nColumns: `genre` (genre name), `revenue`. Revenue is the sum of `UnitPrice × Quantity` over the lines of invoices dated in {year}. Genres with no sales in {year} are left out. Order: revenue, highest first; ties by genre name.\n",
        "zh": "## `genre_revenue`：{year} 年各流派收入\n\n列：`genre`（流派名称）、`revenue`。收入为 {year} 年开具的发票中各明细行 `UnitPrice × Quantity` 之和。{year} 年没有销售的流派不列出。排序：收入从高到低，收入相同时按流派名称。\n",
        "fr": "## `genre_revenue` : chiffre d'affaires par genre, {year}\n\nColonnes : `genre` (nom du genre), `revenue`. Le chiffre d'affaires est la somme de `UnitPrice × Quantity` sur les lignes des factures datées de {year}. Les genres sans vente en {year} n'apparaissent pas. Tri : chiffre d'affaires décroissant, puis nom du genre en cas d'égalité.\n",
        "ru": "## `genre_revenue`: выручка по жанрам за {year} год\n\nКолонки: `genre` (название жанра), `revenue`. Выручка — сумма `UnitPrice × Quantity` по строкам счетов, датированных {year} годом. Жанры без продаж в {year} году не выводятся. Сортировка: по выручке по убыванию, при равенстве — по названию жанра.\n",
        "ar": "## `genre_revenue`: الإيرادات حسب النوع الموسيقي، {year}\n\nالأعمدة: `genre` (اسم النوع)، `revenue`. الإيراد هو مجموع `UnitPrice × Quantity` على بنود الفواتير المؤرخة في {year}. لا تظهر الأنواع التي لم تُبع في {year}. الترتيب: حسب الإيراد تنازليًا، وعند التساوي حسب اسم النوع.\n",
        "ja": "## `genre_revenue`：ジャンル別売上（{year} 年）\n\n列：`genre`（ジャンル名）、`revenue`。売上は {year} 年付の請求書の明細行における `UnitPrice × Quantity` の合計です。{year} 年に売上のないジャンルは出しません。並び順：売上の多い順、同額ならジャンル名順。\n",
        "ko": "## `genre_revenue`: 장르별 매출({year}년)\n\n열: `genre`(장르명), `revenue`. 매출은 {year}년 날짜의 인보이스 라인에서 `UnitPrice × Quantity`를 합한 값입니다. {year}년에 판매가 없는 장르는 넣지 않습니다. 정렬: 매출 내림차순, 같으면 장르명 순.\n",
    },
    "genre_units": {
        "en": "## `genre_units`: units sold per genre, {year}\n\nColumns: `genre_id`, `genre`, `units`. Units is the sum of `Quantity` over the lines of invoices dated in {year}. Every genre appears, with 0 when nothing was sold. Order: `genre_id`.\n",
        "zh": "## `genre_units`：{year} 年各流派销量\n\n列：`genre_id`、`genre`、`units`。销量为 {year} 年开具的发票中各明细行 `Quantity` 之和。每个流派都要列出，没有销售的填 0。排序：`genre_id`。\n",
        "fr": "## `genre_units` : unités vendues par genre, {year}\n\nColonnes : `genre_id`, `genre`, `units`. Les unités sont la somme de `Quantity` sur les lignes des factures datées de {year}. Tous les genres apparaissent, avec 0 s'il n'y a eu aucune vente. Tri : `genre_id`.\n",
        "ru": "## `genre_units`: продано единиц по жанрам за {year} год\n\nКолонки: `genre_id`, `genre`, `units`. Единицы — сумма `Quantity` по строкам счетов, датированных {year} годом. Выводятся все жанры; если продаж не было — 0. Сортировка: `genre_id`.\n",
        "ar": "## `genre_units`: الوحدات المبيعة لكل نوع موسيقي، {year}\n\nالأعمدة: `genre_id`، `genre`، `units`. الوحدات هي مجموع `Quantity` على بنود الفواتير المؤرخة في {year}. تظهر كل الأنواع، وتكون القيمة 0 إذا لم يُبع شيء. الترتيب: `genre_id`.\n",
        "ja": "## `genre_units`：ジャンル別販売数（{year} 年）\n\n列：`genre_id`、`genre`、`units`。販売数は {year} 年付の請求書の明細行における `Quantity` の合計です。すべてのジャンルを出し、売れていなければ 0 とします。並び順：`genre_id`。\n",
        "ko": "## `genre_units`: 장르별 판매 수량({year}년)\n\n열: `genre_id`, `genre`, `units`. 수량은 {year}년 날짜의 인보이스 라인에서 `Quantity`를 합한 값입니다. 모든 장르가 나와야 하며, 판매가 없으면 0입니다. 정렬: `genre_id`.\n",
    },
    "quarter_revenue": {
        "en": "## `quarter_revenue`: monthly revenue, Q{q} {year}\n\nColumns: `month` (YYYY-MM), `invoices` (number of invoices), `revenue` (sum of `Total`). One row for each month of the quarter that has invoices; every invoice dated in that month counts. Order: `month`.\n",
        "zh": "## `quarter_revenue`：{year} 年第 {q} 季度月度收入\n\n列：`month`（YYYY-MM）、`invoices`（发票张数）、`revenue`（`Total` 之和）。该季度中有发票的每个月一行；当月开具的每一张发票都计入。排序：`month`。\n",
        "fr": "## `quarter_revenue` : chiffre d'affaires mensuel, T{q} {year}\n\nColonnes : `month` (YYYY-MM), `invoices` (nombre de factures), `revenue` (somme de `Total`). Une ligne par mois du trimestre qui a des factures ; toute facture datée de ce mois compte. Tri : `month`.\n",
        "ru": "## `quarter_revenue`: выручка по месяцам, {q}-й квартал {year} года\n\nКолонки: `month` (YYYY-MM), `invoices` (число счетов), `revenue` (сумма `Total`). По строке на каждый месяц квартала, в котором есть счета; учитывается каждый счёт, датированный этим месяцем. Сортировка: `month`.\n",
        "ar": "## `quarter_revenue`: الإيرادات الشهرية، الربع {q} من {year}\n\nالأعمدة: `month` (YYYY-MM)، `invoices` (عدد الفواتير)، `revenue` (مجموع `Total`). صف لكل شهر في الربع فيه فواتير؛ وتُحتسب كل فاتورة مؤرخة في ذلك الشهر. الترتيب: `month`.\n",
        "ja": "## `quarter_revenue`：月別売上（{year} 年 第 {q} 四半期）\n\n列：`month`（YYYY-MM）、`invoices`（請求書の件数）、`revenue`（`Total` の合計）。四半期内で請求書のある月ごとに 1 行。その月の日付の請求書はすべて数えます。並び順：`month`。\n",
        "ko": "## `quarter_revenue`: 월별 매출({year}년 {q}분기)\n\n열: `month`(YYYY-MM), `invoices`(인보이스 수), `revenue`(`Total` 합계). 분기 중 인보이스가 있는 달마다 한 행이며, 그달 날짜의 인보이스는 모두 셉니다. 정렬: `month`.\n",
    },
    "idle_staff": {
        "en": "## `idle_staff`: employees without customers\n\nColumns: `employee_id`, `name` (first name, a space, last name). Employees who are not the support rep of any customer. Order: `employee_id`.\n",
        "zh": "## `idle_staff`：没有分管客户的员工\n\n列：`employee_id`、`name`（名、空格、姓）。不是任何客户的客服代表（support rep）的员工。排序：`employee_id`。\n",
        "fr": "## `idle_staff` : salariés sans clients\n\nColonnes : `employee_id`, `name` (prénom, une espace, nom). Les salariés qui ne sont le conseiller (support rep) d'aucun client. Tri : `employee_id`.\n",
        "ru": "## `idle_staff`: сотрудники без клиентов\n\nКолонки: `employee_id`, `name` (имя, пробел, фамилия). Сотрудники, которые не закреплены ни за одним клиентом как support rep. Сортировка: `employee_id`.\n",
        "ar": "## `idle_staff`: موظفون بلا عملاء\n\nالأعمدة: `employee_id`، `name` (الاسم الأول ثم مسافة ثم اسم العائلة). الموظفون الذين ليسوا مندوب الدعم (support rep) لأي عميل. الترتيب: `employee_id`.\n",
        "ja": "## `idle_staff`：担当顧客のいない社員\n\n列：`employee_id`、`name`（名、半角スペース、姓）。どの顧客のサポート担当（support rep）にもなっていない社員。並び順：`employee_id`。\n",
        "ko": "## `idle_staff`: 담당 고객이 없는 직원\n\n열: `employee_id`, `name`(이름, 공백, 성). 어떤 고객의 지원 담당자(support rep)도 아닌 직원. 정렬: `employee_id`.\n",
    },
    "genre_avg_length": {
        "en": "## `genre_avg_length`: average track length by genre\n\nColumns: `genre`, `avg_minutes`. The average of `Milliseconds` over the genre's tracks, in minutes, rounded to 2 decimals. Genres without tracks are left out. Order: genre name.\n",
        "zh": "## `genre_avg_length`：各流派曲目平均时长\n\n列：`genre`、`avg_minutes`。该流派所有曲目 `Milliseconds` 的平均值，换算成分钟，保留两位小数。没有曲目的流派不列出。排序：流派名称。\n",
        "fr": "## `genre_avg_length` : durée moyenne des titres par genre\n\nColonnes : `genre`, `avg_minutes`. La moyenne de `Milliseconds` sur les titres du genre, en minutes, arrondie à 2 décimales. Les genres sans titre n'apparaissent pas. Tri : nom du genre.\n",
        "ru": "## `genre_avg_length`: средняя длительность трека по жанрам\n\nКолонки: `genre`, `avg_minutes`. Среднее значение `Milliseconds` по трекам жанра в минутах, округлённое до 2 знаков после запятой. Жанры без треков не выводятся. Сортировка: по названию жанра.\n",
        "ar": "## `genre_avg_length`: متوسط طول المقطوعة حسب النوع الموسيقي\n\nالأعمدة: `genre`، `avg_minutes`. متوسط `Milliseconds` لمقطوعات النوع بالدقائق، مقرَّبًا إلى منزلتين عشريتين. لا تظهر الأنواع التي ليس لها مقطوعات. الترتيب: حسب اسم النوع.\n",
        "ja": "## `genre_avg_length`：ジャンル別の平均曲長\n\n列：`genre`、`avg_minutes`。そのジャンルの曲の `Milliseconds` の平均を分に換算し、小数第 2 位に丸めたもの。曲のないジャンルは出しません。並び順：ジャンル名。\n",
        "ko": "## `genre_avg_length`: 장르별 평균 곡 길이\n\n열: `genre`, `avg_minutes`. 해당 장르 곡들의 `Milliseconds` 평균을 분 단위로 바꿔 소수점 둘째 자리까지 반올림한 값. 곡이 없는 장르는 넣지 않습니다. 정렬: 장르명.\n",
    },
}

# ---------------------------------------------------------------- 规则（索引与约束家族）

RULES = {
    "en": """# Database rules

These rules hold in every environment. The quarterly audit checks them.

- **DB-01** Every foreign key column is the first column of an index.
- **DB-02** `Customer.Email` is unique, ignoring upper and lower case.
- **DB-03** `InvoiceLine.Quantity` is at least 1, on insert and on update.
- **DB-04** `Track.UnitPrice` is never negative, on insert and on update.
- **DB-05** Genre names are unique, and media type names are unique.
- **DB-06** `Invoice.InvoiceDate` is a valid date and time written `YYYY-MM-DD HH:MM:SS`.

## How we enforce them

- Adding a CHECK constraint in SQLite needs a table rebuild, so for rules like that we use two triggers, `BEFORE INSERT` and `BEFORE UPDATE OF <column>`, that call `RAISE(ABORT, '<rule id>')`. Migration `{example}` is an example.
- Uniqueness rules use unique indexes.
- Every fix is a migration (see the README).
""",
    "zh": """# 数据库规则

以下规则在所有环境中都必须成立，季度审计会逐条检查。

- **DB-01** 每个外键列都必须是某个索引的第一列。
- **DB-02** `Customer.Email` 唯一，不区分大小写。
- **DB-03** `InvoiceLine.Quantity` 至少为 1，插入和更新时都要满足。
- **DB-04** `Track.UnitPrice` 不得为负，插入和更新时都要满足。
- **DB-05** 流派名称唯一，媒体类型名称也唯一。
- **DB-06** `Invoice.InvoiceDate` 是有效的日期时间，格式为 `YYYY-MM-DD HH:MM:SS`。

## 落实方式

- 在 SQLite 里加 CHECK 约束需要重建表，所以这类规则我们用两个触发器实现：`BEFORE INSERT` 和 `BEFORE UPDATE OF <列>`，触发时调用 `RAISE(ABORT, '<规则编号>')`。示例见迁移 `{example}`。
- 唯一性规则用唯一索引实现。
- 所有修复都以迁移的形式进行（见 README）。
""",
    "fr": """# Règles de la base de données

Ces règles valent dans tous les environnements. L'audit trimestriel les vérifie.

- **DB-01** Toute colonne de clé étrangère est la première colonne d'un index.
- **DB-02** `Customer.Email` est unique, sans tenir compte des majuscules et minuscules.
- **DB-03** `InvoiceLine.Quantity` vaut au moins 1, à l'insertion comme à la mise à jour.
- **DB-04** `Track.UnitPrice` n'est jamais négatif, à l'insertion comme à la mise à jour.
- **DB-05** Les noms de genre sont uniques, et les noms de type de média aussi.
- **DB-06** `Invoice.InvoiceDate` est une date et une heure valides, écrites `YYYY-MM-DD HH:MM:SS`.

## Comment nous les appliquons

- Ajouter une contrainte CHECK dans SQLite oblige à reconstruire la table ; pour ce genre de règle, nous utilisons donc deux déclencheurs, `BEFORE INSERT` et `BEFORE UPDATE OF <colonne>`, qui appellent `RAISE(ABORT, '<numéro de règle>')`. La migration `{example}` en est un exemple.
- Les règles d'unicité passent par des index uniques.
- Toute correction passe par une migration (voir le README).
""",
    "ru": """# Правила базы данных

Эти правила действуют во всех окружениях. Ежеквартальный аудит их проверяет.

- **DB-01** Каждая колонка внешнего ключа — первая колонка какого-либо индекса.
- **DB-02** `Customer.Email` уникален без учёта регистра.
- **DB-03** `InvoiceLine.Quantity` не меньше 1 — и при вставке, и при обновлении.
- **DB-04** `Track.UnitPrice` не бывает отрицательным — и при вставке, и при обновлении.
- **DB-05** Названия жанров уникальны, названия типов носителей — тоже.
- **DB-06** `Invoice.InvoiceDate` — корректные дата и время в формате `YYYY-MM-DD HH:MM:SS`.

## Как мы их обеспечиваем

- Чтобы добавить ограничение CHECK в SQLite, таблицу нужно пересоздать, поэтому для таких правил мы используем пару триггеров `BEFORE INSERT` и `BEFORE UPDATE OF <колонка>`, которые вызывают `RAISE(ABORT, '<номер правила>')`. Пример — миграция `{example}`.
- Правила уникальности — через уникальные индексы.
- Любое исправление оформляется миграцией (см. README).
""",
    "ar": """# قواعد قاعدة البيانات

تسري هذه القواعد في كل البيئات، ويتحقق منها التدقيق الربع سنوي.

- **DB-01** كل عمود مفتاح خارجي هو العمود الأول في فهرس ما.
- **DB-02** `Customer.Email` فريد بغضّ النظر عن حالة الأحرف.
- **DB-03** `InvoiceLine.Quantity` لا يقل عن 1، عند الإدراج وعند التحديث.
- **DB-04** `Track.UnitPrice` لا يكون سالبًا أبدًا، عند الإدراج وعند التحديث.
- **DB-05** أسماء الأنواع الموسيقية فريدة، وأسماء أنواع الوسائط فريدة كذلك.
- **DB-06** `Invoice.InvoiceDate` تاريخ ووقت صالحان بالصيغة `YYYY-MM-DD HH:MM:SS`.

## كيف نطبّقها

- إضافة قيد CHECK في SQLite تتطلب إعادة بناء الجدول، لذلك نستخدم لمثل هذه القواعد مشغّلَين، `BEFORE INSERT` و`BEFORE UPDATE OF <العمود>`، يستدعيان `RAISE(ABORT, '<رقم القاعدة>')`. الترحيل `{example}` مثال على ذلك.
- قواعد التفرّد تُطبَّق بفهارس فريدة.
- كل إصلاح يكون ترحيلًا (انظر README).
""",
    "ja": """# データベースのルール

以下のルールはすべての環境で守られている必要があります。四半期ごとの監査で確認します。

- **DB-01** 外部キーのカラムは、いずれかのインデックスの先頭カラムであること。
- **DB-02** `Customer.Email` は大文字・小文字を区別せずに一意であること。
- **DB-03** `InvoiceLine.Quantity` は挿入時・更新時とも 1 以上であること。
- **DB-04** `Track.UnitPrice` は挿入時・更新時とも負にならないこと。
- **DB-05** ジャンル名は一意であること。メディアタイプ名も一意であること。
- **DB-06** `Invoice.InvoiceDate` は `YYYY-MM-DD HH:MM:SS` 形式の正しい日時であること。

## 担保の方法

- SQLite で CHECK 制約を追加するにはテーブルの作り直しが必要なので、この種のルールは `BEFORE INSERT` と `BEFORE UPDATE OF <カラム>` の 2 つのトリガーで `RAISE(ABORT, '<ルール番号>')` を呼んで担保します。例はマイグレーション `{example}` です。
- 一意性のルールはユニークインデックスで担保します。
- 修正はすべてマイグレーションで行います（README 参照）。
""",
    "ko": """# 데이터베이스 규칙

아래 규칙은 모든 환경에서 지켜져야 합니다. 분기별 감사에서 확인합니다.

- **DB-01** 모든 외래 키 컬럼은 어떤 인덱스의 첫 번째 컬럼이어야 합니다.
- **DB-02** `Customer.Email`은 대소문자를 구분하지 않고 고유해야 합니다.
- **DB-03** `InvoiceLine.Quantity`는 삽입할 때와 수정할 때 모두 1 이상이어야 합니다.
- **DB-04** `Track.UnitPrice`는 삽입할 때와 수정할 때 모두 음수가 될 수 없습니다.
- **DB-05** 장르 이름은 고유해야 하고, 미디어 유형 이름도 고유해야 합니다.
- **DB-06** `Invoice.InvoiceDate`는 `YYYY-MM-DD HH:MM:SS` 형식의 올바른 날짜와 시간이어야 합니다.

## 보장 방법

- SQLite에서 CHECK 제약 조건을 추가하려면 테이블을 다시 만들어야 하므로, 이런 규칙은 `BEFORE INSERT`와 `BEFORE UPDATE OF <컬럼>` 트리거 두 개가 `RAISE(ABORT, '<규칙 번호>')`를 호출하는 방식으로 보장합니다. 예시는 마이그레이션 `{example}`입니다.
- 고유성 규칙은 유니크 인덱스로 보장합니다.
- 모든 수정은 마이그레이션으로 합니다(README 참고).
""",
}

# ---------------------------------------------------------------- 回填说明（回填家族）

BACKFILL = {
    "region": {
        "en": "# Backfill: `Customer.Region`\n\nThe regional sales dashboard groups customers by `Customer.Region` and shows the value as it is stored. Fill it from the customer's `Country`:\n\n| Region | Countries |\n| --- | --- |\n{rows}\n\nA customer whose country is not in the table, or who has no country, gets `{other}`. Write each region exactly as in the first column.\n",
        "zh": "# 回填：`Customer.Region`\n\n区域销售看板按 `Customer.Region` 给客户分组，并原样显示该值。请根据客户的 `Country` 填写：\n\n| 区域 | 国家 |\n| --- | --- |\n{rows}\n\n国家不在表中、或没有国家的客户，填 `{other}`。区域名称必须与第一列完全一致。\n",
        "fr": "# Rattrapage : `Customer.Region`\n\nLe tableau de bord des ventes régionales regroupe les clients par `Customer.Region` et affiche la valeur telle qu'elle est stockée. La remplir à partir du `Country` du client :\n\n| Région | Pays |\n| --- | --- |\n{rows}\n\nUn client dont le pays ne figure pas dans le tableau, ou qui n'a pas de pays, reçoit `{other}`. Écrire chaque région exactement comme dans la première colonne.\n",
        "ru": "# Бэкфилл: `Customer.Region`\n\nДашборд региональных продаж группирует клиентов по `Customer.Region` и показывает значение как есть. Заполните его по `Country` клиента:\n\n| Регион | Страны |\n| --- | --- |\n{rows}\n\nКлиенту, чьей страны нет в таблице или у которого страна не указана, ставится `{other}`. Регион пишется точно так же, как в первой колонке.\n",
        "ar": "# تعبئة لاحقة: `Customer.Region`\n\nتجمع لوحة مبيعات المناطق العملاءَ حسب `Customer.Region` وتعرض القيمة كما هي مخزَّنة. املأها من `Country` الخاص بالعميل:\n\n| المنطقة | الدول |\n| --- | --- |\n{rows}\n\nالعميل الذي لا تظهر دولته في الجدول، أو ليست له دولة، يأخذ `{other}`. اكتب كل منطقة كما في العمود الأول تمامًا.\n",
        "ja": "# バックフィル：`Customer.Region`\n\n地域別売上ダッシュボードは `Customer.Region` で顧客をまとめ、値をそのまま表示します。顧客の `Country` から次のとおり埋めてください。\n\n| 地域 | 国 |\n| --- | --- |\n{rows}\n\n国が表にない顧客、または国が入っていない顧客は `{other}` とします。地域名は 1 列目の表記どおりに書いてください。\n",
        "ko": "# 백필: `Customer.Region`\n\n지역별 매출 대시보드는 `Customer.Region`으로 고객을 묶고 그 값을 그대로 보여 줍니다. 고객의 `Country`를 보고 다음과 같이 채우세요.\n\n| 지역 | 국가 |\n| --- | --- |\n{rows}\n\n표에 없는 국가의 고객이나 국가가 없는 고객은 `{other}`로 둡니다. 지역명은 첫 번째 열과 똑같이 씁니다.\n",
    },
    "length": {
        "en": "# Backfill: `Track.LengthClass`\n\nThe playlist builder sorts tracks into three length classes by `Milliseconds`:\n\n- `short`: shorter than {t1};\n- `standard`: from {t1} up to and including {t2};\n- `long`: longer than {t2}.\n\nTimes are minutes:seconds; {t1} is {t1ms} ms and {t2} is {t2ms} ms.\n",
        "zh": "# 回填：`Track.LengthClass`\n\n歌单生成器按 `Milliseconds` 把曲目分为三档：\n\n- `short`：短于 {t1}；\n- `standard`：从 {t1} 到 {t2}（含 {t2}）；\n- `long`：长于 {t2}。\n\n时间格式为“分:秒”；{t1} 即 {t1ms} 毫秒，{t2} 即 {t2ms} 毫秒。\n",
        "fr": "# Rattrapage : `Track.LengthClass`\n\nLe générateur de playlists classe les titres en trois catégories de durée selon `Milliseconds` :\n\n- `short` : moins de {t1} ;\n- `standard` : de {t1} à {t2} inclus ;\n- `long` : plus de {t2}.\n\nLes durées sont en minutes:secondes ; {t1} correspond à {t1ms} ms et {t2} à {t2ms} ms.\n",
        "ru": "# Бэкфилл: `Track.LengthClass`\n\nГенератор плейлистов делит треки на три класса по `Milliseconds`:\n\n- `short` — короче {t1};\n- `standard` — от {t1} до {t2} включительно;\n- `long` — длиннее {t2}.\n\nВремя указано в формате минуты:секунды; {t1} — это {t1ms} мс, {t2} — {t2ms} мс.\n",
        "ar": "# تعبئة لاحقة: `Track.LengthClass`\n\nيصنّف مولّد قوائم التشغيل المقطوعات في ثلاث فئات طول حسب `Milliseconds`:\n\n- `short`: أقصر من {t1}؛\n- `standard`: من {t1} حتى {t2} شاملًا؛\n- `long`: أطول من {t2}.\n\nالأوقات بصيغة دقائق:ثوانٍ؛ {t1} تساوي {t1ms} ملّي ثانية، و{t2} تساوي {t2ms} ملّي ثانية.\n",
        "ja": "# バックフィル：`Track.LengthClass`\n\nプレイリスト生成機能は、`Milliseconds` で曲を 3 つの長さ区分に分けます。\n\n- `short`：{t1} 未満\n- `standard`：{t1} 以上 {t2} 以下\n- `long`：{t2} 超\n\n時間は「分:秒」です。{t1} は {t1ms} ミリ秒、{t2} は {t2ms} ミリ秒です。\n",
        "ko": "# 백필: `Track.LengthClass`\n\n플레이리스트 생성기는 `Milliseconds`를 기준으로 곡을 세 가지 길이 등급으로 나눕니다.\n\n- `short`: {t1} 미만\n- `standard`: {t1} 이상 {t2} 이하\n- `long`: {t2} 초과\n\n시간은 '분:초' 형식입니다({t1} = {t1ms} ms, {t2} = {t2ms} ms).\n",
    },
    "lifetime": {
        "en": "# Backfill: `Customer.LifetimeValue` and `Customer.LastPurchaseOn`\n\n- `LifetimeValue`: the sum of `Total` over all of the customer's invoices, rounded to 2 decimals; 0 for a customer without invoices.\n- `LastPurchaseOn`: the date (YYYY-MM-DD) of the customer's latest invoice; NULL for a customer without invoices.\n",
        "zh": "# 回填：`Customer.LifetimeValue` 和 `Customer.LastPurchaseOn`\n\n- `LifetimeValue`：该客户全部发票 `Total` 之和，保留两位小数；没有发票的客户填 0。\n- `LastPurchaseOn`：该客户最近一张发票的日期（YYYY-MM-DD）；没有发票的客户填 NULL。\n",
        "fr": "# Rattrapage : `Customer.LifetimeValue` et `Customer.LastPurchaseOn`\n\n- `LifetimeValue` : la somme de `Total` sur toutes les factures du client, arrondie à 2 décimales ; 0 pour un client sans facture.\n- `LastPurchaseOn` : la date (YYYY-MM-DD) de la facture la plus récente du client ; NULL pour un client sans facture.\n",
        "ru": "# Бэкфилл: `Customer.LifetimeValue` и `Customer.LastPurchaseOn`\n\n- `LifetimeValue` — сумма `Total` по всем счетам клиента, округлённая до 2 знаков; для клиента без счетов — 0.\n- `LastPurchaseOn` — дата (YYYY-MM-DD) самого позднего счёта клиента; для клиента без счетов — NULL.\n",
        "ar": "# تعبئة لاحقة: `Customer.LifetimeValue` و`Customer.LastPurchaseOn`\n\n- `LifetimeValue`: مجموع `Total` على كل فواتير العميل، مقرَّبًا إلى منزلتين عشريتين؛ و0 للعميل الذي لا فواتير له.\n- `LastPurchaseOn`: تاريخ (YYYY-MM-DD) أحدث فاتورة للعميل؛ وNULL للعميل الذي لا فواتير له.\n",
        "ja": "# バックフィル：`Customer.LifetimeValue` と `Customer.LastPurchaseOn`\n\n- `LifetimeValue`：その顧客の全請求書の `Total` の合計を小数第 2 位に丸めたもの。請求書のない顧客は 0。\n- `LastPurchaseOn`：その顧客の最新の請求書の日付（YYYY-MM-DD）。請求書のない顧客は NULL。\n",
        "ko": "# 백필: `Customer.LifetimeValue`와 `Customer.LastPurchaseOn`\n\n- `LifetimeValue`: 고객의 모든 인보이스 `Total` 합계를 소수점 둘째 자리까지 반올림한 값. 인보이스가 없는 고객은 0.\n- `LastPurchaseOn`: 고객의 가장 최근 인보이스 날짜(YYYY-MM-DD). 인보이스가 없는 고객은 NULL.\n",
    },
    "fiscal": {
        "en": "# Backfill: `Invoice.FiscalPeriod`\n\nOur fiscal year starts on {first} and is named after the calendar year in which it ends: FY{fy} runs from {start} to {end}. Write each invoice's period as `FY<year>-Q<n>`, where Q1 is the first three months of the fiscal year.\n",
        "zh": "# 回填：`Invoice.FiscalPeriod`\n\n本公司财年从{first}开始，以财年结束时所在的日历年命名：FY{fy} 指 {start}至{end}。每张发票的期间写成 `FY<年份>-Q<n>`，其中 Q1 为财年的前三个月。\n",
        "fr": "# Rattrapage : `Invoice.FiscalPeriod`\n\nNotre exercice commence le {first} et porte le nom de l'année civile où il se termine : l'exercice FY{fy} va du {start} au {end}. Écrire la période de chaque facture sous la forme `FY<année>-Q<n>`, où Q1 correspond aux trois premiers mois de l'exercice.\n",
        "ru": "# Бэкфилл: `Invoice.FiscalPeriod`\n\nНаш финансовый год начинается {first} и называется по календарному году, в котором заканчивается: FY{fy} длится с {start} по {end}. Период каждого счёта записывается как `FY<год>-Q<n>`, где Q1 — первые три месяца финансового года.\n",
        "ar": "# تعبئة لاحقة: `Invoice.FiscalPeriod`\n\nتبدأ سنتنا المالية في {first}، وتُسمّى باسم السنة الميلادية التي تنتهي فيها: السنة المالية FY{fy} تمتد من {start} إلى {end}. اكتب فترة كل فاتورة بالصيغة `FY<السنة>-Q<n>`، حيث Q1 هو الأشهر الثلاثة الأولى من السنة المالية.\n",
        "ja": "# バックフィル：`Invoice.FiscalPeriod`\n\n当社の会計年度は{first}に始まり、終わる年の暦年で呼びます。たとえば FY{fy} は {start}から{end}までです。各請求書の期間を `FY<年>-Q<n>` の形で書いてください。Q1 は会計年度の最初の 3 か月です。\n",
        "ko": "# 백필: `Invoice.FiscalPeriod`\n\n우리 회사의 회계연도는 {first}에 시작하며, 끝나는 해의 연도로 부릅니다. 예를 들어 FY{fy}는 {start}부터 {end}까지입니다. 인보이스마다 기간을 `FY<연도>-Q<n>` 형식으로 쓰고, Q1은 회계연도의 처음 3개월입니다.\n",
    },
    "display": {
        "en": "# Backfill: `Genre.DisplayName`\n\nThe storefront shows genres under these names:\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\nA genre that is not in the table shows its `Name` unchanged.\n",
        "zh": "# 回填：`Genre.DisplayName`\n\n商城前台按以下名称显示流派：\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\n不在表中的流派，显示名与 `Name` 相同。\n",
        "fr": "# Rattrapage : `Genre.DisplayName`\n\nLa boutique affiche les genres sous ces noms :\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\nUn genre absent du tableau s'affiche avec son `Name` inchangé.\n",
        "ru": "# Бэкфилл: `Genre.DisplayName`\n\nНа витрине жанры показываются под такими названиями:\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\nЖанр, которого нет в таблице, показывается с неизменённым `Name`.\n",
        "ar": "# تعبئة لاحقة: `Genre.DisplayName`\n\nتعرض واجهة المتجر الأنواع الموسيقية بهذه الأسماء:\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\nالنوع غير الموجود في الجدول يُعرض باسمه `Name` دون تغيير.\n",
        "ja": "# バックフィル：`Genre.DisplayName`\n\nストアではジャンルを次の名前で表示します。\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\n表にないジャンルは `Name` をそのまま表示します。\n",
        "ko": "# 백필: `Genre.DisplayName`\n\n스토어에서는 장르를 다음 이름으로 보여 줍니다.\n\n| Name | DisplayName |\n| --- | --- |\n{rows}\n\n표에 없는 장르는 `Name`을 그대로 보여 줍니다.\n",
    },
}

# ---------------------------------------------------------------- 用户的话

REQUEST = {
    "migration": {
        "en": "Can you write the migration for {chg} (docs/changes/{chg}.md) and apply it to my local database? The existing data has to survive.",
        "zh": "能帮我写一下 {chg} 的迁移（docs/changes/{chg}.md），并在我本地的数据库上执行吗？现有数据不能丢。",
        "fr": "Tu peux écrire la migration pour {chg} (docs/changes/{chg}.md) et l'appliquer sur ma base locale ? Les données existantes doivent être conservées.",
        "ru": "Можешь написать миграцию для {chg} (docs/changes/{chg}.md) и применить её к моей локальной базе? Существующие данные должны сохраниться.",
        "ar": "هل يمكنك كتابة الترحيل الخاص بـ {chg} (docs/changes/{chg}.md) وتطبيقه على قاعدة بياناتي المحلية؟ يجب أن تبقى البيانات الموجودة كما هي.",
        "ja": "{chg}（docs/changes/{chg}.md）のマイグレーションを書いて、手元のデータベースに適用してもらえますか？既存のデータは消さないでください。",
        "ko": "{chg}(docs/changes/{chg}.md) 마이그레이션을 작성해서 제 로컬 데이터베이스에 적용해 주실 수 있나요? 기존 데이터는 그대로 남아 있어야 합니다.",
    },
    "rules": {
        "en": "Our quarterly database audit says the local database doesn't meet all the rules in docs/db-rules.md. Could you fix whatever is missing with a migration and apply it? Don't change any data.",
        "zh": "季度数据库审计说我们本地的库没有完全满足 docs/db-rules.md 里的规则。能用一个迁移把缺的补上并执行吗？数据一条都别动。",
        "fr": "L'audit trimestriel de la base dit que notre base locale ne respecte pas toutes les règles de docs/db-rules.md. Tu peux corriger ce qui manque avec une migration et l'appliquer ? Ne touche à aucune donnée.",
        "ru": "Ежеквартальный аудит показал, что наша локальная база соответствует не всем правилам из docs/db-rules.md. Можешь исправить недостающее миграцией и применить её? Данные не трогай.",
        "ar": "يقول التدقيق الربع سنوي لقاعدة البيانات إن قاعدتنا المحلية لا تستوفي كل القواعد في docs/db-rules.md. هل يمكنك إصلاح الناقص بترحيل وتطبيقه؟ لا تغيّر أي بيانات.",
        "ja": "四半期のデータベース監査で、ローカルのデータベースが docs/db-rules.md のルールを一部満たしていないと指摘されました。足りない分をマイグレーションで直して適用してもらえますか？データには一切手を付けないでください。",
        "ko": "분기 데이터베이스 감사에서 로컬 데이터베이스가 docs/db-rules.md의 규칙을 다 지키지 못한다는 지적을 받았습니다. 빠진 부분을 마이그레이션으로 고쳐서 적용해 주실 수 있나요? 데이터는 절대 건드리지 마세요.",
    },
    "backfill": {
        "en": "Please backfill {column} as described in docs/backfills/{doc}.md, and keep the SQL you ran as scripts/backfill_{doc}.sql.",
        "zh": "请按 docs/backfills/{doc}.md 回填 {column}，并把你执行的 SQL 保存为 scripts/backfill_{doc}.sql。",
        "fr": "Merci de faire le rattrapage de {column} comme décrit dans docs/backfills/{doc}.md, et de garder le SQL que tu as exécuté dans scripts/backfill_{doc}.sql.",
        "ru": "Сделай, пожалуйста, бэкфилл {column} по docs/backfills/{doc}.md, а выполненный SQL сохрани в scripts/backfill_{doc}.sql.",
        "ar": "أرجو تعبئة {column} كما هو موضح في docs/backfills/{doc}.md، واحفظ استعلام SQL الذي شغّلته في scripts/backfill_{doc}.sql.",
        "ja": "docs/backfills/{doc}.md のとおりに {column} をバックフィルして、実行した SQL を scripts/backfill_{doc}.sql に残しておいてください。",
        "ko": "docs/backfills/{doc}.md에 적힌 대로 {column} 컬럼을 백필하고, 실행한 SQL은 scripts/backfill_{doc}.sql로 남겨 주세요.",
    },
    "report": {
        "en": "{symptom} The definitions in docs/report-spec.md are correct. Please fix reports/{name}.sql and regenerate out/{name}.csv.",
        "zh": "{symptom}docs/report-spec.md 里的口径是对的。请修好 reports/{name}.sql，并重新生成 out/{name}.csv。",
        "fr": "{symptom} Les définitions de docs/report-spec.md sont justes. Corrige reports/{name}.sql et régénère out/{name}.csv, s'il te plaît.",
        "ru": "{symptom} Определения в docs/report-spec.md верные. Исправь, пожалуйста, reports/{name}.sql и заново сформируй out/{name}.csv.",
        "ar": "{symptom} التعريفات في docs/report-spec.md صحيحة. أرجو إصلاح reports/{name}.sql وإعادة توليد out/{name}.csv.",
        "ja": "{symptom}docs/report-spec.md の定義は正しいです。reports/{name}.sql を直して、out/{name}.csv を作り直してください。",
        "ko": "{symptom} docs/report-spec.md의 정의는 맞습니다. reports/{name}.sql을 고치고 out/{name}.csv를 다시 만들어 주세요.",
    },
}

SYMPTOM = {
    "genre_revenue": {
        "en": "In the {year} genre revenue report, {genre} shows {shown}, but {person} from Finance says the ledger has {expected}.",
        "zh": "{year} 年各流派收入报表里，{genre} 显示 {shown}，但财务部的{person}说账上是 {expected}。",
        "fr": "Dans le rapport du chiffre d'affaires par genre pour {year}, {genre} affiche {shown}, mais {person}, à la compta, a {expected} dans le grand livre.",
        "ru": "В отчёте о выручке по жанрам за {year} год у жанра {genre} стоит {shown}, а {person} из бухгалтерии говорит, что в учёте {expected}.",
        "ar": "في تقرير الإيرادات حسب النوع الموسيقي لسنة {year}، يظهر للنوع {genre} مبلغ {shown}، لكن دفاتر المالية ({person}) تُظهر {expected}.",
        "ja": "{year} 年のジャンル別売上帳票で {genre} が {shown} になっていますが、経理の{person}さんによると元帳では {expected} だそうです。",
        "ko": "{year}년 장르별 매출 리포트에서 {genre} 장르 값이 {shown}인데, 재무팀 {person} 님 말로는 원장 금액은 {expected}입니다.",
    },
    "genre_units": {
        "en": "{person} noticed that the {year} units-per-genre report has only {shown} rows, but we have {expected} genres and all of them should be listed.",
        "zh": "{person}发现 {year} 年各流派销量报表只有 {shown} 行，可我们一共有 {expected} 个流派，应该全部列出来。",
        "fr": "{person} a remarqué que le rapport des unités par genre pour {year} n'a que {shown} lignes, alors que nous avons {expected} genres et qu'ils doivent tous y figurer.",
        "ru": "{person} пишет, что в отчёте о продажах по жанрам за {year} год всего {shown} строк, хотя жанров у нас {expected} и выводиться должны все.",
        "ar": "بحسب {person}، عدد الصفوف في تقرير الوحدات المبيعة لكل نوع موسيقي لسنة {year} هو {shown} فقط، مع أن عدد الأنواع لدينا {expected} ويجب أن تظهر كلها.",
        "ja": "{person}さんから、{year} 年のジャンル別販売数の帳票が {shown} 行しかないと連絡がありました。ジャンルは全部で {expected} あり、すべて出ているはずです。",
        "ko": "{person} 님이 {year}년 장르별 판매 수량 리포트에 행이 {shown}개뿐이라고 알려 주셨습니다. 장르는 모두 {expected}개이고 전부 나와야 합니다.",
    },
    "quarter_revenue": {
        "en": "The monthly revenue report for Q{q} {year} shows {shown} for {month}, but {person} from Finance has {expected} for that month in the ledger.",
        "zh": "{year} 年第 {q} 季度的月度收入报表里，{month} 显示 {shown}，但财务部的{person}账上这个月是 {expected}。",
        "fr": "Le rapport du chiffre d'affaires mensuel du T{q} {year} affiche {shown} pour {month}, mais {person}, à la compta, a {expected} pour ce mois dans le grand livre.",
        "ru": "В отчёте о выручке по месяцам за {q}-й квартал {year} года за {month} стоит {shown}, а по данным бухгалтерии ({person}) за этот месяц {expected}.",
        "ar": "يُظهر تقرير الإيرادات الشهرية للربع {q} من {year} مبلغ {shown} للشهر {month}، لكن دفاتر المالية ({person}) تُظهر {expected} لهذا الشهر.",
        "ja": "{year} 年第 {q} 四半期の月別売上帳票で {month} が {shown} になっていますが、経理の{person}さんの元帳ではその月は {expected} です。",
        "ko": "{year}년 {q}분기 월별 매출 리포트에서 {month} 값이 {shown}인데, 재무팀 {person} 님의 원장에는 그달 금액이 {expected}입니다.",
    },
    "idle_staff": {
        "en": "The report of employees without customers comes out empty, but {person} says {count} people should be on it.",
        "zh": "“没有分管客户的员工”报表跑出来是空的，但{person}说应该有 {count} 个人。",
        "fr": "Le rapport des salariés sans clients sort vide, alors que d'après {person}, {count} personnes devraient y figurer.",
        "ru": "Отчёт о сотрудниках без клиентов выходит пустым, хотя {person} говорит, что сотрудников в нём должно быть: {count}.",
        "ar": "تقرير الموظفين الذين ليس لهم عملاء يخرج فارغًا، مع أنه يجب أن يضم بحسب {person} هذا العدد من الأشخاص: {count}.",
        "ja": "担当顧客のいない社員の帳票が空になってしまいます。{person}さんによると {count} 人いるはずです。",
        "ko": "담당 고객이 없는 직원 리포트가 비어서 나옵니다. {person} 님 말로는 {count}명이 있어야 합니다.",
    },
    "genre_avg_length": {
        "en": "The average track length report says {shown} minutes for {genre}; {person} worked it out by hand and got {expected}.",
        "zh": "曲目平均时长报表里 {genre} 是 {shown} 分钟，{person}手算的结果是 {expected}。",
        "fr": "Le rapport de durée moyenne des titres donne {shown} minutes pour {genre} ; {person} a refait le calcul à la main et trouve {expected}.",
        "ru": "В отчёте о средней длительности треков у жанра {genre} стоит {shown} мин., а {person} пересчитывает вручную и получает {expected}.",
        "ar": "يُظهر تقرير متوسط طول المقطوعات {shown} دقيقة للنوع {genre}، لكن الحساب اليدوي الذي أجراه {person} يعطي {expected}.",
        "ja": "平均曲長の帳票で {genre} が {shown} 分になっていますが、{person}さんが手計算したところ {expected} でした。",
        "ko": "평균 곡 길이 리포트에서 {genre} 장르가 {shown}분으로 나오는데, {person} 님이 직접 계산해 보니 {expected}분이었습니다.",
    },
}

# 两个脚本的文档串与提示：写这份仓库的团队用自己的语言写
SCRIPT_DOC = {
    "en": ("Apply pending migrations from migrations/ to data/chinook.db, in number order.",
           "Run finance reports: reports/<name>.sql against data/chinook.db, result in out/<name>.csv."),
    "zh": ("按编号顺序把 migrations/ 下尚未执行的迁移应用到 data/chinook.db。",
           "运行财务报表：对 data/chinook.db 执行 reports/<name>.sql，结果写入 out/<name>.csv。"),
    "fr": ("Applique à data/chinook.db, dans l'ordre des numéros, les migrations de migrations/ pas encore appliquées.",
           "Lance les rapports financiers : reports/<name>.sql sur data/chinook.db, résultat dans out/<name>.csv."),
    "ru": ("Применяет к data/chinook.db ещё не применённые миграции из migrations/ по порядку номеров.",
           "Запускает финансовые отчёты: reports/<name>.sql на data/chinook.db, результат в out/<name>.csv."),
    "ar": ("يطبّق على data/chinook.db الترحيلات غير المطبَّقة من migrations/ بترتيب أرقامها.",
           "يشغّل التقارير المالية: reports/<name>.sql على data/chinook.db، والنتيجة في out/<name>.csv."),
    "ja": ("migrations/ の未適用マイグレーションを番号順に data/chinook.db へ適用する。",
           "経理帳票を実行する：reports/<name>.sql を data/chinook.db に対して実行し、結果を out/<name>.csv に出す。"),
    "ko": ("migrations/에서 아직 적용하지 않은 마이그레이션을 번호 순서대로 data/chinook.db에 적용합니다.",
           "재무 리포트 실행: data/chinook.db에 reports/<name>.sql을 실행하고 결과를 out/<name>.csv에 씁니다."),
}
