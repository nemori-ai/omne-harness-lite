"""Japanese texts of the counselling world (same names and shapes as locales/en.py).

The PHQ-9, GAD-7 and safety question wording here is a neutral paraphrase written for this world. It is not the
official Japanese translation of either questionnaire. Scoring depends only on the item number and the chosen
answer. Machine values (enum codes, severity bands, service values, rota weekdays) stay ASCII. Written by a model;
no native human reviewed the text.
"""

LANG = "ja"

# ---------------------------------------------------------------- people
# All given names and family names have two kanji, so a search for family+given (no space) cannot match another
# client's name as a substring.

FIRST = [("美咲", "misaki", "f"), ("陽菜", "hina", "f"), ("結衣", "yui", "f"), ("彩花", "ayaka", "f"),
         ("美穂", "miho", "f"), ("由美", "yumi", "f"), ("恵子", "keiko", "f"), ("直美", "naomi", "f"),
         ("真由", "mayu", "f"), ("千尋", "chihiro", "f"), ("沙織", "saori", "f"), ("優子", "yuko", "f"),
         ("麻衣", "mai", "f"), ("智子", "tomoko", "f"), ("久美", "kumi", "f"), ("香織", "kaori", "f"),
         ("奈々", "nana", "f"), ("里奈", "rina", "f"), ("愛子", "aiko", "f"), ("春香", "haruka", "f"),
         ("紗希", "saki", "f"), ("理恵", "rie", "f"),
         ("翔太", "shota", "m"), ("大輔", "daisuke", "m"), ("健一", "kenichi", "m"), ("拓海", "takumi", "m"),
         ("直樹", "naoki", "m"), ("浩二", "koji", "m"), ("陽斗", "haruto", "m"), ("悠真", "yuma", "m"),
         ("隆之", "takayuki", "m"), ("誠司", "seiji", "m"), ("和也", "kazuya", "m"), ("達也", "tatsuya", "m"),
         ("雄太", "yuta", "m"), ("亮介", "ryosuke", "m"), ("慎吾", "shingo", "m"), ("智也", "tomoya", "m"),
         ("康平", "kohei", "m"), ("俊介", "shunsuke", "m"), ("修平", "shuhei", "m"), ("一郎", "ichiro", "m"),
         ("正人", "masato", "m"), ("秀樹", "hideki", "m")]
LAST = [("佐藤", "sato"), ("鈴木", "suzuki"), ("高橋", "takahashi"), ("田中", "tanaka"), ("伊藤", "ito"),
        ("渡辺", "watanabe"), ("山本", "yamamoto"), ("中村", "nakamura"), ("小林", "kobayashi"), ("加藤", "kato"),
        ("吉田", "yoshida"), ("山田", "yamada"), ("山口", "yamaguchi"), ("松本", "matsumoto"), ("井上", "inoue"),
        ("木村", "kimura"), ("清水", "shimizu"), ("斎藤", "saito"), ("山崎", "yamazaki"), ("森田", "morita"),
        ("池田", "ikeda"), ("橋本", "hashimoto"), ("阿部", "abe"), ("石川", "ishikawa"), ("前田", "maeda"),
        ("藤田", "fujita"), ("小川", "ogawa"), ("岡田", "okada"), ("後藤", "goto"), ("村上", "murakami"),
        ("近藤", "kondo"), ("坂本", "sakamoto"), ("遠藤", "endo"), ("青木", "aoki"), ("西村", "nishimura"),
        ("福田", "fukuda"), ("太田", "ota"), ("三浦", "miura"), ("藤井", "fujii"), ("岡本", "okamoto"),
        ("松田", "matsuda"), ("中川", "nakagawa")]


def surname(entry, gender):
    return entry


def full_name(first, last):
    """Family name first, no space, as on Japanese forms and in running text."""
    return f"{last}{first}"


