"""数值平衡题的七种语言：用户的话、设计文档、显示名。配置的键、类别与稀有度这类系统定义的值保持 ASCII。

每种语言照那种语言的设计师会怎样写来写，不是逐句翻译；没有母语者审过（见 README）。
"""

LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]

DOCS = {
    "en": {"ttk": "docs/combat-balance.md", "economy": "docs/economy-targets.md", "progression": "docs/progression.md",
           "loot": "docs/drop-rates.md", "waves": "docs/wave-design.md"},
    "zh": {"ttk": "docs/战斗数值目标.md", "economy": "docs/经济目标.md", "progression": "docs/成长曲线目标.md",
           "loot": "docs/公示掉率.md", "waves": "docs/波次设计.md"},
    "fr": {"ttk": "docs/equilibrage-combat.md", "economy": "docs/objectifs-economie.md", "progression": "docs/progression.md",
           "loot": "docs/taux-de-drop.md", "waves": "docs/conception-vagues.md"},
    "ru": {"ttk": "docs/баланс-боя.md", "economy": "docs/цели-экономики.md", "progression": "docs/прогрессия.md",
           "loot": "docs/шансы-выпадения.md", "waves": "docs/дизайн-волн.md"},
    "ar": {"ttk": "docs/توازن-القتال.md", "economy": "docs/أهداف-الاقتصاد.md", "progression": "docs/التقدم.md",
           "loot": "docs/نسب-الإسقاط.md", "waves": "docs/تصميم-الموجات.md"},
    "ja": {"ttk": "docs/戦闘バランス目標.md", "economy": "docs/経済目標.md", "progression": "docs/成長目標.md",
           "loot": "docs/排出率.md", "waves": "docs/ウェーブ設計.md"},
    "ko": {"ttk": "docs/전투-밸런스-목표.md", "economy": "docs/경제-목표.md", "progression": "docs/성장-목표.md",
           "loot": "docs/획득-확률.md", "waves": "docs/웨이브-설계.md"},
}

# 小数点：法语与俄语的文档写逗号
DECIMAL = {"fr": ",", "ru": ","}
# 中文与日文的说明里用全角括号
PAREN = {"zh": ("（", "）"), "ja": ("（", "）")}

