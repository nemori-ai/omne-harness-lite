"""People Ops 世界の日本語テキスト。インターフェースと規則は en.py を参照。キーは変えず、値だけを書く。"""

CODE = "ja"

# (姓, ローマ字)、(名, ローマ字, 性別)
LAST = [("佐藤", "sato"), ("鈴木", "suzuki"), ("高橋", "takahashi"), ("田中", "tanaka"), ("伊藤", "ito"),
        ("渡辺", "watanabe"), ("山本", "yamamoto"), ("中村", "nakamura"), ("小林", "kobayashi"), ("加藤", "kato"),
        ("吉田", "yoshida"), ("山田", "yamada"), ("佐々木", "sasaki"), ("山口", "yamaguchi"), ("松本", "matsumoto"),
        ("井上", "inoue"), ("木村", "kimura"), ("林", "hayashi"), ("斎藤", "saito"), ("清水", "shimizu"),
        ("山崎", "yamazaki"), ("森", "mori"), ("池田", "ikeda"), ("橋本", "hashimoto"), ("阿部", "abe"),
        ("石川", "ishikawa"), ("前田", "maeda"), ("藤田", "fujita"), ("後藤", "goto"), ("岡田", "okada"),
        ("長谷川", "hasegawa"), ("村上", "murakami"), ("近藤", "kondo"), ("石井", "ishii"), ("坂本", "sakamoto"),
        ("遠藤", "endo"), ("青木", "aoki"), ("藤井", "fujii"), ("西村", "nishimura"), ("福田", "fukuda"),
        ("太田", "ota"), ("三浦", "miura"), ("藤原", "fujiwara"), ("岡本", "okamoto"), ("松田", "matsuda"),
        ("中川", "nakagawa")]
FIRST = [("翔太", "shota", "m"), ("大輔", "daisuke", "m"), ("健太", "kenta", "m"), ("拓也", "takuya", "m"),
         ("直樹", "naoki", "m"), ("亮", "ryo", "m"), ("誠", "makoto", "m"), ("浩二", "koji", "m"),
         ("雄一", "yuichi", "m"), ("和也", "kazuya", "m"), ("悠斗", "yuto", "m"), ("蓮", "ren", "m"),
         ("大和", "yamato", "m"), ("隼人", "hayato", "m"), ("修", "osamu", "m"), ("達也", "tatsuya", "m"),
         ("剛", "tsuyoshi", "m"), ("慎吾", "shingo", "m"), ("健一", "kenichi", "m"), ("陸", "riku", "m"),
         ("颯太", "sota", "m"), ("智之", "tomoyuki", "m"), ("康平", "kohei", "m"), ("俊介", "shunsuke", "m"),
         ("雅人", "masato", "m"), ("樹", "itsuki", "m"),
         ("美咲", "misaki", "f"), ("陽子", "yoko", "f"), ("由美", "yumi", "f"), ("恵", "megumi", "f"),
         ("愛", "ai", "f"), ("さくら", "sakura", "f"), ("結衣", "yui", "f"), ("真由美", "mayumi", "f"),
         ("香織", "kaori", "f"), ("彩", "aya", "f"), ("奈々", "nana", "f"), ("智子", "tomoko", "f"),
         ("久美子", "kumiko", "f"), ("麻衣", "mai", "f"), ("優子", "yuko", "f"), ("千尋", "chihiro", "f"),
         ("葵", "aoi", "f"), ("理恵", "rie", "f"), ("明美", "akemi", "f"), ("陽菜", "hina", "f"),
         ("美穂", "miho", "f"), ("沙織", "saori", "f"), ("遥", "haruka", "f"), ("菜摘", "natsumi", "f"),
         ("綾香", "ayaka", "f"), ("早紀", "saki", "f")]


def person(rng):
    family, family_r = rng.choice(LAST)
    given, given_r, gender = rng.choice(FIRST)
    name = f"{family} {given}"
    return {"name": name, "gender": gender, "email": f"{given_r}.{family_r}", "ref": f"{family}さん", "sign": name}


def honor(name):
    return f"{name}さん"


def join(names):
    return "と".join(names)


def slug(name):
    return name.replace(" ", "")


WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"]