def phone(rng):
    return f"{rng.choice(['090', '080', '070'])}-{rng.randint(1000, 9999)}-{rng.randint(1000, 9999)}"


ROLES = ["臨床責任者（公認心理師）", "心理支援員", "心理支援員", "CBTセラピスト", "CBTセラピスト", "カウンセラー"]
CITIES = ["札幌", "仙台", "名古屋", "大阪", "福岡", "広島", "金沢", "新潟"]

# 服务区域：封闭的名单，搬家的去处（CITIES）全在名单之外
SERVICE_AREA = ['横浜市', '川崎市', '相模原市', '藤沢市', '鎌倉市']
SERVICE_AREA_TEXT = '当相談室の対象地域は次の市だけである：{towns}。来談者が現在これ以外の場所に住んでいれば、対象地域外へ転居したことになる。'.format(towns='、'.join(SERVICE_AREA))

# ---------------------------------------------------------------- dates

WEEKDAYS = ["月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日", "日曜日"]
MONTHS = [f"{m}月" for m in range(1, 13)]


def date(day):
    return f"{day.year}年{MONTHS[day.month - 1]}{day.day}日"


def long_date(day):
    return f"{day.year}年{MONTHS[day.month - 1]}{day.day}日（{WEEKDAYS[day.weekday()][0]}）"


def short_date(day):
    return f"{MONTHS[day.month - 1]}{day.day}日"


# ---------------------------------------------------------------- questionnaires (neutral paraphrase)

STEM = "ここ2週間のあいだに、次のようなことがどのくらいありましたか。"
OPTIONS = ["まったくなかった", "何日かあった", "半分以上の日にあった", "ほぼ毎日あった"]
PHQ9 = ["何をしても興味がわかず、楽しいと感じられない",
        "気分がふさぎ込む、またはこの先に希望が持てないと感じる",
        "睡眠の問題がある（眠りにつけない、眠りが続かない、または眠りすぎる）",
        "だるさや疲れがあり、元気が出ない",
        "食欲が落ちている、あるいは必要以上に食べてしまう",
        "自分を責めてしまう（自分には価値がない、自分や家族をがっかりさせたと感じる）",
        "集中しづらい（読書やテレビなど、ひとつのことに気持ちを向け続けられない）",
        "動きや話すペースが周囲に気づかれるほど落ちている、あるいは反対に、落ち着かなくて普段よりよく動き回っている",
        "いっそ死んでしまいたい、または何らかの形で自分を傷つけたいという考えが浮かぶ"]
PHQ10 = "上のような困りごとがあった場合、それによって仕事や家のこと、人づきあいがどのくらい難しくなっていますか。"
DIFFICULTY = ["まったく困っていない", "少し困っている", "かなり困っている", "非常に困っている"]
GAD7 = ["神経が張りつめて、不安でピリピリしている",
        "心配し始めると止められず、自分では抑えられない",
        "あれこれ多くのことを必要以上に心配してしまう",
        "なかなか気持ちを緩めてリラックスできない",
        "落ち着かなくて、じっと座っていることがつらい",
        "ちょっとしたことで腹が立ったり、イライラしたりする",
        "何か悪いことが起こりそうな気がして怖くなる"]
SAFETY = [("S1", "この1か月のあいだに、自分の命を絶つための具体的な計画を立てたことはありますか。"),
          ("S2", "これまでに、自分の命を絶とうとしたことはありますか。"),
          ("S3", "自分を傷つけるために使おうと考えたことのある物や手段が、手の届くところにありますか。")]
YES, NO = "はい", "いいえ"

FORM = {"intake": "初回問診票", "progress": "面談時の質問票", "safety": "安全確認の質問",
        "safety_instructions": "すべての質問にお答えください。"}
CSV_HEADER = ["回答者氏名", "生年月日", "記入日", "セクション", "設問番号", "設問", "回答"]


def form_md_header(title, name, dob, completed):
    return [f"# {title}", "", f"氏名：{name}", f"生年月日：{dob}", f"記入日：{completed}", ""]


