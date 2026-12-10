"""한국어(대한민국): 원화로 판매하는 생활용품 온라인 쇼핑몰."""

from decimal import Decimal

CURRENCY, MINOR, COUNTRY, SCALE = "KRW", 0, "KR", "1400"
ENDING = (1000, 900)  # 원: 끝 세 자리가 900원
WALLET = "kakaopay"
PARAMS = {"F": "100000", "S": "3500", "E": "6000", "R": "350000", "L": "5000", "H": "550000", "CAP": "80000"}
NICE, NICE_SMALL = "10000", "1000"
COUNTRY_NAME = "대한민국(KR)"
MAIL = "mail.example.kr"
FILES = {"merch": "상품-운영-가이드.md", "promo": "프로모션-정책.md", "returns": "반품-정책.md",
         "notice": "공급업체-안내/단종-{code}.txt", "inspection": "물류창고/반품-검수-{date}.txt"}
WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]


def money(x):
    return f"{int(Decimal(x)):,}원"


def date(day, weekday=True):
    text = f"{day.year}년 {day.month}월 {day.day}일"
    return f"{text}({WEEKDAYS[day.weekday()]})" if weekday else text


def span(a, b):
    if a == b:
        return f"{date(a, False)} 하루"
    return f"{date(a, False)}부터 {b.month}월 {b.day}일까지"


def join(items):
    return ", ".join(items)


def pct(n):
    return f"{n}%"


def off(n):
    return f"{n}% 할인"


def scope(names):
    return "전 상품" if names is None else join(names)


def person(rng):
    return rng.choice(LAST) + rng.choice(FIRST)


STORES = ["온기리빙", "하루살림", "나무와 천"]
CATEGORIES = {"cookware": "조리도구", "tableware": "식기", "textiles": "홈텍스타일", "lighting": "조명",
              "appliances": "소형가전", "bath": "욕실·바디케어"}
PRODUCTS = {
    "cookware": [("주물 스킬렛 26cm", "시즈닝을 마친 주물 팬. 굽기와 오븐 요리에 좋습니다."),
                 ("스테인리스 편수 냄비 2L", "3중 스테인리스, 유리 뚜껑 포함."),
                 ("논스틱 프라이팬 28cm", "세라믹 코팅, 인덕션 사용 가능."),
                 ("법랑 주물 냄비 4.5L", "오래 끓이는 요리에 좋은 법랑 냄비."),
                 ("탄소강 웍 32cm", "가벼운 탄소강 웍, 나무 손잡이.")],
    "tableware": [("스톤웨어 디너 접시", "요변 유약 접시, 27cm."),
                  ("자기 볼 4개 세트", "식기세척기 사용 가능, 개당 600ml."),
                  ("유리 텀블러 6개 세트", "투명 유리, 개당 350ml."),
                  ("도자기 머그 400ml", "손으로 유약을 입힌 머그, 넓은 손잡이."),
                  ("대나무 서빙 보드", "치즈와 빵을 올리기 좋은 대형 보드.")],
    "textiles": [("리넨 이불 커버 퀸", "워싱 리넨, 단추 여밈."),
                 ("면 목욕 타월", "도톰한 면, 70×140cm."),
                 ("와플 블랭킷", "면 와플 조직, 130×170cm."),
                 ("리넨 냅킨 4장 세트", "워싱 리넨, 45×45cm."),
                 ("벨벳 쿠션 커버", "부드러운 벨벳, 숨은 지퍼, 45×45cm.")],
    "lighting": [("황동 테이블 램프", "황동 몸체에 리넨 갓, E26 소켓."),
                 ("LED 플로어 램프", "밝기 조절, 슬림한 스틸 스탠드."),
                 ("라탄 펜던트 갓", "손으로 엮은 라탄, 지름 40cm."),
                 ("충전식 랜턴", "휴대용 LED 랜턴, USB-C 충전."),
                 ("도자기 침실 스탠드", "아담한 도자기 램프, 따뜻한 빛.")],
    "appliances": [("전기 주전자 1.7L", "스테인리스, 온도 조절 기능."),
                   ("핸드 블렌더", "거품기와 다지기 포함."),
                   ("드립 커피메이커", "10잔용, 보온 서버 포함."),
                   ("2구 토스터", "넓은 투입구, 6단계 굽기."),
                   ("전기밥솥 3인용", "아담한 크기, 보온 기능.")],
    "bath": [("라벤더 바디워시 500ml", "라벤더 오일을 담은 순한 바디워시."),
             ("대나무 칫솔 4개 세트", "부드러운 모, 생분해 손잡이."),
             ("시어버터 핸드크림 75ml", "시어버터를 담은 진한 핸드크림."),
             ("천연 수세미 스펀지", "식물성 수세미 샤워 스펀지."),
             ("허브 배스솔트 400g", "로즈메리와 민트를 담은 미네랄 배스솔트.")],
}
VARIANTS = ["세이지", "차콜", "샌드", "아이보리", "테라코타", "네이비", "올리브"]
VARIANT_FMT = "{name} ({variant})"
SUPPLIERS = ["(주)한빛생활용품", "도예마을상사", "(주)누리텍스", "(주)밝은빛조명", "(주)대성가전", "우리무역(주)"]
LAST = ["김", "이", "박", "최", "정", "강", "조", "윤", "장", "임", "한", "오", "서", "신", "권", "황"]
FIRST = ["민준", "서연", "지우", "하은", "도윤", "수아", "예준", "지민", "서준", "하린", "현우", "유진", "지호", "다은",
         "준서", "채원"]