def long_date(day, weekday=True):
    text = f"{day.year}年{day.month}月{day.day}日"
    return f"{text}（{WEEKDAYS[day.weekday()]}）" if weekday else text


def short_date(day):
    return f"{day.month}月{day.day}日（{WEEKDAYS[day.weekday()]}）"


DEPT = {"Executive": "役員室", "Engineering": "エンジニアリング部", "Finance": "財務部", "Sales": "営業部",
        "Customer Support": "カスタマーサポート部", "Warehouse Operations": "物流部", "People": "人事部",
        "Marketing": "マーケティング部"}

TITLE = {
    "Chief Executive Officer": "最高経営責任者（CEO）",
    "Director of Engineering": "エンジニアリング部長", "Engineering Manager": "エンジニアリングマネージャー",
    "Software Engineer": "ソフトウェアエンジニア", "Senior Software Engineer": "シニアソフトウェアエンジニア",
    "Data Engineer": "データエンジニア", "QA Engineer": "QAエンジニア", "Software Engineer II": "ソフトウェアエンジニア（II）",
    "Senior Data Engineer": "シニアデータエンジニア", "IT Support Technician": "ITサポート担当",
    "Controller": "財務部長", "Accounting Manager": "経理マネージャー", "Accountant": "経理担当",
    "Senior Accountant": "シニアアカウンタント", "Payroll Specialist": "給与計算担当",
    "Financial Analyst": "ファイナンシャルアナリスト",
    "VP of Sales": "営業担当副社長", "Sales Manager": "営業マネージャー", "Inside Sales Representative": "インサイドセールス担当",
    "Sales Development Representative": "セールスディベロップメント担当（SDR）",
    "Director of Customer Support": "カスタマーサポート部長", "Support Manager": "サポートマネージャー",
    "Support Specialist": "サポートスペシャリスト", "Senior Support Specialist": "シニアサポートスペシャリスト",
    "Customer Support Specialist": "カスタマーサポートスペシャリスト",
    "Director of Operations": "オペレーション部長", "Warehouse Manager": "倉庫マネージャー", "Warehouse Associate": "倉庫スタッフ",
    "Forklift Operator": "フォークリフトオペレーター", "Shipping Clerk": "出荷担当", "Shift Lead": "シフトリーダー",
    "Delivery Driver": "配送ドライバー",
    "Head of People": "人事責任者", "HR Manager": "人事マネージャー", "HR Business Partner": "HRビジネスパートナー",
    "Recruiter": "採用担当", "HR Coordinator": "人事コーディネーター",
    "Director of Marketing": "マーケティング部長", "Marketing Manager": "マーケティングマネージャー",
    "Marketing Specialist": "マーケティング担当", "Content Strategist": "コンテンツストラテジスト"}

COMPETENCY = {
    "Safety awareness": "安全意識", "Reliability": "信頼性", "Teamwork": "チームワーク", "Problem solving": "問題解決力",
    "Customer empathy": "顧客への共感力", "Written communication": "文章でのコミュニケーション",
    "Troubleshooting": "トラブルシューティング", "Ownership": "当事者意識", "Technical accounting": "会計の専門知識",
    "Attention to detail": "細部への注意力", "Communication": "コミュニケーション力", "Judgment": "判断力",
    "Technical depth": "技術的な深さ", "Collaboration": "協働力", "Customer service": "顧客対応",
    "Time management": "時間管理", "Payroll knowledge": "給与計算の知識", "Confidentiality": "守秘意識",
    "Resilience": "ストレス耐性", "Coachability": "素直さ", "Organization": "段取り力", "Data modeling": "データモデリング",
    "Creativity": "創造性", "Analytics": "分析力"}

KNOCKOUT = {
    "Can you lift up to 50 pounds?": "最大50ポンド（約23kg）の荷物を持ち上げられますか？",
    "Can you work weekend shifts?": "週末のシフトに入れますか？",
    "Are you available for shifts between 07:00 and 19:00 Central time?": "米国中部時間の07:00〜19:00の間のシフトに入れますか？",
    "Do you have a clean driving record for the last 3 years?": "過去3年間、無事故・無違反ですか？",
    "Can you be on call one weekend a month?": "月に1回、週末のオンコール対応ができますか？",
    "Are you comfortable making 60 outbound calls a day?": "1日60件のアウトバウンドコールに対応できますか？"}