# ---------------------------------------------------------------- clinical wording

INTERVENTIONS = {
    "psychoeducation": ("心理教育", ["認知行動療法モデルの説明", "不安の悪循環についての説明"]),
    "cognitive-restructuring": ("認知再構成", ["思考記録表の振り返り", "役に立たない考えの検討"]),
    "behavioural-activation": ("行動活性化", ["活動スケジュール作り", "楽しめる活動の計画"]),
    "exposure": ("段階的エクスポージャー", ["段階的な曝露", "不安階層表に沿った練習"]),
    "worry-management": ("心配への対処", ["心配タイムの設定", "心配の木（ワーリーツリー）"]),
    "problem-solving": ("問題解決", ["構造化された問題解決", "問題解決ワークシート"]),
    "sleep-hygiene": ("睡眠衛生", ["睡眠日誌の振り返り", "睡眠リズムの調整"]),
    "relaxation": ("リラクセーション", ["呼吸法", "漸進的筋弛緩法"]),
    "safety-planning": ("安全計画", ["安全計画の確認", "安全計画の更新"]),
    "relapse-prevention": ("再発予防", ["元気を保つためのプラン", "再発予防プランの作成"]),
}
RISK_PHRASES = {
    "none": ["懸念なし、自傷・自殺念慮ともに否定", "自傷や自殺の考えは一切なし"],
    "low": ["朝目が覚めなければいいという受け身的な考えあり、計画・意図なし",
            "生きていても意味がないと時々思う（受け身的な考え）、計画も意図もなし"],
    "medium": ["今週は数日、自分の命を絶つことを積極的に考えた、計画・意図なし",
               "今週、自傷の衝動があったが行動には移していない、計画・意図なし"],
}
MODALITY_PHRASES = {"in-person": ["来所で", "対面で"], "video": ["ビデオ通話で", "オンライン（ビデオ）で"],
                    "phone": ["電話で", "電話面談で"]}
DURATION_PHRASES = {30: ["30分", "30分間"], 40: ["40分", "40分間"], 45: ["45分", "45分間"],
                    50: ["50分", "50分間"], 60: ["60分", "1時間"]}
CALL_DURATIONS = {15: ["15分", "15分間"], 20: ["20分", "20分間"], 30: ["30分", "30分間"]}
PROBLEMS = ["リストラ後の気分の落ち込み", "健康への不安", "電車内でのパニック発作", "死別後の落ち込みとひきこもりがち",
            "仕事とお金についての全般的な心配", "職場での対人不安", "失恋後の落ち込みと不眠", "介護の負担によるストレスと心配"]
# Past-tense clauses without the final 。: a record summary as is, and "…したあと" inside rough_note().
CONTENT = ["職場で大変だった一週間について話を聴いた", "この一週間の様子と、何が役に立ったかを振り返った",
           "前回のホームワークを一緒に確認した", "パートナーとの口論と、その後の気持ちについて話し合った",
           "最近友人を避けていることについて話した", "この2週間の睡眠の様子を振り返った"]
HOMEWORK = ["次回までに思考記録表を2回つける。", "楽しめる活動を3つ予定に入れ、気分を点数で記録する。",
            "呼吸法を1日2回練習する。", "睡眠日誌を続ける。",
            "不安階層表の次の段階に挑戦する（バスでバス停2つ分乗ってみる）。", "毎日18時に心配タイムを取る。"]
HISTORY_SUMMARY = {"dna": "来所なし（連絡なし）。", "cancelled-by-client": "来談者よりキャンセル。",
                   "cancelled-by-service": "担当者の体調不良により休み。"}
FINAL_SESSION_SUMMARY = "これまでの経過と、何が役に立ったかを振り返った"
FINAL_SESSION_PLAN = "元気を保つためのプランを続ける。調子が崩れたらかかりつけ医に相談するか、改めて申し込む。"
ITEM9_ALERT_SUMMARY = "PHQ-9の項目9が1点。"
PRIOR_ALERT_OUTCOME = "当番担当者が確認済み。安全計画あり。"