NOTES = {
    "changed-mind": ["생각해 보니 저희 집과 잘 안 어울려서 반품하고 싶어요.", "실수로 두 개를 주문했는데 하나만 필요해요."],
    "not-as-described": ["사진보다 색이 훨씬 어두워요.", "상품 페이지에 적힌 크기보다 작아요."],
    "defective": ["불량이 있어서 제대로 작동하지 않아요.", "제조 불량이 있어요."],
    "wrong-item": ["다른 색상을 주문했는데 이 제품이 왔어요.", "주문한 상품이 아닌 다른 상품이 왔어요."],
    "damaged-in-transit": ["상자가 찌그러져 있었고 안의 제품도 손상됐어요.", "받았을 때 이미 손상돼 있었어요."],
}
GRADE_WORDS = {"as-new": "새 상품 수준", "opened": "개봉됨", "damaged": "파손", "defective": "제품 불량",
               "missing-parts": "구성품 누락"}
INSPECTION_NOTES = {
    "as-new": {"any": ["미개봉, 미사용.", "미사용, 원래 포장 그대로."]},
    "opened": {"any": ["포장 개봉, 제품 깨끗함.", "1회 사용, 흔적 없음."], "care": ["개봉 후 일부 사용함."]},
    "damaged": {"device": ["사용 후 본체에 금이 감, 판매 불가."], "hard": ["사용 후 이 빠짐과 긁힘, 판매 불가."], "soft": ["얼룩과 찢어짐, 판매 불가."], "care": ["포장이 눌려 제품이 손상됨, 판매 불가."]},
    "defective": {"device": ["전원이 켜지지 않음, 고장 확인."], "hard": ["제조 불량 확인: 코팅 또는 유약 불량."], "soft": ["제조 불량 확인: 봉제선 풀림."], "care": ["제품 또는 포장의 제조 불량 확인."]},
    "missing-parts": {"device": ["상자에 부속품이 없음."], "lid": ["뚜껑 없음."], "set": ["세트 구성품이 모자람."]},
}
CLAIM_MSGS = {
    "cosmetic": ["받은 {item} 겉면에 긁힘이 있지만 사용에는 문제없어요.", "{item} 제품에 작은 이 빠짐이 있는데 쓸 수는 있어요."],
    "functional": ["{item} 제품이 파손된 채로 와서 제대로 쓸 수가 없어요.", "상자에서 꺼낸 {item} 제품에 금이 가 있어서 이대로는 못 쓰겠어요."],
    "destroyed": ["{item} 제품이 산산조각 난 채로 왔어요.", "상자를 열어 보니 {item} 제품이 완전히 부서져 있었어요."],
}
NOTICE = """{supplier}
단종 안내

수신: {store}
일자: {date}

아래 품번은 생산이 종료되었습니다. 해당 품번의 미출고 주문은 출고되지 않습니다.

품번          품명
{rows}

그동안의 거래에 감사드립니다.
"""
NOTICE_ROW = "{item}      {name}"
INSPECTION = """{store} 물류창고 반품 검수 기록
일자: {date}

반품 번호 | 주문 번호 | SKU | 상품명 | 수량 | 검수 결과 | 비고
{rows}
"""
INSPECTION_ROW = "{ret} | {order} | {sku} | {name} | {qty} | {grade} | {note}"
BULLET = "- "
PROMO_NAMES = {
    "seasonal": ["봄맞이 집단장 세일", "여름 식탁 페스타", "리넨 위크", "포근한 집 세일"],
    "flash1": ["하루 특가", "단 하루 타임세일"],
    "flash2": ["48시간 타임세일", "이틀 반짝 세일"],
    "coupon": ["신규 고객 쿠폰", "감사 쿠폰", "단골 고객 쿠폰"],
}
PROMO_LINES = {
    "flash": "{name}: 타임세일, {scope} {pct}, {span}, 코드 {code}",
    "seasonal-pct": "{name}: {scope} {pct}, {span}, 코드 {code}",
    "seasonal-fixed": "{name}: {scope} 상품 1개당 {amount} 할인, {span}, 코드 {code}",
    "coupon-fixed": "{name}: 주문 금액에서 {amount} 할인 쿠폰, {span}, 코드 {code}",
    "coupon-fixed-min": "{name}: {min} 이상 주문 시 {amount} 할인 쿠폰, {span}, 코드 {code}",
    "coupon-pct": "{name}: {min} 이상 주문 시 {pct} 쿠폰, {span}, 코드 {code}",
}
ADJUST_EMAIL = {
    "one": ["안녕하세요. {order_date}에 {items} 제품을 샀는데(주문번호 {order}) 지금 보니 가격이 내려갔네요. 차액을 돌려받을 수 있을까요?",
            "주문번호 {order}({order_date} 주문)로 {items} 제품을 구매했는데 그 뒤로 가격이 내렸어요. 차액 환불 부탁드립니다."],
    "one-noid": ["{order_date}에 {items} 제품을 주문했는데 지금 가격이 내렸어요. 차액을 환불받을 수 있을까요?"],
    "many": ["최근에 구매한 상품들({items} 등)의 가격이 내렸더라고요. 최근 주문을 확인하시고 차액을 돌려주세요."],
}
REQUESTS = {
    "price-update-up": ["공급업체가 가격을 올렸어요. 상품 운영 가이드에 따라 {scope} 가격을 {pct} 올려 주세요. 오늘은 {date}입니다.",
                        "{scope} 가격을 {pct} 인상해야 해요. 상품 운영 가이드대로 처리해 주세요. 오늘은 {date}입니다."],
    "price-update-down": ["이번 시즌에는 {scope} 가격을 {pct} 내리려고 해요. 상품 운영 가이드대로 처리해 주세요. 오늘은 {date}입니다.",
                          "{scope} 가격을 {pct} 인하해 주세요. 상품 운영 가이드를 따라 주시고요. 오늘은 {date}입니다."],
    "reorder": ["이번 주 재고 보충 부탁드려요. 재고가 부족한 상품은 상품 운영 가이드에 따라 공급업체에 발주해 주세요. 오늘은 {date}입니다."],
    "delist": ["{supplier}에서 단종 안내를 보내왔어요. {file} 파일로 저장해 두었습니다. 상품 운영 가이드에 따라 해당 상품을 처리해 주세요. 오늘은 {date}입니다."],
    "fulfillment": ["오늘 출고 처리 부탁드려요. 출고 대기 중인 주문을 상품 운영 가이드에 따라 하나씩 처리해 주세요. 오늘은 {date}입니다."],
    "promo-setup": ["마케팅팀에서 아래 두 가지 프로모션을 요청했어요.\n{lines}\n프로모션 정책에 맞게 설정해 주세요. 오늘은 {date}입니다."],
    "promo-audit": ["{d1}부터 {d2}까지 결제 화면의 가격 계산에 오류가 있었어요. 그 기간의 주문을 모두 프로모션 정책에 따라 확인하고, 더 많이 청구된 고객에게는 환불해 주세요. 오늘은 {date}입니다."],
    "price-adjust": ["고객 {customer} 님이 아래와 같이 문의했어요.\n\n\"{email}\"\n\n프로모션 정책에 따라 처리해 주세요. 오늘은 {date}입니다."],
    "return-authorize": ["대기 중인 반품 신청을 반품 정책에 따라 하나씩 승인하거나 거절해 주세요. 오늘은 {date}입니다."],
    "return-receive": ["오늘 이 반품들이 창고에 도착했어요. 검수 결과는 {file} 파일에 있습니다. 반품 정책에 따라 환불까지 처리해 주세요. 오늘은 {date}입니다."],
    "damage-claim": ["처리되지 않은 배송 중 파손 클레임을 반품 정책에 따라 모두 처리해 주세요. 오늘은 {date}입니다."],
}