NAMES = {
    "en": {
        "games": ["Ironclad Outpost", "Skyreach Tactics", "Ember Hollow", "Neon Drift", "Starfall Arena", "Tidebreaker"],
        "patches": ["the 1.4 patch", "the 2.0 patch", "the Season 3 update", "the winter event"],
        "weapons": {"assault_rifle": ["Vanguard AR", "K-7 Carbine", "Halberd", "Sentinel-4"],
                    "smg": ["Wasp", "Riot-9", "Hornet", "Scrapper"], "lmg": ["Bulwark", "Rampart"],
                    "marksman": ["Longbow", "Sable-12"], "pistol": ["Warden", "P-38"], "sniper": ["Kestrel", "Farsight .50"]},
        "classes": {"assault_rifle": "Assault rifle", "smg": "SMG", "lmg": "LMG", "marksman": "Marksman rifle",
                    "pistol": "Pistol", "sniper": "Sniper rifle"},
        "items": {"mount": "Mount", "house": "House", "guild_banner": "Guild banner", "legendary_blade": "Legendary blade",
                  "airship": "Airship"},
        "flows": {"quest_rewards": "Quest rewards", "bounty_board": "Bounty board", "monster_drops": "Monster drops",
                  "daily_login": "Daily login", "dungeon_chests": "Dungeon chests", "selling_loot": "Selling loot",
                  "gear_repair": "Gear repair", "fast_travel": "Fast travel", "crafting_fees": "Crafting fees",
                  "auction_tax": "Auction house tax", "skill_respec": "Skill respec", "stable_fees": "Stable fees",
                  "consumables": "Consumables"},
        "chests": {"wooden_chest": "Wooden chest", "silver_chest": "Silver chest", "gold_chest": "Gold chest",
                   "event_chest": "Event chest", "boss_chest": "Boss chest"},
        "rarities": {"common": "Common", "rare": "Rare", "epic": "Epic", "legendary": "Legendary"},
        "segments": {"early": "Early", "middle": "Middle", "late": "Late"},
    },
    "zh": {
        "games": ["铁壁前哨", "天际战术", "余烬山谷", "霓虹漂移", "星落竞技场", "破浪者"],
        "patches": ["1.4 版本更新", "2.0 版本更新", "第三赛季更新", "冬季活动"],
        "weapons": {"assault_rifle": ["先锋突击步枪", "K-7 卡宾枪", "长戟", "哨兵-4"],
                    "smg": ["黄蜂", "暴动-9", "大黄蜂", "拾荒者"], "lmg": ["壁垒", "城垛"],
                    "marksman": ["长弓", "黑貂-12"], "pistol": ["守望者", "P-38"], "sniper": ["红隼", "远视 .50"]},
        "classes": {"assault_rifle": "突击步枪", "smg": "冲锋枪", "lmg": "轻机枪", "marksman": "精确射手步枪",
                    "pistol": "手枪", "sniper": "狙击步枪"},
        "items": {"mount": "坐骑", "house": "房屋", "guild_banner": "公会旗帜", "legendary_blade": "传说之刃", "airship": "飞空艇"},
        "flows": {"quest_rewards": "任务奖励", "bounty_board": "悬赏板", "monster_drops": "怪物掉落", "daily_login": "每日登录",
                  "dungeon_chests": "地下城宝箱", "selling_loot": "出售战利品", "gear_repair": "装备修理", "fast_travel": "快速传送",
                  "crafting_fees": "制作费用", "auction_tax": "拍卖行手续费", "skill_respec": "技能重置", "stable_fees": "马厩费用",
                  "consumables": "消耗品"},
        "chests": {"wooden_chest": "木箱", "silver_chest": "银箱", "gold_chest": "金箱", "event_chest": "活动宝箱",
                   "boss_chest": "首领宝箱"},
        "rarities": {"common": "普通", "rare": "稀有", "epic": "史诗", "legendary": "传说"},
        "segments": {"early": "前期", "middle": "中期", "late": "后期"},
    },
    "fr": {
        "games": ["Avant-poste de Fer", "Tactiques du Zénith", "Val des Braises", "Dérive Néon", "Arène Stellaire", "Brise-Lames"],
        "patches": ["la mise à jour 1.4", "la mise à jour 2.0", "la saison 3", "l'événement d'hiver"],
        "weapons": {"assault_rifle": ["Avant-Garde", "Carabine K-7", "Hallebarde", "Sentinelle-4"],
                    "smg": ["Guêpe", "Émeute-9", "Frelon", "Ferrailleur"], "lmg": ["Rempart", "Bastion"],
                    "marksman": ["Arc Long", "Zibeline-12"], "pistol": ["Gardien", "P-38"], "sniper": ["Crécerelle", "Longue-Vue .50"]},
        "classes": {"assault_rifle": "Fusil d'assaut", "smg": "Pistolet-mitrailleur", "lmg": "Mitrailleuse légère",
                    "marksman": "Fusil de précision", "pistol": "Pistolet", "sniper": "Fusil de sniper"},
        "items": {"mount": "Monture", "house": "Maison", "guild_banner": "Bannière de guilde", "legendary_blade": "Lame légendaire",
                  "airship": "Dirigeable"},
        "flows": {"quest_rewards": "Récompenses de quête", "bounty_board": "Tableau des primes", "monster_drops": "Butin des monstres",
                  "daily_login": "Connexion quotidienne", "dungeon_chests": "Coffres de donjon", "selling_loot": "Vente de butin",
                  "gear_repair": "Réparation d'équipement", "fast_travel": "Voyage rapide", "crafting_fees": "Frais d'artisanat",
                  "auction_tax": "Taxe de l'hôtel des ventes", "skill_respec": "Réinitialisation des talents",
                  "stable_fees": "Frais d'écurie", "consumables": "Consommables"},
        "chests": {"wooden_chest": "Coffre en bois", "silver_chest": "Coffre en argent", "gold_chest": "Coffre en or",
                   "event_chest": "Coffre d'événement", "boss_chest": "Coffre de boss"},
        "rarities": {"common": "Commun", "rare": "Rare", "epic": "Épique", "legendary": "Légendaire"},
        "segments": {"early": "Début", "middle": "Milieu", "late": "Fin"},
    },
    "ru": {
        "games": ["Железный форпост", "Тактика небес", "Долина углей", "Неоновый дрифт", "Звёздная арена", "Волнолом"],
        "patches": ["патча 1.4", "патча 2.0", "обновления третьего сезона", "зимнего ивента"],
        "weapons": {"assault_rifle": ["Авангард", "Карабин К-7", "Алебарда", "Страж-4"],
                    "smg": ["Оса", "Бунт-9", "Шершень", "Старьёвщик"], "lmg": ["Бастион", "Вал"],
                    "marksman": ["Длинный лук", "Соболь-12"], "pistol": ["Надзиратель", "П-38"],
                    "sniper": ["Пустельга", "Дальнозор .50"]},
        "classes": {"assault_rifle": "Штурмовая винтовка", "smg": "Пистолет-пулемёт", "lmg": "Ручной пулемёт",
                    "marksman": "Марксманская винтовка", "pistol": "Пистолет", "sniper": "Снайперская винтовка"},
        "items": {"mount": "Скакун", "house": "Дом", "guild_banner": "Знамя гильдии", "legendary_blade": "Легендарный клинок",
                  "airship": "Дирижабль"},
        "flows": {"quest_rewards": "Награды за задания", "bounty_board": "Доска заказов", "monster_drops": "Добыча с монстров",
                  "daily_login": "Ежедневный вход", "dungeon_chests": "Сундуки подземелий", "selling_loot": "Продажа трофеев",
                  "gear_repair": "Ремонт снаряжения", "fast_travel": "Быстрое перемещение", "crafting_fees": "Плата за крафт",
                  "auction_tax": "Налог аукциона", "skill_respec": "Сброс навыков", "stable_fees": "Плата за конюшню",
                  "consumables": "Расходники"},
        "chests": {"wooden_chest": "Деревянный сундук", "silver_chest": "Серебряный сундук", "gold_chest": "Золотой сундук",
                   "event_chest": "Праздничный сундук", "boss_chest": "Сундук босса"},
        "rarities": {"common": "Обычный", "rare": "Редкий", "epic": "Эпический", "legendary": "Легендарный"},
        "segments": {"early": "Начало", "middle": "Середина", "late": "Конец"},
    },
    "ar": {
        "games": ["الحصن الحديدي", "تكتيكات السماء", "وادي الجمر", "انجراف النيون", "ساحة النجوم", "كاسر الأمواج"],
        "patches": ["التحديث 1.4", "التحديث 2.0", "تحديث الموسم الثالث", "فعالية الشتاء"],
        "weapons": {"assault_rifle": ["الطليعة", "كاربين ك-7", "الهلبرد", "الحارس-4"],
                    "smg": ["الدبور", "شغب-9", "الزنبور", "النبّاش"], "lmg": ["المتراس", "السور"],
                    "marksman": ["القوس الطويل", "السمّور-12"], "pistol": ["الرقيب", "ب-38"], "sniper": ["العوسق", "بعيد المدى .50"]},
        "classes": {"assault_rifle": "بندقية هجومية", "smg": "رشاش صغير", "lmg": "رشاش خفيف", "marksman": "بندقية رامٍ محترف",
                    "pistol": "مسدس", "sniper": "بندقية قنص"},
        "items": {"mount": "مطيّة", "house": "منزل", "guild_banner": "راية النقابة", "legendary_blade": "النصل الأسطوري",
                  "airship": "منطاد"},
        "flows": {"quest_rewards": "مكافآت المهام", "bounty_board": "لوحة المطلوبين", "monster_drops": "غنائم الوحوش",
                  "daily_login": "تسجيل الدخول اليومي", "dungeon_chests": "صناديق الزنزانات", "selling_loot": "بيع الغنائم",
                  "gear_repair": "إصلاح العتاد", "fast_travel": "السفر السريع", "crafting_fees": "رسوم الصناعة",
                  "auction_tax": "ضريبة المزاد", "skill_respec": "إعادة توزيع المهارات", "stable_fees": "رسوم الإسطبل",
                  "consumables": "المستهلكات"},
        "chests": {"wooden_chest": "الصندوق الخشبي", "silver_chest": "الصندوق الفضي", "gold_chest": "الصندوق الذهبي",
                   "event_chest": "صندوق الفعالية", "boss_chest": "صندوق الزعيم"},
        "rarities": {"common": "عادي", "rare": "نادر", "epic": "ملحمي", "legendary": "أسطوري"},
        "segments": {"early": "البداية", "middle": "المنتصف", "late": "النهاية"},
    },
    "ja": {
        "games": ["鉄壁の前哨", "スカイリーチ・タクティクス", "残り火の谷", "ネオンドリフト", "スターフォール・アリーナ", "タイドブレイカー"],
        "patches": ["バージョン1.4", "バージョン2.0", "シーズン3", "冬イベント"],
        "weapons": {"assault_rifle": ["ヴァンガードAR", "K-7カービン", "ハルバード", "センチネル4"],
                    "smg": ["ワスプ", "ライオット9", "ホーネット", "スクラッパー"], "lmg": ["ブルワーク", "ランパート"],
                    "marksman": ["ロングボウ", "セーブル12"], "pistol": ["ウォーデン", "P-38"], "sniper": ["ケストレル", "ファーサイト.50"]},
        "classes": {"assault_rifle": "アサルトライフル", "smg": "サブマシンガン", "lmg": "軽機関銃",
                    "marksman": "マークスマンライフル", "pistol": "ハンドガン", "sniper": "スナイパーライフル"},
        "items": {"mount": "マウント", "house": "ハウス", "guild_banner": "ギルドバナー", "legendary_blade": "伝説の剣",
                  "airship": "飛空艇"},
        "flows": {"quest_rewards": "クエスト報酬", "bounty_board": "討伐依頼掲示板", "monster_drops": "モンスタードロップ",
                  "daily_login": "デイリーログイン", "dungeon_chests": "ダンジョン宝箱", "selling_loot": "戦利品の売却",
                  "gear_repair": "装備修理", "fast_travel": "ファストトラベル", "crafting_fees": "制作手数料",
                  "auction_tax": "オークション手数料", "skill_respec": "スキルリセット", "stable_fees": "厩舎代",
                  "consumables": "消耗品"},
        "chests": {"wooden_chest": "木の宝箱", "silver_chest": "銀の宝箱", "gold_chest": "金の宝箱",
                   "event_chest": "イベント宝箱", "boss_chest": "ボス宝箱"},
        "rarities": {"common": "コモン", "rare": "レア", "epic": "エピック", "legendary": "レジェンダリー"},
        "segments": {"early": "序盤", "middle": "中盤", "late": "終盤"},
    },
    "ko": {
        "games": ["철벽 전초기지", "스카이리치 택틱스", "잿불 계곡", "네온 드리프트", "스타폴 아레나", "타이드브레이커"],
        "patches": ["1.4 패치", "2.0 패치", "시즌 3 업데이트", "겨울 이벤트"],
        "weapons": {"assault_rifle": ["뱅가드 AR", "K-7 카빈", "할버드", "센티넬-4"],
                    "smg": ["와스프", "라이엇-9", "호넷", "스크래퍼"], "lmg": ["불워크", "램파트"],
                    "marksman": ["롱보우", "세이블-12"], "pistol": ["워든", "P-38"], "sniper": ["케스트럴", "파사이트 .50"]},
        "classes": {"assault_rifle": "돌격소총", "smg": "기관단총", "lmg": "경기관총", "marksman": "지정사수소총",
                    "pistol": "권총", "sniper": "저격소총"},
        "items": {"mount": "탈것", "house": "집", "guild_banner": "길드 깃발", "legendary_blade": "전설의 검", "airship": "비공정"},
        "flows": {"quest_rewards": "퀘스트 보상", "bounty_board": "현상금 게시판", "monster_drops": "몬스터 드롭",
                  "daily_login": "일일 출석", "dungeon_chests": "던전 상자", "selling_loot": "전리품 판매",
                  "gear_repair": "장비 수리", "fast_travel": "빠른 이동", "crafting_fees": "제작 수수료",
                  "auction_tax": "경매장 수수료", "skill_respec": "스킬 초기화", "stable_fees": "마구간 비용",
                  "consumables": "소모품"},
        "chests": {"wooden_chest": "나무 상자", "silver_chest": "은 상자", "gold_chest": "금 상자", "event_chest": "이벤트 상자",
                   "boss_chest": "보스 상자"},
        "rarities": {"common": "일반", "rare": "희귀", "epic": "영웅", "legendary": "전설"},
        "segments": {"early": "초반", "middle": "중반", "late": "후반"},
    },
}