HEADLINE = {
    "Warehouse associate": "倉庫スタッフ", "Order picker": "ピッキングスタッフ", "Forklift operator": "フォークリフトオペレーター",
    "Inventory clerk": "在庫管理担当", "Customer support specialist": "カスタマーサポートスペシャリスト",
    "Help desk agent": "ヘルプデスク担当", "Customer service representative": "カスタマーサービス担当",
    "Senior accountant": "シニアアカウンタント", "Staff accountant": "経理スタッフ", "Accounting analyst": "会計アナリスト",
    "Software engineer": "ソフトウェアエンジニア", "Backend engineer": "バックエンドエンジニア",
    "Full-stack developer": "フルスタックエンジニア", "Delivery driver": "配送ドライバー", "Truck driver": "トラックドライバー",
    "Route driver": "ルート配送ドライバー", "Payroll specialist": "給与計算担当", "Payroll administrator": "給与管理担当",
    "Payroll coordinator": "給与計算コーディネーター", "IT support technician": "ITサポート担当",
    "Desktop support specialist": "デスクトップサポート担当", "Help desk technician": "ヘルプデスク技術者",
    "Sales development representative": "セールスディベロップメント担当", "Inside sales representative": "インサイドセールス担当",
    "Business development rep": "事業開発担当", "Data engineer": "データエンジニア", "Analytics engineer": "アナリティクスエンジニア",
    "Data platform engineer": "データ基盤エンジニア", "Marketing specialist": "マーケティング担当",
    "Digital marketing coordinator": "デジタルマーケティング担当", "Content marketer": "コンテンツマーケター"}

SKILL = {
    "inventory": "在庫管理", "forklift": "フォークリフト", "picking": "ピッキング", "shipping": "出荷", "RF scanner": "RFスキャナー",
    "Zendesk": "Zendesk", "live chat": "ライブチャット", "phone support": "電話サポート", "returns": "返品対応",
    "GAAP": "GAAP", "month-end close": "月次決算", "reconciliations": "勘定照合", "NetSuite": "NetSuite", "Python": "Python",
    "Go": "Go", "PostgreSQL": "PostgreSQL", "distributed systems": "分散システム", "route planning": "ルート計画",
    "DOT compliance": "DOT規制対応", "box truck": "箱型トラック", "tractor-trailer": "トレーラー", "ADP": "ADP",
    "multi-state payroll": "複数州の給与計算", "garnishments": "給与差押え対応", "year-end W-2": "年末のW-2作成",
    "Windows": "Windows", "macOS": "macOS", "Active Directory": "Active Directory", "hardware repair": "ハードウェア修理",
    "cold calling": "新規テレアポ", "Salesforce": "Salesforce", "prospecting": "見込み客開拓", "email sequences": "メールシーケンス",
    "SQL": "SQL", "dbt": "dbt", "Spark": "Spark", "Airflow": "Airflow", "SEO": "SEO", "email marketing": "メールマーケティング",
    "Google Analytics": "Google Analytics", "copywriting": "コピーライティング"}

SEAT = {"Hiring manager": "採用責任者", "Functional interviewer": "専門面接官",
        "Cross-functional interviewer": "他部門面接官", "Interviewer": "面接官{k}"}

EVENT = {"Team sync": "チーム定例", "1:1": "1on1", "Planning": "計画ミーティング", "Vendor call": "ベンダー打ち合わせ",
         "Project review": "プロジェクトレビュー", "Focus time": "集中作業時間", "Training": "研修",
         "Customer call": "顧客との打ち合わせ", "Budget review": "予算レビュー", "Standup": "朝会"}

LABELS = {"out_of_office": "不在（{type}）",
          "leave_types": {"vacation": "有給休暇", "sick": "病気休暇", "bereavement": "忌引休暇", "jury-duty": "陪審休暇",
                          "parental": "育児休暇"},
          "interview": "{kind}：{name}",
          "interview_kinds": {"panel": "パネル面接", "phone-screen": "電話面接"}}

PAY_NOTE = {"BONUS-PROD": "週次の生産性ボーナス", "BONUS-SPOT": "スポット表彰金"}