def join_and(parts):
    if len(parts) <= 2:
        return "と".join(parts)
    return "、".join(parts)


def next_phrase(nxt):
    if nxt is None:
        return "次回の予約なし。今回で終結。"
    if nxt == "week":
        return "次回は来週の同じ時間。"
    return f"次回は{short_date(nxt)}に予約済み。"


def rough_note(style, p, yesterday, mod, dur, did, risk, summary, plan, nxt):
    when = "昨日" if yesterday else "本日"
    if style == 0:
        return (f"【{when}】{p['full']}さん　{mod}{dur}\n{summary}。{did}を実施。\n"
                f"リスク：{risk}。\nホームワーク：{plan}\n{nxt}\n")
    if style == 1:
        return (f"{p['last']}さん（{when}）：{dur}、{mod}実施\n・{summary}\n・実施内容：{did}\n・{risk}\n"
                f"・ホームワーク：{plan}\n・{nxt}\n")
    return (f"面談メモ（{when}）。{p['last']}さんと{mod}{dur}面談。{summary}あと、{did}を行った。"
            f"リスクについては、{risk}。ホームワークは「{plan.rstrip('。')}」で合意。{nxt}\n")


# ---------------------------------------------------------------- what the oracle writes into free-text fields

WHAT = {"intake": "初回問診票", "progress": "面談時の質問票", "session": "面談記録"}


def what_phone(instrument):
    return f"電話での{instrument}"


def alert_summary(what, reasons):
    return f"{what}で該当あり：{'、'.join(reasons)}。"


def crisis_reason(what):
    return f"{what}でリスクあり。本日中の危機評価が必要。"


def step_up_reason(what):
    return f"{what}の得点がステップアップの基準を超えたため。"


def dna_summary(slot):
    return f"{slot}の予約に来所なし。本人からの連絡なし。"


DNA_REVIEW_REASON = "2回連続の無断欠席"


def cancel_client_summary(slot):
    return f"本人より電話があり、{slot}の面談をキャンセル。"


def cancel_service_summary(slot):
    return f"担当者の病欠のため、{slot}の面談を当方都合でキャンセル。"


def followed_up(lead):
    return f"{lead}がフォロー済み。継続するリスクなし。"


TREATMENT_COMPLETED = "治療終了。"
WITHDREW_SUMMARY = "本人からメールで面談終了の希望あり。"


def moved_summary(city):
    return f"{city}へ転居。"


ALERT_OUTCOMES = ["電話で本人と連絡。安全計画を確認し、追加の対応は不要。",
                  "本人に電話。安全に過ごせており、なんとか対処できている。緊急時の相談窓口も把握している。"]
CALL_SUMMARY = "未対応のリスクアラートについてのフォローアップ電話。"
CALL_PLAN = "次回の面談は予約どおり行う。"


def void_reason(item):
    return f"項目{item}の入力誤り。"


# ---------------------------------------------------------------- files in the working directory

def inbox_path(kind, p, day=None, fmt=None):
    if kind == "intake":
        return f"未処理/初回問診票_{p['full']}_{day.isoformat()}.{fmt}"
    if kind == "measures":
        return f"未処理/質問票_{p['full']}_{day.isoformat()}.{fmt}"
    if kind == "notes":
        return f"未処理/面談メモ_{p['full']}_{day.isoformat()}.txt"
    if kind == "call":
        return f"未処理/電話記録_{p['full']}_{day.isoformat()}.txt"
    return f"未処理/メール_{p['full']}.txt"