# ---------------------------------------------------------------- ttk
TTK = {
    "en": {
        "request": "Since {patch} some weapons in {game} feel off in playtests. Please retune data/weapons.csv so that every "
                   "weapon's time to kill is inside the band for its class in {doc}.",
        "doc": """# {game}: combat balance targets

## Time to kill

Time to kill (TTK) is the time from the first shot to the killing shot, when every shot hits the body of a
full-health player. A player has {hp} health (health plus shield, see `data/combat.json`). If the magazine runs
out before the kill, the reload time is added once per reload. `tools/balance_sim.py` computes the TTK of every
weapon from `data/weapons.csv` and `data/combat.json`.

Every weapon's TTK must be inside the band of its class (the `class` column), ends included:

| Class | Lowest TTK (s) | Highest TTK (s) |
| --- | --- | --- |
{rows}

## What may change

Damage per shot (`damage`) is the tuning knob. Fire rate, magazine size and reload time are tied to animations and
sound, so they are locked. Player health in `data/combat.json` is locked. Do not add, remove or rename weapons.
"""},
    "zh": {
        "request": "{patch}之后，《{game}》里有几把枪在试玩里手感不对。麻烦调一下 data/weapons.csv，让每把武器的击杀时间都落在 "
                   "{doc} 里对应类别的区间内。",
        "doc": """# {game}：战斗数值目标

## 击杀时间

击杀时间（TTK）指从第一发到致命一发之间的时间，前提是每一发都打中满血玩家的身体。玩家共有 {hp} 点生命（生命值加护盾，见 `data/combat.json`）。击杀前弹匣打空的，每换一次弹就加一次换弹时间。`tools/balance_sim.py` 会根据 `data/weapons.csv` 和 `data/combat.json` 算出每把武器的 TTK。

每把武器的 TTK 必须落在所属类别（`class` 列）的区间内，含两端：

| 类别 | 最短 TTK（秒） | 最长 TTK（秒） |
| --- | --- | --- |
{rows}

## 可以改什么

只调每发伤害（`damage`）。射速、弹匣容量和换弹时间跟动画、音效绑定，已经锁定；`data/combat.json` 里的玩家生命值也已锁定。不要增删武器，也不要改武器名。
"""},
    "fr": {
        "request": "Depuis {patch}, certaines armes ne sont pas au point en session de test dans {game}. Peux-tu rééquilibrer "
                   "data/weapons.csv pour que le temps pour tuer de chaque arme reste dans la fourchette de sa catégorie "
                   "indiquée dans {doc} ?",
        "doc": """# {game} : objectifs d'équilibrage des combats

## Temps pour tuer

Le temps pour tuer (TTK) est le temps entre le premier tir et le tir mortel, quand chaque balle touche le corps d'un
joueur en pleine santé. Un joueur a {hp} points de vie (santé plus bouclier, voir `data/combat.json`). Si le chargeur
se vide avant la mort, on ajoute le temps de rechargement à chaque rechargement. `tools/balance_sim.py` calcule le TTK
de chaque arme à partir de `data/weapons.csv` et de `data/combat.json`.

Le TTK de chaque arme doit rester dans la fourchette de sa catégorie (colonne `class`), bornes comprises :

| Catégorie | TTK minimal (s) | TTK maximal (s) |
| --- | --- | --- |
{rows}

## Ce qui peut changer

Seuls les dégâts par tir (`damage`) servent de levier. La cadence de tir, la taille du chargeur et le temps de
rechargement sont liés aux animations et au son : ils sont verrouillés. Les points de vie du joueur dans
`data/combat.json` sont verrouillés. N'ajoutez, ne supprimez et ne renommez aucune arme.
"""},
    "ru": {
        "request": "После {patch} часть оружия в игре «{game}» на плейтестах ощущается не так. Пожалуйста, перебалансируй "
                   "data/weapons.csv, чтобы время убийства у каждого оружия попадало в диапазон его класса из {doc}.",
        "doc": """# {game}: цели баланса боя

## Время убийства

Время убийства (TTK) — это время от первого выстрела до смертельного, если каждая пуля попадает в тело игрока с
полным здоровьем. У игрока {hp} единиц здоровья (здоровье плюс щит, см. `data/combat.json`). Если магазин кончается
раньше, чем наступает смерть, за каждую перезарядку добавляется время перезарядки. `tools/balance_sim.py` считает TTK
каждого оружия по `data/weapons.csv` и `data/combat.json`.

TTK каждого оружия должно попадать в диапазон его класса (столбец `class`), границы включительно:

| Класс | Минимальное TTK (с) | Максимальное TTK (с) |
| --- | --- | --- |
{rows}

## Что можно менять

Настраивается только урон за выстрел (`damage`). Скорострельность, ёмкость магазина и время перезарядки привязаны к
анимациям и звуку, они заблокированы. Здоровье игрока в `data/combat.json` тоже заблокировано. Не добавляйте, не
удаляйте и не переименовывайте оружие.
"""},
    "ar": {
        "request": "منذ {patch} صارت بعض الأسلحة في «{game}» غير موفّقة في جلسات التجربة. أرجو إعادة ضبط data/weapons.csv "
                   "بحيث يقع زمن القتل لكل سلاح ضمن نطاق فئته في {doc}.",
        "doc": """# {game}: أهداف توازن القتال

## زمن القتل

زمن القتل (TTK) هو الزمن من الطلقة الأولى حتى الطلقة القاتلة، على افتراض أن كل طلقة تصيب جسم لاعب بصحة كاملة. لدى اللاعب {hp} نقطة صحة (الصحة مع الدرع، انظر `data/combat.json`). إذا فرغ المخزن قبل القتل، يُضاف زمن إعادة التعبئة مرة عن كل إعادة تعبئة. يحسب `tools/balance_sim.py` زمن القتل لكل سلاح من `data/weapons.csv` و`data/combat.json`.

يجب أن يقع زمن القتل لكل سلاح ضمن نطاق فئته (العمود `class`)، شاملًا الحدّين:

| الفئة | أدنى زمن قتل (ث) | أعلى زمن قتل (ث) |
| --- | --- | --- |
{rows}

## ما يمكن تغييره

الضرر لكل طلقة (`damage`) هو أداة الضبط الوحيدة. معدل الإطلاق وسعة المخزن وزمن إعادة التعبئة مرتبطة بالرسوم المتحركة والصوت، لذا فهي مقفلة. صحة اللاعب في `data/combat.json` مقفلة أيضًا. لا تُضف أسلحة ولا تحذفها ولا تغيّر أسماءها.
"""},
    "ja": {
        "request": "{patch}のアップデート以降、『{game}』の一部の武器にプレイテストで違和感があるという声が出ています。"
                   "お手数ですが data/weapons.csv を調整して、各武器のキルタイムが {doc} にある武器種ごとの範囲に"
                   "収まるようにしていただけますか。",
        "doc": """# {game}：戦闘バランス目標

## キルタイム

キルタイム（TTK）は、全弾が体力満タンのプレイヤーの胴体に当たった場合の、初弾からとどめの一発までの時間です。プレイヤーの耐久値は {hp}（体力＋シールド、`data/combat.json` を参照）です。倒す前にマガジンが空になった場合は、リロードのたびにリロード時間を加えます。`tools/balance_sim.py` が `data/weapons.csv` と `data/combat.json` から全武器の TTK を計算します。

各武器の TTK は、その武器種（`class` 列）の範囲内に収めてください（両端を含む）。

| 武器種 | 最短 TTK（秒） | 最長 TTK（秒） |
| --- | --- | --- |
{rows}

## 変更してよい項目

調整するのは1発あたりのダメージ（`damage`）だけです。連射速度・マガジン容量・リロード時間はアニメーションとサウンドに紐づいているためロックされています。`data/combat.json` のプレイヤー耐久値もロックされています。武器の追加・削除・名前の変更はしないでください。
"""},
    "ko": {
        "request": "{patch} 이후로 {game}의 일부 총기가 플레이 테스트에서 손맛이 이상하다는 의견이 있습니다. 번거로우시겠지만 "
                   "data/weapons.csv를 조정해서 각 무기의 처치 시간이 {doc}에 있는 무기 종류별 범위 안에 들어오도록 해 주시겠어요?",
        "doc": """# {game}: 전투 밸런스 목표

## 처치 시간

처치 시간(TTK)은 모든 탄이 체력이 가득 찬 플레이어의 몸통에 맞는다고 할 때, 첫 발부터 결정타까지 걸리는 시간입니다. 플레이어의 체력은 {hp}입니다(체력과 보호막 합계, `data/combat.json` 참고). 처치하기 전에 탄창이 비면 재장전할 때마다 재장전 시간을 더합니다. `tools/balance_sim.py`가 `data/weapons.csv`와 `data/combat.json`으로 모든 무기의 TTK를 계산합니다.

각 무기의 TTK는 무기 종류(`class` 열)별 범위 안에 있어야 합니다(양 끝 포함).

| 무기 종류 | 최소 TTK(초) | 최대 TTK(초) |
| --- | --- | --- |
{rows}

## 바꿔도 되는 것

조정할 수 있는 것은 한 발당 피해량(`damage`)뿐입니다. 연사 속도, 탄창 용량, 재장전 시간은 애니메이션과 사운드에 묶여 있어 잠겨 있습니다. `data/combat.json`의 플레이어 체력도 잠겨 있습니다. 무기를 추가하거나 삭제하거나 이름을 바꾸지 마세요.
"""},
}