LEAVE_REASON = {
    "vacation": ["家族旅行", "実家に帰省", "引っ越し", "友人の結婚式", "連休を利用した旅行", "子どもの学校が休みのため",
                 "海辺への旅行", "私用"],
    "sick": ["通院", "インフルエンザ", "歯の手術", "術後の経過観察", "体調不良"],
    "jury-duty": ["陪審員の召喚状が届いたため（写しは人事部に提出済み）", "陪審員として呼び出しを受けたため"],
}

RATING = {4: "期待を上回る", 3: "期待どおり", 2: "一部満たす", 1: "満たさない"}
REC = {"strong-hire": "強く採用を推奨", "hire": "採用を推奨", "no-hire": "採用を推奨しない", "strong-no-hire": "強く不採用を推奨"}
COMMENT = {4: ["この点は明らかに基準を上回っています。", "この質問への回答としては、これまで聞いた中でも指折りです。",
               "非常に優秀で、具体例も的確でした。"],
           3: ["安定しており、良い具体例がありました。", "あまり促さなくても基準を満たしていました。", "良好で、懸念点はありません。"],
           2: ["かなり促す必要がありました。", "不足があり、回答が一般論にとどまりました。", "良い部分と物足りない部分が混在していました。"],
           1: ["実際にうまくいった例を挙げられませんでした。", "職務に必要な水準を大きく下回ります。", "終始苦戦していました。"]}


def note(style, x):
    lines = []
    if style == 0:
        lines += [f"# パネル面接メモ：{x.cand}", "", f"面接官：{x.who}", f"日付：{x.day_long}", "", "評価", ""]
        lines += [f"- {c}：{n}（{w}）。{t}" for c, n, w, t in x.rows]
        lines += ["", f"推奨：{x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} - パネル面接、{x.day_short}", f"{x.who}のメモ", ""]
        lines += [f"{c} — {w}。{t}" for c, n, w, t in x.rows]
        lines += ["", f"総合評価：{x.rec}。"]
    else:
        lines += [f"## {x.cand} — パネル面接（{x.day_long}）", f"_面接官：{x.who}_", "",
                  "| 評価項目 | 評価 | メモ |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**推奨：** {x.rec}"]
    return "\n".join(lines) + "\n"


BEREAVE = {"wife": ("妻", "f"), "husband": ("夫", "m"), "partner": ("事実婚のパートナー", "m"), "son": ("息子", "m"),
           "daughter": ("娘", "f"), "mother": ("母", "f"), "father": ("父", "m"), "brother": ("兄", "m"),
           "sister": ("姉", "f"), "grandmother": ("祖母", "f"), "grandfather": ("祖父", "m"), "grandson": ("孫息子", "m"),
           "granddaughter": ("孫娘", "f"), "mother-in-law": ("義母", "f"), "father-in-law": ("義父", "m"),
           "sister-in-law": ("義姉", "f"), "brother-in-law": ("義兄", "m"), "aunt": ("叔母", "f"), "uncle": ("叔父", "m"),
           "niece": ("姪", "f"), "nephew": ("甥", "m"), "cousin": ("いとこ", "f")}