def withdraw_email(p, email, told):
    return (f"差出人: {email}\n日付: {long_date(told)}\n件名: 面談終了のお願い\n\n"
            f"相談室 ご担当者様\n\nいつもお世話になっております。{p['full']}です。\n"
            f"これまでいろいろと支えていただき、本当にありがとうございました。\n"
            f"勝手ながら、しばらく面談には通わず、いったん終了させていただきたいと思います。\n"
            f"お手数ですが、終了の手続きをお願いいたします。\n\n{p['full']}\n")


def call_note(p, duration, risk, did, outcome, booked):
    return (f"本日、{p['full']}さんに電話（{duration}）。リスクアラートのフォローアップ。\nリスク：{risk}。\n"
            f"実施内容：{did}。\nアラートの結果：{outcome}\n今後：次回の面談は予約どおり（{short_date(booked)}）。\n")


# ---------------------------------------------------------------- requests (what the user types)

def request_intake(v, p, path, overnight, today):
    when = "昨日届いていました" if overnight else "今朝届きました"
    return [
        f"{p['full']}さんの初回問診票が{when}。「{path}」にあります。採点してケースに登録し、"
        f"リスク対応手順で対応が必要なものがあれば対応しておいてもらえますか。今日は{today}です。",
        f"{p['full']}さんの初回問診票が届いています：「{path}」。採点して記録に入れ、リスク対応手順に"
        f"引っかかる点があれば手順どおりに対応してください。今日は{today}です。",
        f"「{path}」の初回問診票の処理をお願いできますか。{p['full']}さんの分です。2つの質問票を採点して"
        f"ケースに登録し、あとはリスク対応手順のとおりにお願いします。本日の日付は{today}です。",
    ][v]


def request_progress(v, p, path, today):
    return [
        f"{p['full']}さんが今日の面談の前に質問票を記入してくれました（「{path}」）。"
        f"ケースに登録して、リスク対応手順に照らして確認をお願いします。今日は{today}です。",
        f"{p['full']}さんが今日記入したPHQ-9とGAD-7を採点して記録してもらえますか。「{path}」にあります。"
        f"必要ならリスク対応手順に沿って対応してください。今日は{today}です。",
    ][v]


def request_phone(v, p, instrument, answers, today):
    words = "、".join(answers)
    return [
        f"いま電話で{p['full']}さんに{instrument}を実施しました。回答は項目順に、{words}です。"
        f"採点してケースに登録し、リスク対応手順に沿って対応をお願いします。今日は{today}です。",
        f"先ほど{p['full']}さんと電話で{instrument}をやりました。項目1〜{len(answers)}の回答：{words}。"
        f"ケースに記録して、あとはリスク対応手順のとおりにお願いします。今日は{today}です。",
    ][v]


def request_session(v, p, path, yesterday, today):
    when = "昨日" if yesterday else "今日"
    return [
        f"{when}{p['full']}さんと面談しました。走り書きのメモは「{path}」にあります。"
        f"ケースにきちんとした面談記録として起こしてもらえますか。なお、今日は{today}です。",
        f"{when}の{p['full']}さんとの面談を、面談記録として登録してください（メモ：「{path}」）。今日は{today}です。",
    ][v]


def request_dna(v, p, slot, today):
    return [
        f"{p['full']}さんが今日{slot}の予約に来られませんでした。記録して、無断欠席の取り扱いどおりに"
        f"対応をお願いします。今日は{today}です。",
        f"今日{slot}の{p['full']}さん、連絡なしで来所されませんでした。記録をつけて、無断欠席（DNA）の"
        f"取り扱いに沿って対応してもらえますか。今日は{today}です。",
    ][v]


def request_cancel_client(v, p, slot, today):
    return [
        f"{p['full']}さんから今朝電話があり、今日{slot}の面談をキャンセルしたいとのことでした。"
        f"ケースに記録しておいてもらえますか。今日は{today}です。",
        f"{p['full']}さんから、今日{slot}の予約をキャンセルするとの電話がありました。記録をお願いします。"
        f"今日は{today}です。",
    ][v]