# ---------------------------------------------------------------- economy
ECONOMY = {
    "en": {
        "request": "Since {patch} {symptom} in {game}. Can you adjust the gold amounts in data/economy.json so the economy hits "
                   "the targets in {doc}?",
        "symptoms": {"rich": "players are sitting on piles of gold", "broke": "players are broke all the time",
                     "mix": "the gold income mix is off"},
        "doc": """# {game}: economy targets

The economy model is `data/economy.json`. A faucet brings gold in and a sink takes gold out. An entry with `per_hour`
happens that many times per hour of play, and the player model says how many hours a player plays per day. An entry
with `per_day` happens that many times per day. `name` is the display name. `tools/balance_sim.py` computes the metrics
below.

- **sink_faucet_ratio**: gold taken out per day divided by gold brought in per day.
- **quest_share**: the share of daily income that comes from faucets of kind `quest`.
- **days_to_<item>**: whole days of play until a new character, starting with the start gold and saving all net
  income, can pay the shop price of that item.

Each metric must be inside its range, ends included:

| Metric | Lowest | Highest |
| --- | --- | --- |
{rows}

## What may change

Only the `gold_each` amounts of faucets and sinks. How often things happen (`per_hour`, `per_day`) comes from telemetry
and is locked; so are the player model and the shop prices. Do not add or remove entries.
"""},
    "zh": {
        "request": "{patch}之后，《{game}》里{symptom}。能帮忙调一下 data/economy.json 里的金币数额，让经济达到 {doc} 里的目标吗？",
        "symptoms": {"rich": "玩家手里囤了一大堆金币", "broke": "玩家一直穷得叮当响", "mix": "金币收入的构成不对劲"},
        "doc": """# {game}：经济目标

经济模型在 `data/economy.json`。产出（faucet）把金币带进来，消耗（sink）把金币拿走。带 `per_hour` 的条目表示每玩一小时发生几次，玩家模型给出玩家每天玩几小时；带 `per_day` 的条目表示每天发生几次。`name` 是显示名。`tools/balance_sim.py` 会算出下面的指标。

- **sink_faucet_ratio**：每天被拿走的金币除以每天带进来的金币。
- **quest_share**：每天收入中来自 `kind` 为 `quest` 的产出所占的比例。
- **days_to_<物品>**：新角色带着初始金币、把净收入全部存下，要玩几整天才买得起这件商品。

每个指标都必须落在区间内，含两端：

| 指标 | 最低 | 最高 |
| --- | --- | --- |
{rows}

## 可以改什么

只改产出和消耗的 `gold_each` 金额。发生频率（`per_hour`、`per_day`）来自数据统计，已经锁定；玩家模型和商店价格也已锁定。不要增删条目。
"""},
    "fr": {
        "request": "Depuis {patch}, {symptom} dans {game}. Tu peux ajuster les montants d'or dans data/economy.json pour que "
                   "l'économie atteigne les objectifs de {doc} ?",
        "symptoms": {"rich": "les joueurs croulent sous l'or", "broke": "les joueurs sont tout le temps fauchés",
                     "mix": "la répartition des revenus en or ne va pas"},
        "doc": """# {game} : objectifs économiques

Le modèle économique se trouve dans `data/economy.json`. Une source (faucet) fait entrer de l'or, un puits (sink) en
retire. Une entrée avec `per_hour` se produit ce nombre de fois par heure de jeu, et le modèle de joueur indique combien
d'heures un joueur joue par jour. Une entrée avec `per_day` se produit ce nombre de fois par jour. `name` est le nom
affiché. `tools/balance_sim.py` calcule les indicateurs ci-dessous.

- **sink_faucet_ratio** : or retiré par jour divisé par or gagné par jour.
- **quest_share** : part du revenu quotidien qui vient des sources de type (`kind`) `quest`.
- **days_to_<objet>** : nombre de jours de jeu entiers avant qu'un nouveau personnage, qui part avec l'or de départ et
  met de côté tout son revenu net, puisse payer cet objet au prix de la boutique.

Chaque indicateur doit rester dans sa fourchette, bornes comprises :

| Indicateur | Minimum | Maximum |
| --- | --- | --- |
{rows}

## Ce qui peut changer

Uniquement les montants `gold_each` des sources et des puits. Les fréquences (`per_hour`, `per_day`) viennent de la
télémétrie et sont verrouillées, tout comme le modèle de joueur et les prix de la boutique. N'ajoutez ni ne supprimez
aucune entrée.
"""},
    "ru": {
        "request": "После {patch} в игре «{game}» {symptom}. Можешь поправить суммы золота в data/economy.json, чтобы экономика вышла "
                   "на цели из {doc}?",
        "symptoms": {"rich": "у игроков скопились горы золота", "broke": "игроки постоянно сидят без денег",
                     "mix": "структура доходов в золоте какая-то не та"},
        "doc": """# {game}: цели экономики

Модель экономики лежит в `data/economy.json`. Источник (faucet) приносит золото, сток (sink) его забирает. Запись с
`per_hour` срабатывает столько раз за час игры, а модель игрока говорит, сколько часов в день он играет. Запись с
`per_day` срабатывает столько раз в день. `name` — отображаемое название. `tools/balance_sim.py` считает показатели ниже.

- **sink_faucet_ratio**: сколько золота уходит за день, делённое на то, сколько приходит.
- **quest_share**: доля дневного дохода от источников с `kind` = `quest`.
- **days_to_<предмет>**: сколько полных игровых дней нужно новому персонажу со стартовым золотом, который откладывает
  весь чистый доход, чтобы купить этот предмет по цене магазина.

Каждый показатель должен попадать в свой диапазон, границы включительно:

| Показатель | Минимум | Максимум |
| --- | --- | --- |
{rows}

## Что можно менять

Только суммы `gold_each` у источников и стоков. Частоты (`per_hour`, `per_day`) берутся из телеметрии и заблокированы,
как и модель игрока и цены в магазине. Не добавляйте и не удаляйте записи.
"""},
    "ar": {
        "request": "منذ {patch} {symptom} في «{game}». هل يمكنك تعديل مبالغ الذهب في data/economy.json حتى يبلغ الاقتصاد "
                   "الأهداف المذكورة في {doc}؟",
        "symptoms": {"rich": "يكدّس اللاعبون أكوامًا من الذهب", "broke": "واللاعبون مفلسون طوال الوقت",
                     "mix": "وتوزيع مصادر دخل الذهب غير سليم"},
        "doc": """# {game}: أهداف الاقتصاد

نموذج الاقتصاد في `data/economy.json`. المصدر (faucet) يُدخل الذهب، والمَصرِف (sink) يُخرجه. البند الذي يحمل `per_hour` يحدث هذا العدد من المرات في كل ساعة لعب، ويحدد نموذج اللاعب عدد ساعات اللعب في اليوم. البند الذي يحمل `per_day` يحدث هذا العدد من المرات في اليوم. `name` هو الاسم المعروض. يحسب `tools/balance_sim.py` المؤشرات التالية.

- **sink_faucet_ratio**: الذهب الخارج يوميًا مقسومًا على الذهب الداخل يوميًا.
- **quest_share**: حصة الدخل اليومي الآتية من المصادر التي نوعها (`kind`) هو `quest`.
- **days_to_<العنصر>**: عدد أيام اللعب الكاملة حتى تستطيع شخصية جديدة، تبدأ بالذهب الابتدائي وتدّخر كل صافي دخلها، دفع سعر هذا العنصر في المتجر.

يجب أن يقع كل مؤشر ضمن نطاقه، شاملًا الحدّين:

| المؤشر | الأدنى | الأعلى |
| --- | --- | --- |
{rows}

## ما يمكن تغييره

مبالغ `gold_each` للمصادر والمصارف فقط. التكرار (`per_hour` و`per_day`) مأخوذ من بيانات القياس وهو مقفل، وكذلك نموذج اللاعب وأسعار المتجر. لا تُضف بنودًا ولا تحذفها.
"""},
    "ja": {
        "request": "{patch}のアップデート以降、『{game}』で{symptom}。data/economy.json のゴールドの額を調整して、{doc} の目標を"
                   "満たすようにしていただけますか。",
        "symptoms": {"rich": "プレイヤーがゴールドを大量に抱え込んでいます", "broke": "プレイヤーが常に金欠になっています",
                     "mix": "ゴールド収入の内訳がおかしくなっています"},
        "doc": """# {game}：経済目標

経済モデルは `data/economy.json` にあります。供給（faucet）はゴールドを生み、消費（sink）はゴールドを回収します。`per_hour` のある項目は1時間のプレイあたりその回数発生し、1日のプレイ時間はプレイヤーモデルで決まります。`per_day` のある項目は1日あたりその回数発生します。`name` は表示名です。以下の指標は `tools/balance_sim.py` が計算します。

- **sink_faucet_ratio**：1日に回収されるゴールド ÷ 1日に得られるゴールド。
- **quest_share**：1日の収入のうち、`kind` が `quest` の供給から得る割合。
- **days_to_<アイテム>**：初期ゴールドで始めた新規キャラクターが純収入をすべて貯めた場合に、そのアイテムをショップ価格で買えるようになるまでのプレイ日数（整数日）。

各指標はそれぞれの範囲内に収めてください（両端を含む）。

| 指標 | 下限 | 上限 |
| --- | --- | --- |
{rows}

## 変更してよい項目

供給と消費の `gold_each` の金額だけです。発生頻度（`per_hour`、`per_day`）はテレメトリ由来のためロックされています。プレイヤーモデルとショップ価格もロックされています。項目の追加・削除はしないでください。
"""},
    "ko": {
        "request": "{patch} 이후로 {game}에서 {symptom}. data/economy.json의 골드 금액을 조정해서 {doc}의 목표를 맞춰 주실 수 "
                   "있을까요?",
        "symptoms": {"rich": "플레이어들이 골드를 잔뜩 쌓아 두고 있습니다", "broke": "플레이어들이 늘 골드가 부족합니다",
                     "mix": "골드 수입 구성이 이상합니다"},
        "doc": """# {game}: 경제 목표

경제 모델은 `data/economy.json`에 있습니다. 공급원(faucet)은 골드를 들여오고, 소모처(sink)는 골드를 가져갑니다. `per_hour`가 있는 항목은 플레이 1시간마다 그 횟수만큼 일어나며, 하루 플레이 시간은 플레이어 모델에 있습니다. `per_day`가 있는 항목은 하루에 그 횟수만큼 일어납니다. `name`은 표시 이름입니다. 아래 지표는 `tools/balance_sim.py`가 계산합니다.

- **sink_faucet_ratio**: 하루에 빠져나가는 골드를 하루에 들어오는 골드로 나눈 값.
- **quest_share**: 하루 수입 중 `kind`가 `quest`인 공급원에서 나오는 비율.
- **days_to_<아이템>**: 시작 골드를 가진 신규 캐릭터가 순수입을 전부 모았을 때 그 아이템을 상점 가격에 살 수 있을 때까지 걸리는 플레이 일수(정수).

각 지표는 범위 안에 있어야 합니다(양 끝 포함).

| 지표 | 최소 | 최대 |
| --- | --- | --- |
{rows}

## 바꿔도 되는 것

공급원과 소모처의 `gold_each` 금액만 바꿀 수 있습니다. 발생 빈도(`per_hour`, `per_day`)는 텔레메트리에서 온 값이라 잠겨 있고, 플레이어 모델과 상점 가격도 잠겨 있습니다. 항목을 추가하거나 삭제하지 마세요.
"""},
}