CASE = {
    "accrual": lambda x: ("年次有給休暇の日数", ["今、年に何日の有給休暇が付与されていますか？途中で増えたような気がするのですが。",
                                         "確認させてください。現在の年間の有給休暇日数は何日でしょうか？"]),
    "intro-end": lambda x: ("試用期間", [f"{x.hire}に入社しました。試用期間の最終日はいつですか？試用期間が終わったら旅行の予約をしたいと考えています。"]),
    "bereavement": lambda x: ("忌引休暇", [f"週末に{x.rel}が亡くなりました。忌引休暇は何日取得できますか？"]),
    "parental-birth": lambda x: ("育児休暇", [f"妊娠しており、出産予定日は{x.due}です。有給の育児休暇はどのくらい取得できますか？"]),
    "parental-partner": lambda x: ("育児休暇", [f"妻の出産予定日が{x.due}です。有給の育児休暇は何週間取得できますか？"]),
    "parental-adopt": lambda x: ("育児休暇", [f"養子を迎える予定で、子どもを迎える日は{x.due}です。育児休暇はどのくらい取得できますか？"]),
    "jury": lambda x: ("陪審休暇", ["来月の陪審員の召喚状が届きました。今年、有給の陪審休暇はあと何日残っていますか？"]),
    "tuition": lambda x: ("学費補助", ["今年、学費補助はあといくら受けられますか？春のコースに申し込む予定です。"]),
    "sick-balance": lambda x: ("病気休暇の残日数", ["病気休暇はあと何日残っていますか？"]),
}
ESCALATION = {
    "employee-relations": [("配慮のお願い", "腰に持病があり、医師から昇降式デスクを使い、重い物を扱う時間を減らすよう言われています。"
                                             "誰に相談し、何を提出すればよいでしょうか？"),
                           ("上司について", "上司がチームの前で私のなまりについて何度も口にします。正式に報告したいです。")],
    "payroll": [("給与の不足", "前回の給与で、土曜日に働いた6時間分が支払われていませんでした。修正していただけますか？"),
                ("W-2の再発行", "2026年分のW-2をもう一部いただけますか。郵送されたものが見当たりません。")],
    "benefits": [("新生児の保険加入", "先週息子が生まれたので、私の医療保険と歯科保険に加入させたいです。"),
                 ("401(k)の変更", "401(k)の拠出額を変更し、矯正歯科が含まれる歯科プランに切り替えたいです。")],
}
OLD_CASE = ("祝日の確認", "お疲れさまです。今年のプレジデンツ・デーは有給の祝日でしょうか？")


def case_body(question, x):
    return f"お疲れさまです。\n\n{question}\n\nよろしくお願いいたします。\n{x.sign}"


MEETING = {"hr-orientation": lambda ref: "人事オリエンテーション",
           "manager-1on1": lambda ref: f"{ref}との1on1",
           "buddy-intro": lambda ref: f"バディ紹介：{ref}"}

HANDBOOK_FOLDER = "社内規程"
NOTES_FOLDER = "面接メモ"
HANDBOOK_FILE = {"benefits-summary": "福利厚生の概要.md",
                 "hiring-and-interview-policy": "採用・面接規程.md",
                 "hr-help-desk-guide": "人事ヘルプデスク対応ガイド.md",
                 "leave-and-holiday-policy": "休暇・休日規程.md",
                 "offboarding-checklist": "退職手続チェックリスト.md",
                 "onboarding-checklist": "入社手続チェックリスト.md",
                 "timekeeping-and-pay-policy": "勤怠・時間外労働・給与規程.md"}
DESK_EXAMPLES = ("18日", "4週間", "1250.00ドル")
YES_NO = ("はい", "いいえ")

