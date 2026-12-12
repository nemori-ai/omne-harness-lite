"""日本語：東京の法律事務所の人、文書、依頼文。名前は locale_en.py と一対一に対応する。"""

FIRM = {"name": "青葉総合法律事務所", "office": "東京"}
LAWYERS = [("L-01", "佐藤 美咲", "パートナー"), ("L-02", "高橋 健一", "パートナー（利益相反担当）"),
           ("L-03", "伊藤 由紀", "シニアアソシエイト"), ("L-04", "渡辺 翔太", "アソシエイト"),
           ("L-05", "中村 彩", "アソシエイト"), ("L-06", "小林 直樹", "パラリーガル")]

STEMS = ["北辰", "東雲", "青嵐", "白鷺", "朝凪", "若葉", "光陽", "翠峰", "弥生", "千早", "暁星", "紫苑", "天城", "雲雀",
         "秀峰", "清流", "宝泉", "皐月", "立花", "碧海", "静穂", "楓台", "芙蓉", "早瀬", "夕凪", "月岡", "桐生", "鳴海"]
INDUSTRIES = ["ロジスティクス", "データ", "フーズ", "バイオ", "運輸", "メディア", "エナジー", "ロボティクス", "ソフト",
              "キャピタル", "ヘルスケア", "マテリアル", "テキスタイル", "ファーマ", "ネットワークス", "デバイス", "鉱業",
              "リテール", "ラボ", "システムズ", "マリン", "航空", "醸造", "セラミックス"]
SUFFIXES = {"kk": ["株式会社", "（株）", "㈱"], "gk": ["合同会社", "（同）"]}
POSITIONS = ["pre", "post"]


def company(co, form=0):
    sfx = SUFFIXES[co["code"]][form]
    return f"{sfx}{co['stem']}{co['ind']}" if co["pos"] == "pre" else f"{co['stem']}{co['ind']}{sfx}"


def variants(co):
    return [company(co, i) for i in range(1, len(SUFFIXES[co["code"]]))]


def short(co):
    return f"{co['stem']}{co['ind']}"


TOPICS = ["一般企業法務", "ソフトウェアライセンス", "労務相談", "事務所賃貸借契約の更新", "取引先との紛争",
          "個人情報保護対応", "商標管理", "ファイナンス関連書類"]
DISPUTES = [(d, d) for d in ["供給契約をめぐる紛争", "未払いライセンス料の請求", "販売店契約をめぐる紛争", "保証違反に基づく請求",
                             "終了したサービス契約をめぐる紛争", "秘密情報の不正使用に関する請求"]]
DOC_TYPE = {"Affiliate Agreement": "アフィリエイト契約", "Agency Agreement": "代理店契約",
            "Co-Branding Agreement": "コブランディング契約", "Collaboration Agreement": "協業契約",
            "Consulting Agreement": "コンサルティング契約", "Development Agreement": "開発委託契約",
            "Distribution Agreement": "販売店契約", "Endorsement Agreement": "エンドースメント契約",
            "Franchise Agreement": "フランチャイズ契約", "Hosting Agreement": "ホスティング契約",
            "IP Agreement": "知的財産権契約", "Joint Venture Agreement": "合弁契約", "License Agreement": "ライセンス契約",
            "Maintenance Agreement": "保守契約", "Manufacturing Agreement": "製造委託契約",
            "Marketing Agreement": "マーケティング契約", "Non-Compete Agreement": "競業避止契約",
            "Outsourcing Agreement": "業務委託契約", "Promotion Agreement": "販売促進契約", "Reseller Agreement": "再販売契約",
            "Services Agreement": "役務提供契約", "Sponsorship Agreement": "スポンサー契約",
            "Strategic Alliance Agreement": "戦略的提携契約", "Supply Agreement": "供給契約",
            "Transportation Agreement": "運送契約"}


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else "、".join(items[:-1]) + "および" + items[-1]


LABELS = {"executed": "締結版", "draft": "第3稿", "received": "受領", "ours": "当方案", "cp_paper": "相手方ドラフト"}


def markup_label(s):
    return f"{s}修正版"


def scan_title(title):
    return f"{title}（署名済みスキャン）"


def from_email(org):
    return f"{org}からのメール添付"


def m_background(s, topic, name):
    return f"{s} – {topic}", f"{topic}（依頼者：{name}）。"