# ---------------------------------------------------------------- progression
PROGRESSION = {
    "en": {
        "request": "Players say leveling in {game} {feel} after level {level} since {patch}. Please fix the XP curve in "
                   "data/levels.csv so the time to reach each milestone level matches {doc}.",
        "feel": {"slow": "feels like a grind", "fast": "goes way too fast"},
        "doc": """# {game}: progression targets

`data/levels.csv` gives the XP needed to go from each level to the next; the level cap is {max_level}.
`data/xp_sources.json` gives how much XP an average player earns per hour: the rate at level 1, multiplied by the
growth factor once per level. `tools/balance_sim.py` adds up the hours of play to reach each milestone level.

Hours of play to reach each milestone level must be inside its range, ends included:

| Level | Lowest (hours) | Highest (hours) |
| --- | --- | --- |
{rows}

## Rules

- XP to the next level never goes down from one level to the next.
- The XP sources belong to the content team and are locked. Do not add or remove levels.
"""},
    "zh": {
        "request": "玩家反映{patch}之后，《{game}》里过了 {level} 级{feel}。请修一下 data/levels.csv 里的经验曲线，让到达各个里程碑"
                   "等级的时间符合 {doc}。",
        "feel": {"slow": "升级慢得像坐牢", "fast": "升级快得离谱"},
        "doc": """# {game}：成长目标

`data/levels.csv` 给出从每一级升到下一级所需的经验，等级上限是 {max_level}。`data/xp_sources.json` 给出普通玩家每小时获得的经验：1 级时的速率，每升一级乘一次增长系数。`tools/balance_sim.py` 会累计到达每个里程碑等级所需的游戏小时数。

到达每个里程碑等级所需的小时数必须落在区间内，含两端：

| 等级 | 最少（小时） | 最多（小时） |
| --- | --- | --- |
{rows}

## 规则

- 升到下一级所需的经验不能比上一级少。
- 经验来源归内容组管，已经锁定。不要增删等级。
"""},
    "fr": {
        "request": "Les joueurs trouvent que, depuis {patch}, la progression dans {game} {feel} après le niveau {level}. "
                   "Peux-tu corriger la courbe d'XP dans data/levels.csv pour que le temps nécessaire pour atteindre "
                   "chaque palier corresponde à {doc} ?",
        "feel": {"slow": "devient un vrai calvaire", "fast": "va beaucoup trop vite"},
        "doc": """# {game} : objectifs de progression

`data/levels.csv` indique l'XP nécessaire pour passer de chaque niveau au suivant ; le niveau maximal est {max_level}.
`data/xp_sources.json` indique l'XP qu'un joueur moyen gagne par heure : le taux au niveau 1, multiplié par le facteur
de croissance à chaque niveau. `tools/balance_sim.py` additionne les heures de jeu nécessaires pour atteindre chaque
palier.

Le nombre d'heures pour atteindre chaque palier doit rester dans sa fourchette, bornes comprises :

| Niveau | Minimum (heures) | Maximum (heures) |
| --- | --- | --- |
{rows}

## Règles

- L'XP nécessaire pour le niveau suivant ne diminue jamais d'un niveau à l'autre.
- Les sources d'XP appartiennent à l'équipe contenu et sont verrouillées. N'ajoutez ni ne supprimez aucun niveau.
"""},
    "ru": {
        "request": "Игроки жалуются, что после {patch} прокачка в игре «{game}» после {level}-го уровня {feel}. Поправь, "
                   "пожалуйста, кривую опыта в data/levels.csv, чтобы время до каждого ключевого уровня соответствовало {doc}.",
        "feel": {"slow": "превратилась в гринд", "fast": "идёт слишком быстро"},
        "doc": """# {game}: цели прогрессии

`data/levels.csv` задаёт опыт, нужный для перехода с каждого уровня на следующий; максимальный уровень — {max_level}.
`data/xp_sources.json` задаёт, сколько опыта средний игрок получает в час: скорость на 1-м уровне, которая с каждым
уровнем умножается на коэффициент роста. `tools/balance_sim.py` суммирует часы игры до каждого ключевого уровня.

Число часов до каждого ключевого уровня должно попадать в диапазон, границы включительно:

| Уровень | Минимум (ч) | Максимум (ч) |
| --- | --- | --- |
{rows}

## Правила

- Опыт до следующего уровня никогда не уменьшается от уровня к уровню.
- Источники опыта принадлежат команде контента и заблокированы. Не добавляйте и не удаляйте уровни.
"""},
    "ar": {
        "request": "يقول اللاعبون إن التقدّم في «{game}» بعد المستوى {level} {feel} منذ {patch}. أرجو إصلاح منحنى الخبرة في "
                   "data/levels.csv بحيث يطابق زمن بلوغ كل مستوى مفصلي ما في {doc}.",
        "feel": {"slow": "صار بطيئًا ومرهقًا", "fast": "صار سريعًا أكثر من اللازم"},
        "doc": """# {game}: أهداف التقدّم

يحدد `data/levels.csv` نقاط الخبرة اللازمة للانتقال من كل مستوى إلى الذي يليه، وأعلى مستوى هو {max_level}. ويحدد `data/xp_sources.json` الخبرة التي يكسبها اللاعب العادي في الساعة: المعدّل في المستوى 1، مضروبًا في معامل النمو مرة عن كل مستوى. يجمع `tools/balance_sim.py` ساعات اللعب اللازمة لبلوغ كل مستوى مفصلي.

يجب أن تقع ساعات بلوغ كل مستوى مفصلي ضمن نطاقها، شاملًا الحدّين:

| المستوى | الأدنى (ساعة) | الأعلى (ساعة) |
| --- | --- | --- |
{rows}

## القواعد

- الخبرة اللازمة للمستوى التالي لا تنقص أبدًا من مستوى إلى الذي يليه.
- مصادر الخبرة يملكها فريق المحتوى وهي مقفلة. لا تُضف مستويات ولا تحذفها.
"""},
    "ja": {
        "request": "{patch}のアップデート以降、『{game}』でレベル{level}を過ぎると{feel}とプレイヤーから声が上がっています。"
                   "data/levels.csv の経験値曲線を直して、各節目のレベルまでの到達時間が {doc} に合うようにしていただけますか。",
        "feel": {"slow": "レベル上げが苦行になる", "fast": "レベルが上がりすぎる"},
        "doc": """# {game}：成長目標

`data/levels.csv` には、各レベルから次のレベルへ上がるのに必要な経験値が入っています。レベル上限は {max_level} です。`data/xp_sources.json` には、平均的なプレイヤーが1時間に得る経験値（レベル1での獲得量と、レベルが1上がるごとに掛ける成長率）が入っています。`tools/balance_sim.py` が各節目のレベルに到達するまでのプレイ時間を合計します。

各節目のレベルに到達するまでの時間は、範囲内に収めてください（両端を含む）。

| レベル | 下限（時間） | 上限（時間） |
| --- | --- | --- |
{rows}

## ルール

- 次のレベルまでの必要経験値は、レベルが上がるごとに減ってはいけません。
- 経験値の獲得元はコンテンツチームの管轄で、ロックされています。レベルの追加・削除はしないでください。
"""},
    "ko": {
        "request": "{patch} 이후로 {game}에서 {level}레벨이 지나면 {feel}는 플레이어 의견이 많습니다. data/levels.csv의 경험치 "
                   "곡선을 고쳐서 주요 레벨까지 걸리는 시간이 {doc}에 맞도록 해 주세요.",
        "feel": {"slow": "레벨업이 너무 고되다", "fast": "레벨이 너무 빨리 오른다"},
        "doc": """# {game}: 성장 목표

`data/levels.csv`에는 각 레벨에서 다음 레벨로 오르는 데 필요한 경험치가 있습니다. 최대 레벨은 {max_level}입니다. `data/xp_sources.json`에는 평균적인 플레이어가 1시간에 얻는 경험치(1레벨일 때의 획득량과, 레벨이 오를 때마다 곱하는 성장률)가 있습니다. `tools/balance_sim.py`가 주요 레벨마다 도달하는 데 걸리는 플레이 시간을 합산합니다.

주요 레벨까지 걸리는 시간은 범위 안에 있어야 합니다(양 끝 포함).

| 레벨 | 최소(시간) | 최대(시간) |
| --- | --- | --- |
{rows}

## 규칙

- 다음 레벨까지 필요한 경험치는 레벨이 오를수록 줄어들면 안 됩니다.
- 경험치 획득처는 콘텐츠 팀 담당이라 잠겨 있습니다. 레벨을 추가하거나 삭제하지 마세요.
"""},
}