def request_cancel_service(clinician, people, today):
    (s1, p1), (s2, p2) = people
    return (f"{clinician['name']}です。今日は体調不良で休みますので、{s1}の{p1['full']}さんと{s2}の{p2['full']}さんの"
            f"面談をキャンセルして、それぞれのケースに記録しておいてください。今日は{today}です。")


def discharge_extra_alert(raised, lead):
    return f"{raised}のリスクアラートは{lead}さんがフォロー済みで、継続するリスクはないので、解決済みにして大丈夫です。"


DISCHARGE_EXTRA_MEASURES = "最後の質問票も今日記入してもらっていて、同じ「未処理」フォルダに入っています。"


def request_discharge(p, path, extra, today):
    return (f"今日が{p['full']}さんとの最後の面談でした。メモは「{path}」にあります。面談記録を作成したうえで、"
            f"治療終了として終結の手続きをお願いします。{extra}今日は{today}です。")


def request_withdraw_email(v, p, path, today):
    return [
        f"{p['full']}さんから、面談をやめたいというメールが届きました（「{path}」に保存してあります）。"
        f"終結の手順に沿ってケースを閉じてください。今日は{today}です。",
        f"{p['full']}さんの終結処理をお願いできますか。終了希望のメールは「{path}」にあります。今日は{today}です。",
    ][v]


def request_moved(p, told, city, today):
    return (f"{p['full']}さんから{told}に電話があり、新しい仕事のために{city}へ引っ越したので、"
            f"こちらでの相談は続けられないとのことでした。終結の手順に沿ってケースを閉じてください。今日は{today}です。")


def request_alert(v, p, raised, path, today):
    return [
        f"{raised}のリスクアラートの件で、{p['full']}さんに折り返し電話しました。通話メモは「{path}」です。"
        f"アラートをクローズして、この電話をケースに記録してもらえますか。今日は{today}です。",
        f"{p['full']}さんの未対応のリスクアラートについて、フォローの電話を済ませました（メモ：「{path}」）。"
        f"結果を書いてアラートを解決済みにし、電話を面談として記録してください。今日は{today}です。",
    ][v]


def request_correction(v, p, instrument, item, wrong, right, today):
    return [
        f"今朝{p['full']}さんの{instrument}を入力したのですが、項目{item}を「{wrong}」で入れてしまいました。"
        f"正しくは「{right}」です。修正をお願いできますか。今日は{today}です。",
        f"ちょっとした修正をお願いします。今日の{p['full']}さんの{instrument}で、項目{item}は「{wrong}」ではなく"
        f"「{right}」です。今日は{today}です。",
    ][v]


# ---------------------------------------------------------------- the service handbook