def m_advice(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"{cp}との{DOC_TYPE[doc_type]}に関する助言。"


def m_closed_dispute(s, year, cp):
    return f"{s} – 過去の紛争", f"{cp}との{year}年の代金支払いをめぐる紛争に関する助言。終了済み。"


def m_signing(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"{cp}との{DOC_TYPE[doc_type]}の交渉および締結。"


def m_ongoing(s, topic, client):
    return f"{s} – {topic}", f"{client}への継続的な助言。"


def m_negotiation(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}交渉", f"{cp}との{DOC_TYPE[doc_type]}の交渉。"


def m_review(s, doc_type, cp, client):
    return f"{s} – {DOC_TYPE[doc_type]}レビュー", f"{client}のための、{cp}との{DOC_TYPE[doc_type]}のレビュー。"


def m_client(s, topic, name):
    return f"{s} – {topic}", f"{name}への助言。"


CLOSED_MATTER = "終了済みの案件。"


def relationship(rel, parent):
    return f"{parent}の{'子会社' if rel == 'subsidiary' else '親会社'}"


def intake_desc(p0, advs, dispute):
    return f"{p0}から、{advs}との{dispute}について代理の依頼。"


def req_extraction(title, p0, p1, mid, values, flags):
    return (f"{p0}と{p1}の間の{title}について、契約プロファイルの入力をお願いできますか。案件{mid}に入っています。"
            f"{join(values)}に加えて、{join(flags)}の有無を入れてください。それ以外のプロファイル項目はそのままにしておいてください。")


def req_filing(title, cp, client):
    return (f"{cp}との{title}の署名済み版が戻ってきて、文書管理システムの未登録文書に入っています。"
            f"当方のクライアントは{client}です。きちんと登録しておいていただけますか。")


def req_compare(cp, title, mid):
    return (f"{cp}から{title}の修正版が戻ってきました。案件{mid}の文書の第2版です。当方の第1版と比べて先方の変更点を確認し、"
            f"一つずつ案件の論点リストに登録してください。")


def req_playbook(title, cp, mid, client):
    return (f"{cp}から届いた{title}（案件{mid}）を、{client}の契約審査プレイブック（作業フォルダにあります）に照らして"
            f"レビューしてください。規則ごとの評価を記録し、契約全体のリスク評価も付けてください。")


def req_conflict(iid, p0, advs, dispute, lawyer):
    return (f"今朝、新規の受任依頼{iid}が入りました。{p0}から、{advs}との{dispute}について代理してほしいとのことです。"
            f"利益相反チェックを行い、所内の手順どおりに処理してください。受任する場合の担当は{lawyer}弁護士です。")


NOTES = {"deleted": "先方修正版で削除。", "modified": "先方修正版で変更。", "added": "先方修正版で追加。"}


def note_deviation(rule):
    return f"プレイブック{rule}を満たさない。"


NOTE_REFER = "利益相反チェックで問題が見つかりました。記録した結果をご確認ください。"

VALUE_NAMES = {"governing_law": "準拠法", "agreement_date": "契約締結日", "renewal_term": "更新期間",
               "renewal_notice": "更新拒絶の通知期間"}
FLAG_NAMES = {"anti_assignment": "譲渡制限", "change_of_control": "支配権変更", "non_compete": "競業避止",
              "exclusivity": "排他性", "termination_for_convenience": "任意解除", "cap_on_liability": "責任上限",
              "uncapped_liability": "無制限責任", "audit_rights": "監査権", "insurance": "保険",
              "most_favored_nation": "最恵待遇", "liquidated_damages": "損害賠償額の予定",
              "ip_ownership_assignment": "知的財産権の帰属移転", "rofr_rofo_rofn": "優先権（ROFR/ROFO/ROFN）",
              "license_grant": "ライセンス許諾", "post_termination_services": "終了後の義務",
              "minimum_commitment": "最低購入義務"}
CLAUSE_TEXT = {
    "Agreement Date": "契約の締結日。",
    "Effective Date": "契約の効力発生日。",
    "Expiration Date": "当初の契約期間が満了する日。",
    "Renewal Term": "当初期間の満了後の更新期間。自動更新や、事前通知による一方的な延長を含む。",
    "Notice to Terminate Renewal": "更新を拒絶するために必要な通知期間。",
    "Governing Law": "契約の解釈に適用される州または国の法。",
    "Most Favored Nation": "第三者が契約対象の技術・物品・サービスのライセンスや販売でより有利な条件を得た場合に、買主も同じ条件を受けられるとする条項。",
    "Non-Compete": "一方当事者が相手方と競合すること、または特定の地域・事業・技術分野で事業を行うことを制限する条項。",
    "Exclusivity": "相手方との排他的取引の約束。必要量の全量を一方から調達する義務や、第三者へのライセンス・販売、他者との協業の禁止を含み、契約期間中か終了後かを問わない。",
    "No-Solicit of Customers": "契約期間中または終了後に、相手方の顧客や取引先と契約したり、勧誘したりすることの制限。",
    "Competitive Restriction Exception": "上記の競業避止・排他性・顧客勧誘禁止に対する例外や適用除外。",
    "No-Solicit of Employees": "契約期間中または終了後に、相手方の従業員や業務委託先を勧誘・雇用することの制限。",
    "Non-Disparagement": "相手方を誹謗中傷しない義務。",
    "Termination for Convenience": "理由を要せず、通知をして一定期間が経過するだけで契約を解除できる権利。",
    "ROFR/ROFO/ROFN": "持分・技術・資産・製品・サービスの購入、ライセンス、販売促進または流通について、一方に優先購入権・優先申込権・優先交渉権を与える条項。",
    "Change of Control": "合併、株式譲渡、事業・資産の全部または実質的に全部の譲渡、法律上の承継などにより一方の支配権が変動した場合に、相手方が解除できる、または相手方の同意・相手方への通知が必要となる条項。",
    "Anti-Assignment": "契約を第三者に譲渡する際に、相手方の同意または相手方への通知を要する条項。",
    "Revenue/Profit Sharing": "技術・物品・サービスについて、一方が相手方と収益または利益を分配する義務。",
    "Price Restriction": "技術・物品・サービスの価格の引上げまたは引下げに対する制限。",
    "Minimum Commitment": "一方が相手方から購入しなければならない最低発注量、または期間ごとの最低金額・数量。",
    "Volume Restriction": "一方の利用量が一定の基準を超えた場合の料金加算や同意取得などの定め。",
    "IP Ownership Assignment": "一方が創作した知的財産が、契約の定めにより、または一定の事由の発生により相手方に帰属する条項。",
    "Joint IP Ownership": "当事者間で知的財産を共有する条項。",
    "License Grant": "一方から相手方へのライセンスの許諾。",
    "Non-Transferable License": "許諾されたライセンスの第三者への譲渡を制限する条項。",
    "Affiliate IP License-Licensor": "ライセンサーの関係会社による許諾、またはライセンサーの関係会社の知的財産を含む許諾。",
    "Affiliate IP License-Licensee": "ライセンシー（サブライセンサーを含む）およびその関係会社に対する許諾。",
    "Unlimited/All-You-Can-Eat License": "エンタープライズ型、使い放題または無制限の利用許諾。",
    "Irrevocable or Perpetual License": "撤回できない、または期間の定めのないライセンス許諾。",
    "Source Code Escrow": "一方がソースコードを第三者に寄託し、倒産・支払不能などの事由が生じたときに相手方へ開示される仕組み。",
    "Post-Termination Services": "契約の終了・満了後も一方に残る義務。移行支援、支払、知的財産の移転、事業の縮小、最終購入などを含む。",
    "Audit Rights": "契約の遵守を確認するため、相手方の帳簿・記録・施設を監査する権利。",
    "Uncapped Liability": "契約違反時の責任に上限がないこと。知的財産侵害や秘密保持義務違反など、特定の違反についてだけ上限がない場合を含む。",
    "Cap on Liability": "契約違反時の責任の上限。請求できる期間の制限や賠償額の上限を含む。",
    "Liquidated Damages": "違反時の損害賠償額の予定、または契約終了時の解約金の定め。",
    "Warranty Duration": "技術・製品・サービスの欠陥や誤りに対する保証の期間。",
    "Insurance": "一方が相手方のために保険を付保し、維持する義務。",
    "Covenant Not to Sue": "相手方の知的財産権の有効性を争うこと、または契約と無関係な事項について相手方に請求することを制限する条項。",
    "Third Party Beneficiary": "契約当事者でない者が条項の全部または一部の受益者となり、当事者に対して権利を行使できる定め。",
}


def duration(canon):
    if canon == "none":
        return "なし"
    n, unit = canon.split()
    return f"{n}{'日' if unit == 'days' else 'か月'}"


PATHS = {"profile": "所内規程/契約プロファイル項目.md", "filing": "所内規程/締結済み契約書の登録手順.md",
         "issues": "所内規程/論点リストの作成要領.md", "conflicts": "所内規程/利益相反チェック手順.md",
         "clients": "クライアント", "playbook": "契約審査プレイブック.md"}


def handbook(flag_lines, cat_lines):
    fields = "\n".join(f"- `{k}`（{name}）：{text}" for k, name, text in flag_lines)
    cats = "\n".join(f"- **{c}**：{text}" for c, text in cat_lines)
    v = VALUE_NAMES
    return {
        PATHS["profile"]: f"""# 契約プロファイル項目

文書管理システム上の商取引契約には、それぞれ契約プロファイルがあります。項目は CUAD のレビュー分類の条項区分に沿っており、レビュー担当者が違ってもプロファイルを比較できるようにしています。

依頼された項目だけを入力してください。入力済みの項目は、依頼がない限り変更しないでください。

## 値を入れる項目

- `agreement_date`（{v['agreement_date']}）：契約書に記載された契約日。YYYY-MM-DD の形で入れます。
- `governing_law`（{v['governing_law']}）：契約の解釈に適用される法を定める州、省または国。契約書の英語表記のまま入れます（例：New York、England and Wales）。
- `renewal_term`（{v['renewal_term']}）：当初期間の満了後に更新される各期間の長さ。自動更新や、事前通知による一方的な延長を含みます。数字と単位で入れます（例：1年、6か月、60日）。更新しない契約は「なし」とします。
- `renewal_notice`（{v['renewal_notice']}）：更新を止めるために必要な通知期間。書き方は上と同じです。定めがなければ「なし」とします。

## 有無を入れる項目

契約にその種類の条項があれば（どちらの当事者についてのものでも）yes、なければ no とします。

{fields}
""",
        PATHS["filing"]: f"""# 締結済み契約書の登録

署名済みの契約書はスキャンやメール添付で届き、文書管理システムに未登録文書として入ります。

1. 署名済みの契約書は、当方クライアントの案件のうち、その契約に対応する進行中の案件に登録します。どの契約・どの相手方を扱う案件かは、案件の説明に書かれています。終了した案件には登録しないでください。
2. その案件に同じ契約のドラフトがすでにある場合は、署名済みの版をそのドラフトの次の版として追加し、版のラベルを「{LABELS['executed']}」とします。そのうえで、その文書を締結済み（executed）にし、締結日を入れます。署名済みの版を別の文書として登録しないでください。
3. それ以外の場合は、署名済みの版を新しい文書として案件に登録し、次の項目を入れます。
   - 文書種別：契約の種類に合う文書管理システムの種別
   - 相手方：契約当事者のうち当方クライアントでない方。組織ディレクトリから選びます
   - ステータス：締結済み（executed）
   - 締結日：契約書に記載された契約日
4. ほかの未登録文書はそのままにしておきます。
""",
        PATHS["issues"]: f"""# 案件の論点リスト

案件ごとに論点リストが一つあり、相手方が文書の版の間で加えた変更を記録します。

## 版の間の変更

相手方から修正版が戻ってきたら、当方の直前の版と比較し、相手方が加えた変更ごとに論点を一つ記録します。

- 条項区分：変更された条項が属する条項区分（下の一覧を参照）
- 変更の種類：added（追加。以前はなかった条項）、deleted（削除。条項ごと削られたもの）、modified（修正。条項は残っているが条件が変わったもの）
- 段落番号：比較結果がその変更に示す新しい版の段落番号。段落ごと削られたものは、古い版での段落番号

一つの変更は一度だけ記録します。変わっていない文言は記録しません。

## プレイブックに照らしたレビュー

クライアントのプレイブックに照らしたレビューの結果は、論点リストには記録しません。文書管理システムでその契約のプレイブックレビューに記録します。やり方はクライアントのプレイブックにあります。

## 条項区分

条項区分は CUAD の英語名をそのまま使います。

{cats}
""",
        PATHS["conflicts"]: """# 新規受任時の利益相反チェック

新規の受任依頼は、作業を始める前に必ず利益相反登録簿と照合します。

1. 受任依頼に記載されたすべての当事者を確認します。依頼者候補と、各相手方です。
2. 登録簿のエントリーが当事者に該当するのは、同一の法人である場合に限ります。すなわち、名称が同じである場合（大文字・小文字、句読点、空白の違いは問いません）、同じ会社形態の正式表記と略記の違いにすぎない場合（株式会社と（株）・㈱、合同会社と（同））、またはエントリーに旧商号として記載されている場合です。会社形態が違う場合（例：株式会社と合同会社）や、名称の語が一つでも違う場合は別の法人です。
3. 相手方についての結果：
   - conflict（利益相反あり）：当事務所の現在のクライアント、または現在のクライアントの親会社もしくは子会社である
   - potential（利益相反のおそれ）：当事務所の過去のクライアントである
   - clear（問題なし）：上記以外。ほかの案件で相手方だったことは利益相反にあたりません
4. 依頼者候補についての結果：
   - conflict（利益相反あり）：終了していない案件の相手方である
   - clear（問題なし）：上記以外
5. すべての当事者について結果を記録し、その根拠となる登録簿のエントリーを添えます。conflict または potential の場合は、そう判断した根拠のエントリーを挙げます。当事者自身のクライアントエントリー、親会社・子会社の場合は関係会社のエントリーと現在のクライアントのエントリーの両方、依頼者候補の場合は終了していない案件での相手方エントリーです。clear の場合はエントリーを挙げません。
6. すべての当事者が clear なら、担当弁護士を指定して案件を開設します。そうでなければ、短いメモを付けて利益相反担当パートナーに回付し、案件は開設しません。
""",
    }


RULE_TEXT = {
    "Non-Compete": "いずれの当事者の競業も制限してはならない（競業避止条項を置かない）。",
    "Exclusivity": "排他的取引の約束を含めてはならない。",
    "Cap on Liability": "契約違反の責任に上限を設けなければならない。",
    "Uncapped Liability": "特定の種類の違反についてであっても、いずれの当事者の責任も上限なしとしてはならない。",
    "Anti-Assignment": "第三者への譲渡には、同意または通知を要するものとしなければならない。",
    "Termination for Convenience": "当事者が通知により任意に解除できるものとしなければならない。",
    "Most Favored Nation": "最恵待遇条項を含めてはならない。",
    "Liquidated Damages": "損害賠償額の予定や解約金を定めてはならない。",
    "Change of Control": "支配権の変動によって解除権が生じたり、同意や通知が必要になったりしてはならない。",
    "ROFR/ROFO/ROFN": "優先購入権、優先申込権または優先交渉権を与えてはならない。",
    "Audit Rights": "監査権を定めなければならない。",
    "Insurance": "保険付保の義務を定めなければならない。",
    "IP Ownership Assignment": "知的財産権の帰属を移転させてはならない。",
    "Minimum Commitment": "最低購入量・最低数量の約束を含めてはならない。",
    "Covenant Not to Sue": "不争条項（相手方を訴えない旨の約束）を含めてはならない。",
}
JURIS = {"New York": "ニューヨーク州", "Delaware": "デラウェア州", "California": "カリフォルニア州", "Texas": "テキサス州",
         "England and Wales": "イングランドおよびウェールズ", "Illinois": "イリノイ州", "Florida": "フロリダ州"}


def gov_rule(names):
    return f"準拠法は{'または'.join(names)}の法でなければならない。"


def notice_rule(n):
    return f"更新される契約の場合、更新を拒絶するための通知期間は{n}日以内でなければならない。"


RISK = {"high": "高", "medium": "中", "low": "低"}


def playbook(client, rows, n_medium, lawyer):
    table = "\n".join(f"| {r} | {text} | {clause} | {risk} |" for r, text, clause, risk in rows)
    return f"""# {client} 商取引契約審査プレイブック

担当：{lawyer}。本プレイブックは、当事務所が{client}のために審査するすべての商取引契約に適用されます。

## 規則

| 規則 | 要件 | 条項区分 | 満たさない場合のリスク |
| --- | --- | --- | --- |
{table}

## 総合評価

- 高：リスク「高」の乖離が一つでもある、またはリスク「中」の乖離が{n_medium}件以上ある。
- 中：上記に当たらず、リスク「中」の乖離が一つでもある。
- 低：上記に当たらず、リスク「低」の乖離が一つでもある。
- 標準：乖離がない。

## レビュー結果の記録

{client}のプレイブックで、この契約のプレイブックレビューを開始します。表の規則ごとに評価を一つ記録し、規則番号、条項区分、met（満たす）か deviation（乖離）かを入れます。乖離には、表がその規則に定めるリスクを入れます。そのうえで、上の規則に従って契約の総合評価を付けます。
"""


def dated(d, text):
    return f"今日は{d.year}年{d.month}月{d.day}日（{'月火水木金土日'[d.weekday()]}）です。{text}"