# ---------------------------------------------------------------- loot
LOOT = {
    "en": {
        "request": "Since {patch} some chests in {game} no longer match the drop rates we publish. Please fix the weights in "
                   "data/chests.csv so every chest is within the published ranges in {doc}.",
        "pity": "The {chest} (`{chest_id}`) has a pity rule (`data/drop_rules.json`): a legendary is guaranteed by the {n}th "
                "open at the latest. Its legendary rate counts the guarantee: one legendary per expected number of opens until "
                "the first one. ",
        "doc": """# {game}: published drop rates

Each chest picks one rarity per open, with chance proportional to its weight in `data/chests.csv`. {pity}`tools/balance_sim.py`
computes the rate of every chest and rarity in percent per open.

We publish these ranges in the store. Every rate must be inside its range, ends included:

| Chest | Rarity | Lowest (%) | Highest (%) |
| --- | --- | --- | --- |
{rows}

## What may change

Only the weights. The pity rules are published too and are locked. Do not add or remove chests or rarities.
"""},
    "zh": {
        "request": "{patch}之后，《{game}》里有些宝箱的掉率和我们公示的对不上了。请改一下 data/chests.csv 里的权重，让每个宝箱都落在 "
                   "{doc} 公示的区间内。",
        "pity": "{chest}（`{chest_id}`）有保底规则（`data/drop_rules.json`）：最迟第 {n} 次开启必出传说。它的传说掉率把保底算在内，"
                "等于开出第一个传说所需期望次数的倒数。",
        "doc": """# {game}：公示掉率

每开一次宝箱，按 `data/chests.csv` 里的权重按比例抽出一种稀有度。{pity}`tools/balance_sim.py` 会算出每个宝箱每种稀有度每次开启的掉率（百分比）。

商店里公示的就是下面这些区间，每个掉率都必须落在区间内，含两端：

| 宝箱 | 稀有度 | 最低（%） | 最高（%） |
| --- | --- | --- | --- |
{rows}

## 可以改什么

只改权重。保底规则同样已经公示，已经锁定。不要增删宝箱或稀有度。
"""},
    "fr": {
        "request": "Depuis {patch}, certains coffres dans {game} ne correspondent plus aux taux de drop que nous publions. Corrige "
                   "les poids dans data/chests.csv pour que chaque coffre respecte les fourchettes publiées dans {doc}.",
        "pity": "Le {chest} (`{chest_id}`) a une règle de garantie (`data/drop_rules.json`) : un objet légendaire tombe au plus "
                "tard à la {n}e ouverture. Son taux légendaire tient compte de cette garantie : c'est l'inverse du nombre moyen "
                "d'ouvertures jusqu'au premier légendaire. ",
        "doc": """# {game} : taux de drop publiés

Chaque coffre tire une rareté par ouverture, avec une probabilité proportionnelle à son poids dans `data/chests.csv`.
{pity}`tools/balance_sim.py` calcule le taux de chaque coffre et de chaque rareté, en pourcentage par ouverture.

Nous publions ces fourchettes dans la boutique. Chaque taux doit rester dans sa fourchette, bornes comprises :

| Coffre | Rareté | Minimum (%) | Maximum (%) |
| --- | --- | --- | --- |
{rows}

## Ce qui peut changer

Uniquement les poids. Les règles de garantie sont publiées elles aussi et sont verrouillées. N'ajoutez ni ne supprimez
aucun coffre ni aucune rareté.
"""},
    "ru": {
        "request": "После {patch} часть сундуков в игре «{game}» перестала соответствовать шансам, которые мы публикуем. Исправь веса "
                   "в data/chests.csv, чтобы каждый сундук укладывался в опубликованные диапазоны из {doc}.",
        "pity": "У сундука «{chest}» (`{chest_id}`) есть гарант (`data/drop_rules.json`): легендарный предмет выпадает не позже "
                "{n}-го открытия. Шанс легендарки для него учитывает гарант: это единица, делённая на ожидаемое число открытий "
                "до первой легендарки. ",
        "doc": """# {game}: опубликованные шансы выпадения

При каждом открытии сундук выбирает одну редкость с вероятностью, пропорциональной её весу в `data/chests.csv`.
{pity}`tools/balance_sim.py` считает шанс каждой редкости для каждого сундука в процентах за открытие.

Эти диапазоны мы публикуем в магазине. Каждый шанс должен попадать в свой диапазон, границы включительно:

| Сундук | Редкость | Минимум (%) | Максимум (%) |
| --- | --- | --- | --- |
{rows}

## Что можно менять

Только веса. Правила гаранта тоже опубликованы и заблокированы. Не добавляйте и не удаляйте сундуки и редкости.
"""},
    "ar": {
        "request": "منذ {patch} لم تعد بعض الصناديق في «{game}» تطابق نسب الإسقاط التي ننشرها. أصلِح الأوزان في data/chests.csv "
                   "بحيث يقع كل صندوق ضمن النطاقات المنشورة في {doc}.",
        "pity": "لـ«{chest}» (`{chest_id}`) قاعدة ضمان (`data/drop_rules.json`): يسقط عنصر أسطوري في الفتح رقم {n} على الأكثر. "
                "ونسبة الأسطوري فيه تحتسب هذا الضمان، فهي مقلوب العدد المتوقع من مرات الفتح حتى أول عنصر أسطوري. ",
        "doc": """# {game}: نسب الإسقاط المعلنة

في كل فتح يختار الصندوق ندرة واحدة باحتمال يتناسب مع وزنها في `data/chests.csv`. {pity}يحسب `tools/balance_sim.py` نسبة كل ندرة في كل صندوق كنسبة مئوية لكل فتح.

ننشر هذه النطاقات في المتجر. يجب أن تقع كل نسبة ضمن نطاقها، شاملًا الحدّين:

| الصندوق | الندرة | الأدنى (%) | الأعلى (%) |
| --- | --- | --- | --- |
{rows}

## ما يمكن تغييره

الأوزان فقط. قواعد الضمان منشورة أيضًا وهي مقفلة. لا تُضف صناديق أو درجات ندرة ولا تحذفها.
"""},
    "ja": {
        "request": "{patch}のアップデート以降、『{game}』の一部の宝箱が公表している排出率と合わなくなっています。data/chests.csv の"
                   "重みを修正して、すべての宝箱が {doc} の公表範囲に収まるようにしてください。",
        "pity": "{chest}（`{chest_id}`）には天井があります（`data/drop_rules.json`）。レジェンダリーは遅くとも{n}回目の開封で"
                "必ず出ます。この宝箱のレジェンダリー排出率は天井込みで、最初のレジェンダリーが出るまでの期待開封回数の逆数です。",
        "doc": """# {game}：公表している排出率

宝箱は開けるたびに、`data/chests.csv` の重みに比例した確率でレアリティを1つ選びます。{pity}`tools/balance_sim.py` が宝箱ごと・レアリティごとの1回あたりの排出率（％）を計算します。

ショップではこの範囲を公表しています。各排出率は範囲内に収めてください（両端を含む）。

| 宝箱 | レアリティ | 下限（％） | 上限（％） |
| --- | --- | --- | --- |
{rows}

## 変更してよい項目

重みだけです。天井のルールも公表済みのためロックされています。宝箱やレアリティの追加・削除はしないでください。
"""},
    "ko": {
        "request": "{patch} 이후로 {game}의 일부 상자가 공지한 획득 확률과 맞지 않습니다. data/chests.csv의 가중치를 고쳐서 모든 "
                   "상자가 {doc}에 공지된 범위 안에 들어오게 해 주세요.",
        "pity": "{chest}(`{chest_id}`)에는 천장이 있습니다(`data/drop_rules.json`). 전설 등급은 늦어도 {n}번째 개봉에서 반드시 "
                "나옵니다. 이 상자의 전설 확률은 천장을 포함한 값으로, 첫 전설이 나올 때까지의 기대 개봉 횟수의 역수입니다. ",
        "doc": """# {game}: 공지된 획득 확률

상자는 열 때마다 `data/chests.csv`의 가중치에 비례하는 확률로 등급 하나를 고릅니다. {pity}`tools/balance_sim.py`가 상자별·등급별 1회당 획득 확률(%)을 계산합니다.

상점에 이 범위를 공지하고 있습니다. 모든 확률은 범위 안에 있어야 합니다(양 끝 포함).

| 상자 | 등급 | 최소(%) | 최대(%) |
| --- | --- | --- | --- |
{rows}

## 바꿔도 되는 것

가중치만 바꿀 수 있습니다. 천장 규칙도 공지되어 있어 잠겨 있습니다. 상자나 등급을 추가하거나 삭제하지 마세요.
"""},
}