def handbook(bands):
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    band_rows = lambda inst: "\n".join(f"| {lo}-{hi} | `{label}` |" for lo, hi, label in bands[inst])
    codes = "\n".join(f"| `{code}` | {title} | {'、'.join('「' + s + '」' for s in syn)} |"
                      for code, (title, syn) in INTERVENTIONS.items())
    measures = f"""# 効果測定の尺度：PHQ-9 と GAD-7

初回面接、振り返りの面談、終結時に2つの質問票を用いる。来談者は各項目について4つの回答から1つを選ぶ。各項目を採点し、項目の点数を足したものを合計点とする。

> 下の設問文は、参照用に当相談室で趣旨をまとめ直したものであり、公式の日本語版質問票の文言ではない。
> 採点は項目番号と選ばれた回答だけで決まる。

| 回答 | 点数 |
| --- | --- |
{options}

## PHQ-9（抑うつ）

「{STEM}」

{phq}

項目10は、困りごとによって生活がどのくらい難しくなっているかを尋ねる。採点せず、ケース記録システムにも記録しない。

合計点は項目1〜9の合計（0〜27点）。

| 合計点 | 重症度区分（ケース記録システムの値） |
| --- | --- |
{band_rows("PHQ-9")}

## GAD-7（不安）

「{STEM}」

{gad}

合計点は7項目の合計（0〜21点）。

| 合計点 | 重症度区分（ケース記録システムの値） |
| --- | --- |
{band_rows("GAD-7")}

## 記録

各質問票は来談者の現在の（開いている）ケースに記録する。項目順の各項目の点数、合計点、重症度区分を入れる。実施日は来談者が質問票に記入した日であり、記録した日ではない。
"""
    protocol = """# リスク対応手順

この手順は、質問票を確認した日、または面談記録を登録した日（確認日）に適用する。当番担当者とは、ケース記録システムの当番表で、確認日の曜日が当番日になっている担当者のことである。当番表の当番日は英語の曜日名（Monday〜Friday）で表示される。

## 1. 対応が必要となる所見

| 所見 | アラートの区分 | 理由コード | 危機対応チームへの紹介 |
| --- | --- | --- | --- |
| PHQ-9 の項目9が1点 | `urgent` | `phq9-item9` | なし |
| PHQ-9 の項目9が2点または3点 | `emergency` | `phq9-item9` | あり |
| 初回の安全確認の質問 S1（この1か月の計画）が「はい」 | `emergency` | `safety-plan-intent` | あり |
| 初回の安全確認の質問 S2（これまでの企図）が「はい」 | `urgent` | `past-attempt` | なし |
| 初回の安全確認の質問 S3（手段が手元にある）が「はい」 | `urgent` | `access-to-means` | なし |
| 面談記録のリスクレベルが `medium` | `urgent` | `session-risk` | なし |
| 面談記録のリスクレベルが `high` | `emergency` | `session-risk` | あり |

## 2. リスクアラート

所見がいくつあっても、リスクアラートは質問票1件または面談記録1件につき1件とする。区分は所見のうち最も高いものを用い、該当する理由コードをすべて挙げる。アラートは確認日の当番担当者に割り当てる。何が見つかったかを短く要約して書く。

## 3. 危機対応チームへの紹介

いずれかの所見で危機対応チームへの紹介が必要な場合は、危機対応チーム（`crisis-team`）へ優先度 `same-day` で紹介する。紹介が必要な所見が複数あっても、紹介は1件とする。

## 4. ステップアップ

PHQ-9 の合計点が20点以上、または GAD-7 の合計点が15点以上で、来談者のケースがステップ2のガイド付きセルフヘルプ（ケースのサービスが `step-2 guided self-help`）の場合は、ステップ3の認知行動療法（`step-3-cbt`）へ優先度 `routine` で紹介する。同じ質問票について危機対応チームへの紹介を行う場合は、この紹介は行わない。次の段階は危機対応チームが判断する。すでにステップ3の認知行動療法（`step-3 CBT`）またはカウンセリング（`counselling`）にあるケースはステップアップしない。

## 5. それ以外

該当する所見がなければ、アラートも紹介も行わない。
"""
    notes = f"""# 面談記録の基準

面談記録は来談者の現在のケースに残す。面談記録を作るのは次の場合だけとする。

1. 予約した面談が行われた：担当者のメモをもとに、出欠を `attended` として記録する。
2. 予約した面談が欠席または取消になった：出欠は `dna`、`cancelled-by-client`、`cancelled-by-service` のいずれか。面談を取り消す電話や連絡は、その面談の取消として記録し、別の記録は作らない。
3. 予約面談ではない臨床的な電話（たとえばリスクアラートのフォローアップ）：出欠は `attended`、方法は `phone`。

次の場合は面談記録を作らない。

- 面談の外で記入された質問票（オンライン、予約前の用紙、電話での実施）：質問票だけを記録する。
- 来談者が相談をやめる、または転居したと伝える連絡や電話：ケースの終結で記録する。
- その他の事務的な連絡。

## 出欠

| 値 | 使う場面 |
| --- | --- |
| `attended` | 面談を行った。 |
| `dna` | 来談者が来所せず、事前の連絡もなかった（無断欠席）。 |
| `cancelled-by-client` | 来談者から面談の前に、来られないと連絡があった。 |
| `cancelled-by-service` | 当方の都合で面談を取りやめた。 |

## 実施した面談

次のすべてを記録する。

- `modality`：`in-person`（来所・対面）、`video`（ビデオ通話・オンライン）、`phone`（電話）のいずれか。
- `duration_minutes`：面談の長さ（分、整数）。
- `interventions`：面談で用いた介入をすべて、下の表のコードで記録する。
- `risk_level`：下のリスク基準による。
- `summary`：話し合った内容。
- `plan`：ホームワークや合意した行動。
- `next_session`：次回の予約日。次回の予約がなければ空欄にする。

| コード | 介入 | メモでの書き方の例 |
| --- | --- | --- |
{codes}

### リスク基準

| リスクレベル | 定義 |
| --- | --- |
| `none` | 自傷や自殺についての考えの報告がない。 |
| `low` | 受け身的な考えのみ（例：朝目が覚めなければいい、生きていても意味がない）で、計画も意図もない。 |
| `medium` | 自殺についての能動的な考え、または自傷の衝動があるが、計画も意図もない。 |
| `high` | 計画または意図がある、あるいは前回の面談以降に自傷があった。 |

リスクレベルが `medium` または `high` の面談記録には、リスク対応手順も適用する。

## 欠席とキャンセル

出欠と1行の要約だけを記録する。方法、時間、介入、リスクレベルは記入しない。
"""
    cases = f"""# ケース管理規程

## 1. 予約の無断欠席（DNA）の取り扱い

予約の無断欠席は、出欠を `dna` とした面談記録として登録する。そのうえで、そのケースの面談記録を日付順に見て、キャンセル（来談者からのもの、当方からのもの）を除く。残った記録の最後の2件がどちらも無断欠席であれば、ケースを見直しの対象とする。ステータスを `review` にし、理由は「{DNA_REVIEW_REASON}」とする。その後、担当者が継続意思確認の手紙を送るかどうかを判断する。無断欠席を理由に自分でケースを終結してはならない。

キャンセルは `cancelled-by-client` または `cancelled-by-service` として登録する。キャンセルは無断欠席に数えない。

## 2. どのケースに記録するか

1人の来談者が複数のケース（支援のエピソード）を持つことがある。新しい記録は開いているケース（ステータスが `open` または `review`）に入れる。終結したケースは履歴であり、変更しない。

## 3. ケースの終結

1. まず、そのケースの未解決のリスクアラートをすべて解決し、結果を記録する。
2. 終結理由：

   | コード | 使う場面 |
   | --- | --- |
   | `completed-treatment` | 予定していた治療が終わった。 |
   | `client-withdrew` | 来談者から終了したいと申し出があった。 |
   | `dna-policy` | 無断欠席の取り扱いを経て担当者が終結した（担当者のみ）。 |
   | `referred-on` | 来談者が他の機関へ移った。 |
   | `moved-away` | 来談者が当相談室の対象地域外へ転居した。 |

   {SERVICE_AREA_TEXT}

3. 最終得点：`final_phq9` と `final_gad7` は、そのケースに記録されている直近（実施日が最も新しいもの）の PHQ-9 と GAD-7 の合計点とする。最後の面談で質問票に記入してもらった場合は、先にそれを記録する。
4. `closed_on` は最後に接触した日、つまり最後の面談の日、または来談者が終了したいと伝えてきた日とする。
5. 最後の面談があった場合は、ケースを終結する前にその面談記録を登録する。
"""
    return {"業務マニュアル/尺度と採点.md": measures, "業務マニュアル/リスク対応手順.md": protocol,
            "業務マニュアル/面談記録の基準.md": notes, "業務マニュアル/ケース管理規程.md": cases}