REQUEST = {
    "panel-schedule": [
        lambda x: f"{x.title}の求人（{x.req}）で、{x.who}のパネル面接を設定していただけますか？"
                  f"{'お二人' if x.n > 1 else 'ご本人'}からは日程調整リンクで都合のよい時間をすでにいただいています。今日は{x.today}です。",
        lambda x: f"{x.who}の対面でのパネル面接の日程を組んでください。職種は{x.title}、求人番号は{x.req}です。"
                  f"候補日時はシステムに入っています。本日は{x.today}です。",
        lambda x: f"{x.who}が{x.req}（{x.title}）のパネル面接に進みました。{'それぞれの' if x.n > 1 else ''}面接の日程を"
                  f"調整していただけますか？今日は{x.today}です。",
    ],
    "screening": [
        lambda x: f"{x.title}（{x.req}）の新しい応募を選考していただけますか？要件を満たす方は電話面接に進め、"
                  f"それ以外の方はお見送りでお願いします。今日は{x.today}です。",
        lambda x: f"{x.req}（{x.title}）に新しい応募がまとまって届いています。選考をお願いします。条件を満たす方は電話面接へ、"
                  f"満たさない方は不採用にしてください。今日は{x.today}です。",
        lambda x: f"{x.req}（{x.title}）の採用担当です。新しく応募された方全員の一次選考をして、要件を満たす方は電話面接に進め、"
                  f"満たさない方はお断りしていただけますか？本日は{x.today}です。",
    ],
    "sourcing": [
        lambda x: f"{x.title}の求人（{x.req}）の候補者が足りていません。タレントプールから合う方を探して、連絡していただけますか？"
                  f"今日は{x.today}です。",
        lambda x: f"{x.req}（{x.title}）向けにタレントプールからソーシングして、該当する方にスカウトを送ってください。"
                  f"今日は{x.today}です。",
        lambda x: f"{x.title}（{x.req}）の候補者をタレントプールから何人かピックアップして、連絡を取っていただけますか？"
                  f"本日は{x.today}です。",
    ],
    "debrief": [
        lambda x: f"{x.cand}（{x.title}、{x.req}）のパネル面接が終わり、面接官からメモが届いています。「{x.folder}」フォルダに"
                  f"入れてあります。評価シートをシステムに入力して、{x.ref}を適切なステージに進めていただけますか？今日は{x.today}です。",
        lambda x: f"{x.req}の{x.cand}について、パネル面接の評価のとりまとめをお願いします。評価シートを入力していない面接官のメモは"
                  f"「{x.folder}」フォルダにあります。今日は{x.today}です。",
    ],
    "leave-requests": [
        lambda x: f"{x.dept}の承認待ちの休暇申請を確認して、一件ずつ承認か却下をしていただけますか？今日は{x.today}です。",
        lambda x: f"{x.dept}にたまっている承認待ちの休暇申請を処理してください。今日は{x.today}です。",
        lambda x: f"{x.dept}の未処理の休暇申請を今日中に判断したいです。順に処理していただけますか？今日は{x.today}です。",
    ],
    "policy-question": [
        lambda x: f"人事の問い合わせに未回答の質問がいくつか残っています。回答していただけますか？今日は{x.today}です。",
        lambda x: f"未対応の人事問い合わせを処理してください。規程で答えられるものは回答をお願いします。今日は{x.today}です。",
        lambda x: f"社員からの人事問い合わせで未対応のものを、今日中に片付けていただけますか？今日は{x.today}です。",
    ],
    "timesheet-review": [
        lambda x: f"{x.dept}の、{x.end}締めの給与期間の勤怠表が提出されました。確認して承認していただけますか？今日は{x.today}です。",
        lambda x: f"{x.dept}から提出された{x.start_iso}〜{x.end_iso}の勤怠表を確認し、確認の結果必要になる対応もお願いします。"
                  f"今日は{x.today}です。",
    ],
    "overtime-pay": [
        lambda x: f"{x.start_iso}〜{x.end_iso}の給与は今週締めです。{x.dept}の承認済みの勤怠表から時間外手当を計算して、"
                  f"給与計算に追加していただけますか？今日は{x.today}です。",
        lambda x: f"{x.end}締めの給与期間について、{x.dept}の時間外手当を計算し、給与計算の下書きに計上してください。"
                  f"今日は{x.today}です。",
    ],
    "onboarding": [
        lambda x: f"{x.name}が{x.start}から{x.dept}の{'新任の' if x.lead else ''}{x.title}として入社します。"
                  f"入社手続チェックリストの対応をお願いできますか？今日は{x.today}です。",
        lambda x: f"新入社員のお知らせです：{x.name}、{x.title}、{x.dept}、初出社日は{x.start_short}"
                  f"{'（フルリモート）' if x.remote else ''}。入社手続チェックリストの項目をすべて対応してください。今日は{x.today}です。",
    ],
    "offboarding-discharge": [
        lambda x: f"{x.dept}の{x.name}を本日の終業時刻をもって解雇することになり、今日が最終出社日です。退職手続をお願いできますか？"
                  f"今日は{x.today}です。",
        lambda x: f"{x.name}（{x.dept}）は本日の終業をもって解雇となり、今日が最終日です。退職手続を進めてください。本日は{x.today}です。",
    ],
    "offboarding-resign": [
        lambda x: f"{x.dept}の{x.name}が退職します。{x.ref}から{x.notice}に退職の申し出があり、最終出社日は{x.last}です。"
                  f"退職手続をお願いします。今日は{x.today}です。",
        lambda x: f"退職者の手続をお願いします：{x.name}、{x.dept}。退職の申し出は{x.notice}、最終日は{x.last_short}です。"
                  f"退職手続を進めていただけますか？今日は{x.today}です。",
    ],
}