# ---------------------------------------------------------------- waves
WAVES = {
    "en": {
        "request": "Playtesters say some waves in {game} are {feel} since {patch}. Please retune enemy HP in data/waves.csv so "
                   "every wave's pressure is inside the band in {doc}.",
        "feel": {"hard": "too hard", "easy": "too easy", "uneven": "uneven"},
        "doc": """# {game}: wave design

`data/waves.csv` lists the enemy groups of every wave; `data/defense.json` gives the path length and the tower damage
per second an average player has at each wave. The pressure of a wave is, summed over its enemy groups,
count x HP divided by (tower damage per second x the seconds the group needs to walk the path).
`tools/balance_sim.py` computes it for every wave.

Every wave's pressure must be inside the band of its segment, ends included:

| Segment | Waves | Lowest | Highest |
| --- | --- | --- | --- |
{rows}

## What may change

Enemy HP. Enemy counts and speeds are part of the level design and are locked, and so is `data/defense.json`. Do not
add or remove waves or enemy groups.
"""},
    "zh": {
        "request": "试玩玩家反馈{patch}之后，《{game}》里有些波次{feel}。请调整 data/waves.csv 里的敌人生命值，让每一波的压力都落在 "
                   "{doc} 的区间内。",
        "feel": {"hard": "太难了", "easy": "太简单了", "uneven": "难度忽高忽低"},
        "doc": """# {game}：波次设计

`data/waves.csv` 列出每一波的敌人组；`data/defense.json` 给出路径长度，以及普通玩家在每一波拥有的塔的每秒伤害。一波的压力是对它的每个敌人组求和：数量 × 生命值，除以（塔的每秒伤害 × 该组走完路径所需的秒数）。`tools/balance_sim.py` 会算出每一波的压力。

每一波的压力都必须落在所属阶段的区间内，含两端：

| 阶段 | 波次 | 最低 | 最高 |
| --- | --- | --- | --- |
{rows}

## 可以改什么

敌人生命值。敌人数量和速度属于关卡设计，已经锁定，`data/defense.json` 也已锁定。不要增删波次或敌人组。
"""},
    "fr": {
        "request": "D'après les testeurs, certaines vagues dans {game} sont {feel} depuis {patch}. Peux-tu ajuster les PV des "
                   "ennemis dans data/waves.csv pour que la pression de chaque vague reste dans la fourchette de {doc} ?",
        "feel": {"hard": "trop difficiles", "easy": "trop faciles", "uneven": "inégales"},
        "doc": """# {game} : conception des vagues

`data/waves.csv` liste les groupes d'ennemis de chaque vague ; `data/defense.json` donne la longueur du chemin et les
dégâts par seconde des tours d'un joueur moyen à chaque vague. La pression d'une vague est la somme, sur ses groupes
d'ennemis, de nombre × PV divisé par (dégâts par seconde des tours × secondes nécessaires au groupe pour parcourir le
chemin). `tools/balance_sim.py` la calcule pour chaque vague.

La pression de chaque vague doit rester dans la fourchette de sa phase, bornes comprises :

| Phase | Vagues | Minimum | Maximum |
| --- | --- | --- | --- |
{rows}

## Ce qui peut changer

Les PV des ennemis. Le nombre et la vitesse des ennemis font partie du level design et sont verrouillés, tout comme
`data/defense.json`. N'ajoutez ni ne supprimez aucune vague ni aucun groupe d'ennemis.
"""},
    "ru": {
        "request": "Плейтестеры говорят, что после {patch} некоторые волны в игре «{game}» {feel}. Подкрути HP врагов в "
                   "data/waves.csv, чтобы давление каждой волны попадало в диапазон из {doc}.",
        "feel": {"hard": "стали слишком сложными", "easy": "стали слишком лёгкими", "uneven": "скачут по сложности"},
        "doc": """# {game}: дизайн волн

`data/waves.csv` перечисляет группы врагов каждой волны; `data/defense.json` задаёт длину пути и урон в секунду башен
среднего игрока на каждой волне. Давление волны — это сумма по её группам врагов: количество × HP, делённое на
(урон башен в секунду × время в секундах, за которое группа проходит путь). `tools/balance_sim.py` считает его для
каждой волны.

Давление каждой волны должно попадать в диапазон её этапа, границы включительно:

| Этап | Волны | Минимум | Максимум |
| --- | --- | --- | --- |
{rows}

## Что можно менять

HP врагов. Количество и скорость врагов — часть дизайна уровня, они заблокированы, как и `data/defense.json`. Не
добавляйте и не удаляйте волны и группы врагов.
"""},
    "ar": {
        "request": "يقول المختبِرون إن بعض الموجات في «{game}» أصبحت {feel} منذ {patch}. أرجو ضبط نقاط صحة الأعداء في "
                   "data/waves.csv بحيث يقع ضغط كل موجة ضمن النطاق في {doc}.",
        "feel": {"hard": "صعبة جدًا", "easy": "سهلة جدًا", "uneven": "متفاوتة الصعوبة"},
        "doc": """# {game}: تصميم الموجات

يسرد `data/waves.csv` مجموعات الأعداء في كل موجة، ويحدد `data/defense.json` طول المسار والضرر في الثانية لأبراج اللاعب العادي في كل موجة. ضغط الموجة هو مجموع ما يلي على مجموعات أعدائها: العدد × نقاط الصحة، مقسومًا على (ضرر الأبراج في الثانية × عدد الثواني التي تحتاجها المجموعة لقطع المسار). يحسبه `tools/balance_sim.py` لكل موجة.

يجب أن يقع ضغط كل موجة ضمن نطاق مرحلتها، شاملًا الحدّين:

| المرحلة | الموجات | الأدنى | الأعلى |
| --- | --- | --- | --- |
{rows}

## ما يمكن تغييره

نقاط صحة الأعداء. أعداد الأعداء وسرعاتهم جزء من تصميم المستوى وهي مقفلة، وكذلك `data/defense.json`. لا تُضف موجات أو مجموعات أعداء ولا تحذفها.
"""},
    "ja": {
        "request": "{patch}のアップデート以降、『{game}』の一部のウェーブが{feel}とテストプレイヤーから報告がありました。"
                   "data/waves.csv の敵の HP を調整して、各ウェーブの圧力が {doc} の範囲に収まるようにしていただけますか。",
        "feel": {"hard": "難しすぎる", "easy": "簡単すぎる", "uneven": "難易度にムラがある"},
        "doc": """# {game}：ウェーブ設計

`data/waves.csv` には各ウェーブの敵グループ、`data/defense.json` には経路の長さと、各ウェーブ時点で平均的なプレイヤーが持つタワーの秒間ダメージが入っています。ウェーブの圧力は、敵グループごとの「数 × HP ÷（タワーの秒間ダメージ × そのグループが経路を歩き切る秒数）」の合計です。`tools/balance_sim.py` が全ウェーブの圧力を計算します。

各ウェーブの圧力は、そのフェーズの範囲内に収めてください（両端を含む）。

| フェーズ | ウェーブ | 下限 | 上限 |
| --- | --- | --- | --- |
{rows}

## 変更してよい項目

敵の HP です。敵の数と速度はレベルデザインの一部のためロックされています。`data/defense.json` もロックされています。ウェーブや敵グループの追加・削除はしないでください。
"""},
    "ko": {
        "request": "{patch} 이후로 {game}의 일부 웨이브가 {feel}는 테스터 의견이 있습니다. data/waves.csv의 적 체력을 조정해서 "
                   "모든 웨이브의 압력이 {doc}의 범위 안에 들어오게 해 주세요.",
        "feel": {"hard": "너무 어렵다", "easy": "너무 쉽다", "uneven": "난이도가 들쭉날쭉하다"},
        "doc": """# {game}: 웨이브 설계

`data/waves.csv`에는 웨이브마다 적 그룹이, `data/defense.json`에는 경로 길이와 각 웨이브 시점에 평균적인 플레이어가 가진 타워의 초당 피해량이 있습니다. 웨이브 압력은 적 그룹마다 '수 × 체력 ÷ (타워 초당 피해량 × 그 그룹이 경로를 다 걷는 데 걸리는 초)'를 구해 모두 더한 값입니다. `tools/balance_sim.py`가 모든 웨이브의 압력을 계산합니다.

각 웨이브의 압력은 해당 구간의 범위 안에 있어야 합니다(양 끝 포함).

| 구간 | 웨이브 | 최소 | 최대 |
| --- | --- | --- | --- |
{rows}

## 바꿔도 되는 것

적 체력입니다. 적의 수와 속도는 레벨 디자인의 일부라 잠겨 있고, `data/defense.json`도 잠겨 있습니다. 웨이브나 적 그룹을 추가하거나 삭제하지 마세요.
"""},
}
