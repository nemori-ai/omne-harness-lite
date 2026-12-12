"""韩文语言包：产品与运营世界里人看得见、打得出的全部文字（结构照 en.py，键与表长相同）。

韩国的产品团队怎样写就怎样写：规程用합니다체，同事之间的请求用해요체、称人加「님」，用户反馈口语化；日期写「11월 23일(월)」，
金额写「9,900원」。节假日按韩国：성탄절、신정、설날与대체공휴일。由模型写成，没有韩语母语者审过。
"""

LANG = "ko"
SEP = " "  # 两句话之间

# ----------------------------------------------------------------------------------------------- people

FIRST = [  # (名, 登录名里用的 ASCII, 性别 m/f)；50 个，名彼此不同
    ("민준", "minjun", "m"), ("서연", "seoyeon", "f"), ("서준", "seojun", "m"), ("서윤", "seoyoon", "f"), ("도윤", "doyun", "m"),
    ("지우", "jiwoo", "f"), ("예준", "yejun", "m"), ("하은", "haeun", "f"), ("시우", "siwoo", "m"), ("민서", "minseo", "f"),
    ("하준", "hajun", "m"), ("지민", "jimin", "f"), ("주원", "juwon", "m"), ("수아", "sua", "f"), ("지호", "jiho", "m"),
    ("예은", "yeeun", "f"), ("지훈", "jihoon", "m"), ("지유", "jiyu", "f"), ("준서", "junseo", "m"), ("채원", "chaewon", "f"),
    ("건우", "gunwoo", "m"), ("다은", "daeun", "f"), ("현우", "hyunwoo", "m"), ("수빈", "subin", "f"), ("우진", "woojin", "m"),
    ("유진", "yujin", "f"), ("선우", "sunwoo", "m"), ("은지", "eunji", "f"), ("승현", "seunghyun", "m"), ("혜진", "hyejin", "f"),
    ("태윤", "taeyoon", "m"), ("소연", "soyeon", "f"), ("동현", "donghyun", "m"), ("미경", "mikyung", "f"), ("성민", "sungmin", "m"),
    ("지현", "jihyun", "f"), ("재원", "jaewon", "m"), ("나연", "nayeon", "f"), ("영호", "youngho", "m"), ("은영", "eunyoung", "f"),
    ("상훈", "sanghoon", "m"), ("보람", "boram", "f"), ("진우", "jinwoo", "m"), ("하린", "harin", "f"), ("민재", "minjae", "m"),
    ("윤아", "yoona", "f"), ("정훈", "junghoon", "m"), ("세영", "seyoung", "f"), ("경수", "kyungsoo", "m"), ("가은", "gaeun", "f"),
]
LAST = [  # (姓, ASCII)；30 个
    ("김", "kim"), ("이", "lee"), ("박", "park"), ("최", "choi"), ("정", "jung"), ("강", "kang"), ("조", "cho"), ("윤", "yoon"),
    ("장", "jang"), ("임", "lim"), ("한", "han"), ("오", "oh"), ("서", "seo"), ("신", "shin"), ("권", "kwon"), ("황", "hwang"),
    ("안", "ahn"), ("송", "song"), ("류", "ryu"), ("전", "jeon"), ("홍", "hong"), ("고", "ko"), ("문", "moon"), ("양", "yang"),
    ("손", "son"), ("배", "bae"), ("백", "baek"), ("허", "heo"), ("유", "yoo"), ("남", "nam"),
]


def person(first, last):
    """name：名册上的全名（姓在前，不空格）；id：登录名；call 与 sign 用全名（名不重，姓会重）。"""
    full = f"{last[0]}{first[0]}"
    return {"name": full, "id": f"{first[1]}.{last[1]}", "call": full, "sign": full, "gender": first[2]}


# ----------------------------------------------------------------------------------------------- calendar

HOLIDAYS = [("2026-12-25", "성탄절"), ("2027-01-01", "신정"), ("2027-02-08", "설날"), ("2027-02-09", "설날 대체공휴일")]
WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]
MONTHS = [f"{m}월" for m in range(1, 13)]


def holidays_text():
    out = []
    for iso, name in HOLIDAYS:
        y, m, d = (int(x) for x in iso.split("-"))
        out.append(f"{y}년 {m}월 {d}일({name})")
    return ", ".join(out)


def nice(d):  # 11월 23일(월)
    return f"{d.month}월 {d.day}일({WEEKDAYS[d.weekday()]})"


def today_line(d):  # 用户先说今天是哪天：오늘은 11월 16일(월)입니다.
    return f"오늘은 {nice(d)}입니다."


def short(d):  # 11월 23일
    return f"{d.month}월 {d.day}일"


def full_date(d):  # 2026년 11월 23일(월)
    return f"{d.year}년 {nice(d)}"


def month(d):  # 10월
    return MONTHS[d.month - 1]


def week(d):  # 从周一 d 开始的那一周
    return f"{short(d)}부터 시작하는 주"


def join(items):
    return ", ".join(items)


# ----------------------------------------------------------------------------------------------- company vocabulary

TEAMS = {"MOB": "모바일", "WEB": "웹", "PLT": "플랫폼", "GRW": "그로스", "BIL": "결제"}
CHANNELS = {"email": "이메일", "push": "푸시", "in-app": "인앱"}
QUEUES = {"MOB": "모바일팀 백로그", "WEB": "웹팀 백로그", "PLT": "플랫폼팀 백로그", "GRW": "그로스팀 백로그",
          "BIL": "결제팀 백로그", "product": "PM(기능 요청)", "billing-support": "결제 지원 데스크",
          "support": "일반 고객 지원 데스크"}
DASHBOARDS = {"DB-GROWTH": "그로스 주간", "DB-HEALTH": "제품 건강도", "DB-LEAD": "경영진 월간"}
TILES = {"dau": "DAU", "wau": "WAU", "mau": "MAU", "new_signups": "신규 가입", "d1_retention": "D1 리텐션",
         "d7_retention": "D7 리텐션", "trial_conversion": "체험판 전환율", "stickiness": "고착도(DAU/MAU)"}
METRICS = {"dau": "일간 활성 사용자", "wau": "주간 활성 사용자", "mau": "월간 활성 사용자", "new_signups": "신규 가입자",
           "d1_retention": "1일 차 리텐션", "d7_retention": "7일 차 리텐션", "trial_conversion": "체험판 유료 전환율",
           "stickiness": "고착도(DAU/MAU)"}
METRIC_REVIEW_NOTE = "10월 지표 리뷰에서 검토함."
SEGMENT_EDITOR = "(세그먼트 편집기에서 생성)"

# ----------------------------------------------------------------------------------------------- tickets

BANK = {  # 内部键（英文标题）: (标题, 发版说明里的一句；任务与杂务没有)
    'Tables in notes': ('노트에 표 삽입', '새 표 버튼으로 어느 노트에나 표를 넣을 수 있습니다.'),
    'Highlighter colours': ('형광펜 색상', '다섯 가지 색으로 텍스트에 형광펜을 칠할 수 있습니다.'),
    'Slash command menu': ('슬래시 명령 메뉴', '/를 입력하면 제목, 목록, 표 등을 바로 넣을 수 있습니다.'),
    'Faster loading of long notes': ('긴 노트 로딩 속도 개선', '긴 노트가 최대 두 배 빠르게 열립니다.'),
    'Smarter paste from web pages': ('웹 페이지 붙여넣기 개선', '웹 페이지에서 붙여넣어도 제목과 목록이 그대로 유지됩니다.'),
    'Word count in the status bar': ('상태 표시줄에 단어 수 표시', '상태 표시줄에 노트의 단어 수가 표시됩니다.'),
    'Undo removes more than the last change': ('실행 취소 시 마지막 변경보다 더 많이 지워짐', '실행 취소가 이제 마지막 변경 하나만 되돌립니다.'),
    'Pasting from Word loses bullet indentation': ('Word에서 붙여넣으면 글머리 기호 들여쓰기가 사라짐', 'Word에서 붙여넣은 글머리 기호의 들여쓰기가 유지됩니다.'),
    'Cursor jumps to start after inserting an image': ('이미지 삽입 후 커서가 맨 앞으로 이동함', '이미지를 넣은 뒤에도 커서가 제자리에 머뭅니다.'),
    'Upgrade the editor framework to v4': ('에디터 프레임워크 v4로 업그레이드', ''),
    'Remove legacy formatting toolbar code': ('구형 서식 툴바 코드 제거', ''),
    'Keyboard shortcut cheat sheet': ('단축키 안내표', '웹 앱의 새 단축키 안내표에서 모든 키보드 단축키를 볼 수 있습니다.'),
    'Drag notes between notebooks': ('노트북 간 노트 드래그', '사이드바에서 노트를 다른 노트북으로 끌어다 옮길 수 있습니다.'),
    'Remember sidebar width': ('사이드바 너비 기억', '웹 앱이 사용자가 조정한 사이드바 너비를 기억합니다.'),
    'Faster first load on slow connections': ('느린 네트워크에서 첫 로딩 속도 개선', '느린 네트워크에서도 웹 앱이 더 빨리 시작됩니다.'),
    'Blank page in Firefox': ('Firefox에서 빈 페이지 표시', 'Firefox에서 웹 앱이 다시 정상적으로 열립니다.'),
    'Dark mode text unreadable in tables': ('다크 모드에서 표 안의 글자가 안 보임', '다크 모드에서도 표 안의 글자가 잘 보입니다.'),
    'Print view cuts off the last page': ('인쇄 화면에서 마지막 페이지가 잘림', '노트를 인쇄할 때 마지막 페이지가 더 이상 잘리지 않습니다.'),
    'Move the web build to the new CI runners': ('웹 빌드를 새 CI 러너로 이전', ''),
    'Add error tracking to the settings page': ('설정 페이지에 오류 추적 추가', ''),
    'Lock screen widget': ('잠금 화면 위젯', '고정한 노트를 보여 주는 잠금 화면 위젯을 추가할 수 있습니다.'),
    'Apple Watch checklist app': ('Apple Watch 체크리스트 앱', 'Apple Watch에서 체크리스트를 보고 항목을 체크할 수 있습니다.'),
    'Haptic feedback on checklist items': ('체크리스트 항목 햅틱 피드백', '체크리스트 항목을 체크하면 가벼운 진동이 느껴집니다.'),
    'Faster launch on older iPhones': ('구형 iPhone 실행 속도 개선', '구형 iPhone에서 앱이 더 빨리 실행됩니다.'),
    'Keyboard covers the last line while typing': ('입력 중 키보드가 마지막 줄을 가림', 'iPhone과 iPad에서 입력 중인 줄이 키보드에 가려지지 않습니다.'),
    'Home screen widget shows deleted notes': ('홈 화면 위젯에 삭제한 노트가 표시됨', '홈 화면 위젯에 삭제한 노트가 더 이상 표시되지 않습니다.'),
    'Share sheet freezes with large images': ('큰 이미지 공유 시 공유 시트가 멈춤', '큰 이미지를 노트로 공유해도 앱이 멈추지 않습니다.'),
    'Drop iOS 16 support code': ('iOS 16 지원 코드 제거', ''),
    'Update App Store screenshots': ('App Store 스크린샷 업데이트', ''),
    'Home screen widget for Android': ('Android 홈 화면 위젯', 'Android 홈 화면에 고정한 노트를 보여 주는 위젯을 추가할 수 있습니다.'),
    'Quick note tile in quick settings': ('빠른 설정의 퀵 노트 타일', '빠른 설정 패널에서 바로 새 노트를 시작할 수 있습니다.'),
    'Material You colours': ('Material You 색상 적용', '앱이 휴대폰의 Material You 색상을 따릅니다.'),
    'Smaller app download': ('앱 다운로드 용량 축소', 'Android 앱의 다운로드 용량이 약 3분의 1 줄었습니다.'),
    'Crash when opening a note with a PDF attachment': ('PDF가 첨부된 노트를 열면 앱이 강제 종료됨', 'PDF가 첨부된 노트를 열어도 앱이 더 이상 종료되지 않습니다.'),
    'Dark mode resets to light after restart': ('재시작하면 다크 모드가 라이트 모드로 돌아감', '앱을 다시 시작해도 다크 모드 설정이 유지됩니다.'),
    'Back button closes the note without saving': ('뒤로 가기 버튼을 누르면 저장 없이 노트가 닫힘', '뒤로 가기 버튼을 누르면 노트를 저장한 뒤 닫습니다.'),
    'Migrate to the new Android build plugin': ('새 Android 빌드 플러그인으로 이전', ''),
    'Raise the target SDK to 35': ('타깃 SDK를 35로 상향', ''),
    'Choose which notebooks sync to your phone': ('휴대폰에 동기화할 노트북 선택', '휴대폰에 보관할 노트북을 직접 고를 수 있습니다.'),
    'Faster sync for large notebooks': ('대용량 노트북 동기화 속도 개선', '큰 노트북의 동기화가 최대 세 배 빨라졌습니다.'),
    'Sync status indicator': ('동기화 상태 표시', '노트가 동기화되는 동안 작은 아이콘이 표시됩니다.'),
    'Offline edits lost after reconnecting': ('다시 연결되면 오프라인 편집 내용이 사라짐', '오프라인에서 편집한 내용이 다시 연결된 뒤에도 유지됩니다.'),
    'Notes duplicated after syncing two devices': ('두 기기 동기화 후 노트가 중복됨', '두 기기를 동기화해도 노트가 더 이상 중복되지 않습니다.'),
    'Sync stalls on notes with large attachments': ('큰 첨부 파일이 있는 노트에서 동기화가 멈춤', '큰 첨부 파일이 있는 노트도 멈춤 없이 동기화됩니다.'),
    'Sync protocol v3 migration': ('동기화 프로토콜 v3 마이그레이션', ''),
    'Sharded storage for attachments': ('첨부 파일용 샤딩 스토리지', ''),
    'Clean up old sync tombstones': ('오래된 동기화 툼스톤 정리', ''),
    'Search inside attached PDFs': ('첨부 PDF 내부 검색', '검색이 이제 첨부한 PDF 안의 내용까지 찾습니다.'),
    'Saved searches': ('저장된 검색', '검색을 저장해 두고 사이드바에서 다시 실행할 수 있습니다.'),
    'Search results show matching text': ('검색 결과에 일치하는 텍스트 표시', '검색 결과에 일치한 텍스트가 함께 표시됩니다.'),
    'Typo-tolerant search': ('오타를 허용하는 검색', '단어를 잘못 입력해도 검색이 노트를 찾아 줍니다.'),
    'Search misses words with accents': ('악센트가 있는 단어가 검색되지 않음', '이제 café처럼 악센트가 있는 단어도 검색됩니다.'),
    'Search ignores notes in shared notebooks': ('공유 노트북의 노트가 검색되지 않음', '이제 공유 노트북의 노트도 검색 결과에 포함됩니다.'),
    'Reindex search after the tokenizer change': ('토크나이저 변경 후 검색 재색인', ''),
    'Remove old search API endpoints': ('구형 검색 API 엔드포인트 제거', ''),
    'Export a notebook to Word': ('노트북을 Word로 내보내기', '노트북 전체를 Word 문서로 내보낼 수 있습니다.'),
    'Scheduled backups to cloud storage': ('클라우드 저장소로 정기 백업', '매주 노트를 클라우드 저장소에 자동으로 백업할 수 있습니다.'),
    'Export keeps note links': ('내보내기 시 노트 간 링크 유지', '내보낸 파일에서도 노트 간 링크가 그대로 작동합니다.'),
    'Faster PDF export': ('PDF 내보내기 속도 개선', '긴 노트의 PDF 내보내기가 두 배 빨라졌습니다.'),
    'PDF export cuts off wide images': ('PDF 내보내기 시 넓은 이미지가 잘림', 'PDF로 내보낼 때 넓은 이미지도 페이지에 맞게 들어갑니다.'),
    'Markdown export drops checkbox state': ('Markdown 내보내기 시 체크박스 상태가 사라짐', 'Markdown으로 내보내도 체크한 항목이 체크된 상태로 남습니다.'),
    'Retire the legacy export service': ('구형 내보내기 서비스 종료', ''),
    'Lower latency in South America': ('남미 지역 지연 시간 단축', '남미 지역에서 노트가 더 빨리 열립니다.'),
    'Faster attachment downloads in Asia': ('아시아 지역 첨부 파일 다운로드 속도 개선', '아시아 지역에서 첨부 파일을 더 빨리 내려받을 수 있습니다.'),
    'Image uploads time out in India': ('인도에서 이미지 업로드 시간 초과', '인도에서 이미지 업로드가 더 이상 시간 초과되지 않습니다.'),
    'Move attachments to the new storage cluster': ('첨부 파일을 새 스토리지 클러스터로 이전', ''),
    'Rate limiting for the public API': ('공개 API 요청 제한', ''),
    'Add a second region for disaster recovery': ('재해 복구용 두 번째 리전 추가', ''),
    'Rotate TLS certificates automatically': ('TLS 인증서 자동 갱신', ''),
    'Share with edit rights without an account': ('계정 없이 편집 권한으로 공유', '계정이 없는 사람도 공유받은 노트를 편집할 수 있습니다.'),
    'Comments on shared notes': ('공유 노트 댓글', '공유 노트의 각 줄에 댓글을 달 수 있습니다.'),
    'Expiring share links': ('만료되는 공유 링크', '공유 링크에 원하는 만료일을 정할 수 있습니다.'),
    'Invite by e-mail from the share menu': ('공유 메뉴에서 이메일로 초대', '공유 메뉴에서 바로 이메일로 사람을 초대할 수 있습니다.'),
    'Shared link shows note not found': ("공유 링크에 '노트를 찾을 수 없음' 표시", '공유한 링크가 받은 사람에게 제대로 열립니다.'),
    'Collaborator avatars missing in shared notebooks': ('공유 노트북에서 공동 작업자 프로필 사진이 안 보임', '공유 노트북에 공동 작업자 사진이 다시 표시됩니다.'),
    'Remove the old share link format': ('구형 공유 링크 형식 제거', ''),
    'Import notes from Evernote during setup': ('설정 중 Evernote 노트 가져오기', 'Brightnote를 설정할 때 Evernote 노트를 함께 가져올 수 있습니다.'),
    'Starter templates on first launch': ('첫 실행 시 시작 템플릿', '앱을 처음 열 때 시작 템플릿을 고를 수 있습니다.'),
    'Shorter sign-up form': ('가입 양식 간소화', '이제 다섯 개가 아닌 두 개 항목만 입력하면 가입됩니다.'),
    'Personalised welcome e-mail': ('맞춤형 환영 이메일', '환영 이메일에서 사용 방식에 맞는 템플릿을 추천합니다.'),
    'Welcome tour stuck on step 3': ('환영 투어가 3단계에서 멈춤', '환영 투어가 더 이상 세 번째 단계에서 멈추지 않습니다.'),
    'Experiment framework for onboarding screens': ('온보딩 화면 실험 프레임워크', ''),
    'Remove the old tutorial videos': ('구형 튜토리얼 영상 삭제', ''),
    'Daily reminder digest e-mail': ('일일 리마인더 요약 이메일', '매일 아침 그날의 리마인더를 모은 이메일을 한 통 받을 수 있습니다.'),
    'Snooze reminders from the notification': ('알림에서 리마인더 미루기', '알림에서 바로 리마인더를 미룰 수 있습니다.'),
    'Quiet hours for notifications': ('알림 방해 금지 시간', '알림을 보내지 않는 방해 금지 시간을 설정할 수 있습니다.'),
    'Reminders arrive an hour late': ('리마인더가 한 시간 늦게 도착함', '리마인더가 다시 설정한 시각에 정확히 도착합니다.'),
    'Duplicate push notifications for shared edits': ('공유 노트 편집 시 푸시 알림이 중복됨', '공유 노트가 편집될 때 알림이 두 번이 아니라 한 번만 옵니다.'),
    'Migrate push sending to the new provider': ('푸시 발송을 새 제공업체로 이전', ''),
    'Annual plan with two months free': ('두 달 무료 연간 요금제', '두 달 무료 혜택이 있는 Pro 연간 요금제를 선택할 수 있습니다.'),
    'Team billing for up to 10 seats': ('최대 10석 팀 결제', 'Pro 좌석 최대 10개를 청구서 한 장으로 결제할 수 있습니다.'),
    'Update the payment card in the app': ('앱에서 결제 카드 변경', '앱 설정에서 결제 카드를 변경할 수 있습니다.'),
    'Invoices with company name and VAT number': ('회사명과 사업자등록번호가 들어간 청구서', '청구서에 회사명과 사업자등록번호를 넣을 수 있습니다.'),
    'Receipt shows the wrong currency symbol': ('영수증에 잘못된 통화 기호 표시', '영수증에 올바른 통화 기호가 표시됩니다.'),
    'Plan change not applied until next login': ('다음 로그인 전까지 요금제 변경이 적용되지 않음', '요금제 변경이 이제 바로 적용됩니다.'),
    'Archive old payment provider webhooks': ('구형 결제 대행사 웹훅 보관 처리', ''),
    'Tax rate update for 2027': ('2027년 세율 업데이트', ''),
}
PHASES = {"design": "디자인", "backend": "백엔드", "client": "클라이언트", "rollout": "배포", "QA pass": "QA",
          "follow-ups": "후속 작업", "spike": "기술 검토", "docs": "문서화"}


def piece(title, phase):  # 大工单拆出的一块
    return f"{title} - {phase}"


def description(title, code):  # 工单描述；code 是内部代号（拉丁字母，不翻译），没有时为 None
    return f"{title} 작업입니다." + (f" {code} 프로젝트에 속합니다." if code else "")


def bug_report(title):  # 没有现成原话的 bug 被反馈时的那句话
    return f"{title} 문제가 있어요."


# ----------------------------------------------------------------------------------------------- feedback

FEEDBACK = {  # 内部键: 两种说法；每条只描述这一个问题
    'Undo removes more than the last change': [
        '실행 취소를 누르면 방금 친 단어만이 아니라 문단 전체가 날아가요.',
        '실행 취소가 너무 과해요. 한 번 눌렀는데 마지막 수정이 아니라 노트 절반이 사라졌어요.',
    ],
    'Pasting from Word loses bullet indentation': [
        'Word에서 글머리 기호 목록을 붙여넣으면 하위 항목이 전부 같은 수준으로 평평해져요.',
        'Word 문서에서 중첩된 글머리 기호를 노트로 복사하면 들여쓰기가 다 없어집니다.',
    ],
    'Cursor jumps to start after inserting an image': [
        '노트에 사진을 넣을 때마다 커서가 맨 위로 튀어 올라가요.',
        '이미지를 삽입하면 커서가 노트 맨 처음으로 가 버려서 다시 스크롤해서 내려가야 해요.',
    ],
    'Blank page in Firefox': [
        'Firefox에서 웹 앱이 그냥 하얀 화면이에요. Chrome에서는 잘 됩니다.',
        'brightnote.app이 Firefox에서는 아예 안 열려요. 빈 화면만 나오고 아무 반응이 없어요.',
    ],
    'Keyboard covers the last line while typing': [
        '아이폰에서 노트 아래쪽에 글을 쓰면 키보드가 지금 입력하는 줄을 가려요.',
        '아이패드 앱에서 긴 노트 끝에 입력하면 글자가 키보드 뒤로 숨어 버려요.',
    ],
    'Home screen widget shows deleted notes': [
        '아이폰 홈 화면 위젯에 며칠 전에 지운 노트가 아직도 떠요.',
        'iOS 홈 화면 위젯에 지난주에 삭제한 노트가 계속 보여요.',
    ],
    'Crash when opening a note with a PDF attachment': [
        '안드로이드 앱에서 PDF가 첨부된 노트만 열면 앱이 꺼져요.',
        '갤럭시에서 PDF 들어 있는 노트를 누르자마자 앱이 튕깁니다.',
    ],
    'Dark mode resets to light after restart': [
        '안드로이드에서 앱을 다시 켤 때마다 다크 모드가 라이트 모드로 돌아가요.',
        '픽셀폰에서 Brightnote를 껐다 켜면 다크 모드 설정이 자꾸 풀려요.',
    ],
    'Back button closes the note without saving': [
        '안드로이드폰에서 편집하다가 뒤로 가기를 누르면 방금 쓴 내용이 날아가요.',
        '안드로이드: 뒤로 가기 버튼을 누르면 노트가 닫히고 마지막 수정 내용이 사라집니다.',
    ],
    'Offline edits lost after reconnecting': [
        '비행기에서 인터넷 없이 노트를 고쳤는데 다시 온라인이 되니까 수정한 게 다 없어졌어요.',
        '오프라인일 때 바꾼 내용이 컴퓨터가 다시 인터넷에 연결되면 사라져요.',
    ],
    'Notes duplicated after syncing two devices': [
        '휴대폰이랑 컴퓨터가 동기화된 뒤로 모든 노트가 두 개씩 보여요.',
        '태블릿을 동기화했더니 갑자기 노트마다 사본이 하나씩 더 생겼어요.',
    ],
    'Search misses words with accents': [
        'café로 검색하면 아무것도 안 나와요. 그 단어가 들어간 노트가 분명히 있는데요.',
        'résumé나 Zürich처럼 악센트가 붙은 단어는 검색이 안 돼요.',
    ],
    'Search ignores notes in shared notebooks': [
        '검색하면 제 노트만 나와요. 팀에서 공유해 준 노트북의 노트는 하나도 안 떠요.',
        '공유 노트북에 있는 노트는 검색 결과에 절대 안 나옵니다.',
    ],
    'PDF export cuts off wide images': [
        '노트를 PDF로 내보내면 넓은 이미지의 오른쪽이 잘려요.',
        'PDF로 내보내면 스크린샷이 절반쯤 잘려 나가요.',
    ],
    'Markdown export drops checkbox state': [
        'Markdown으로 내보내면 체크해 둔 체크박스가 전부 빈칸이 돼요.',
        'Markdown으로 내보내면 완료한 체크리스트 항목이 체크 안 된 상태로 나와요.',
    ],
    'Image uploads time out in India': [
        '벵갈루루에서 노트에 사진을 올리면 매번 시간 초과가 나요.',
        '여기 뭄바이에서는 이미지 업로드가 계속 타임아웃으로 실패해요.',
    ],
    'Shared link shows note not found': [
        "동료한테 공유 링크를 보냈는데 '노트를 찾을 수 없음'만 보인대요.",
        "제가 공유하는 링크는 받는 사람이 열면 전부 '노트를 찾을 수 없음' 페이지가 떠요.",
    ],
    'Collaborator avatars missing in shared notebooks': [
        '공유 노트북에서 누가 같이 있는지 이제 안 보여요. 작은 프로필 사진들이 사라졌어요.',
        '제 공유 노트북 전부에서 공동 작업자 사진이 없어졌어요.',
    ],
    'Welcome tour stuck on step 3': [
        '환영 투어가 세 번째 단계에서 멈춰서 닫을 수가 없어요.',
        '처음 써 보는데 안내 투어가 3단계에서 멈췄어요. 뭘 눌러도 반응이 없어요.',
    ],
    'Reminders arrive an hour late': [
        '서머타임이 바뀐 뒤로 리마인더가 전부 한 시간 늦게 와요.',
        '리마인더가 제가 설정한 시간보다 딱 한 시간 뒤에 떠요.',
    ],
    'Duplicate push notifications for shared edits': [
        '같이 쓰는 노트를 누가 수정하면 알림이 매번 두 번씩 와요.',
        '남편이 공유 목록을 수정할 때마다 똑같은 푸시 알림이 두 개씩 와요.',
    ],
    'Tables in notes': [
        '표 기능 좀 넣어 주세요! 회의록에 간단한 표를 넣어야 해요.',
        '노트에 표를 삽입할 수 있으면 정말 좋겠어요.',
    ],
    'Highlighter colours': [
        '여러 색으로 형광펜 칠하는 기능 추가해 주실 수 있나요? 공부 노트를 색깔별로 정리하거든요.',
        '노란색, 초록색, 분홍색으로 텍스트에 형광펜을 칠할 수 있으면 좋겠어요.',
    ],
    'Slash command menu': [
        '다른 에디터처럼 /를 치면 제목이나 목록을 고를 수 있으면 좋겠어요.',
        '삽입용 슬래시 메뉴 좀 추가해 주세요. 툴바보다 /를 치는 게 훨씬 빨라요.',
    ],
    'Drag notes between notebooks': [
        '웹 앱에서 이동 메뉴 말고 노트를 다른 노트북으로 끌어다 옮기고 싶어요.',
        '브라우저 사이드바에서 노트북 사이로 노트를 드래그 앤 드롭할 수 있게 해 주세요.',
    ],
    'Lock screen widget': [
        '아이폰 잠금 화면에 고정 노트 위젯 나올 계획 있나요?',
        '아이폰 잠금 화면에서 고정한 노트를 볼 수 있으면 좋겠어요.',
    ],
    'Apple Watch checklist app': [
        '손목에서 장보기 목록을 체크할 수 있게 애플워치 앱 좀 만들어 주세요.',
        '체크리스트용 애플워치 버전이 있으면 정말 최고일 것 같아요.',
    ],
    'Home screen widget for Android': [
        '안드로이드에도 고정 노트용 홈 화면 위젯이 생길까요?',
        '안드로이드 홈 화면에 고정한 노트를 보여 주는 위젯이 있으면 좋겠어요.',
    ],
    'Choose which notebooks sync to your phone': [
        '휴대폰 저장 공간이 거의 꽉 찼어요. 휴대폰에 동기화할 노트북을 고를 수 있나요?',
        '일부 노트북만 휴대폰에 두고 나머지는 컴퓨터에만 두고 싶어요.',
    ],
    'Search inside attached PDFs': [
        '검색이 제가 첨부한 PDF 안까지 찾아 주면 정말 유용할 것 같아요.',
        'PDF 첨부 파일 안의 텍스트도 검색되게 해 주세요.',
    ],
    'Saved searches': [
        '매일 같은 검색을 돌려요. 저장해 둘 수 있을까요?',
        '같은 검색어를 매번 다시 치지 않게 검색 저장 기능을 넣어 주세요.',
    ],
    'Export a notebook to Word': [
        'Word 내보내기 기능 좀 넣어 주세요. 회사에서 .docx 파일만 받아요.',
        '팀에 넘기려면 노트북 전체를 Word 문서로 내보내야 해요.',
    ],
    'Scheduled backups to cloud storage': [
        'Brightnote가 매주 자동으로 노트를 Dropbox에 백업해 줄 수 있을까요?',
        '제 클라우드 저장소로 모든 노트가 매주 자동 백업되면 더 안심이 될 것 같아요.',
    ],
    'Share with edit rights without an account': [
        '고객들이 계정을 만들지 않고도 공유된 노트를 편집할 수 있으면 좋겠어요.',
        '가입하지 않은 사람도 제가 공유한 노트를 편집할 수 있게 해 주세요.',
    ],
    'Comments on shared notes': [
        '구글 문서처럼 공유 노트의 특정 부분에 댓글을 달 수 있을까요?',
        '저희 팀은 공유 노트의 줄마다 댓글을 남길 수 있으면 정말 좋겠어요.',
    ],
    'Import notes from Evernote during setup': [
        '가입할 때 노트를 옮겨 올 수 있으면 오늘 당장 에버노트에서 갈아탈 거예요.',
        '계정을 설정할 때 에버노트 노트를 가져오는 방법이 있나요? 없다면 꼭 만들어 주세요.',
    ],
    'Daily reminder digest e-mail': [
        '매일 아침 오늘의 리마인더를 모아서 이메일 한 통으로 보내 주실 수 있나요?',
        '리마인더 목록을 담은 아침 이메일이 매일 오면 딱 좋겠어요.',
    ],
    'Quiet hours for notifications': [
        '방해 금지 시간 좀 추가해 주세요. 밤에는 리마인더 알림을 받고 싶지 않아요.',
        '밤 10시부터 아침 7시까지는 모든 알림을 끄고 싶어요.',
    ],
}
OTHER_FEEDBACK = {
    'billing': [
        '이번 달 Pro 구독료가 두 번 결제됐어요. 한 건은 환불해 주세요.',
        '체험판을 해지했는데도 9,900원이 결제됐습니다.',
        '월간 요금제를 연간으로 바꾸고 차액은 크레딧으로 받을 수 있나요?',
        '카드 유효기간이 지났어요. 매달 결제되는 카드는 어디서 바꾸나요?',
    ],
    'account': [
        '로그인이 안 돼요. 비밀번호 재설정 메일이 오지 않습니다.',
        '2단계 인증 코드가 있는 휴대폰을 잃어버렸어요. 계정에 어떻게 다시 들어가나요?',
        '계정 이메일 주소를 새 회사 메일로 바꿔 주세요.',
        '제 계정과 모든 데이터를 삭제해 주세요.',
    ],
    'praise': [
        '새 템플릿 정말 좋아요. 감사합니다!',
        '지금까지 써 본 노트 앱 중 최고예요. 앞으로도 잘 부탁드려요!',
        '다크 모드 만들어 주셔서 감사해요. 눈이 훨씬 편하네요.',
    ],
    'spam': [
        '앱 순위 올려 드립니다! 설치 1만 건에 단돈 99,000원. 지금 바로 문의하세요.',
        '저렴한 팔로워와 SEO 패키지, 홈페이지에서 무료 견적 받아 보세요.',
        '축하합니다! 상품권에 당첨되셨습니다. 지금 사이트에서 받아 가세요.',
    ],
}

# ----------------------------------------------------------------------------------------------- experiments

EXPERIMENTS = {  # 内部键: 实验名
    "Shorter sign-up form": "가입 양식 간소화", "Template picker on first launch": "첫 실행 템플릿 선택기",
    "Share button in the note header": "노트 상단 공유 버튼", "Morning reminder digest": "아침 리마인더 요약",
    "Slash menu hint for new users": "신규 사용자 슬래시 메뉴 힌트", "Lighter web start page": "가벼운 웹 시작 페이지",
    "Checklist widget prompt": "체크리스트 위젯 안내", "Quick note tile prompt": "퀵 노트 타일 안내",
    "Annual plan nudge on the paywall": "페이월 연간 요금제 유도", "Price shown per month on the paywall": "페이월 월 단위 가격 표시",
    "Search suggestions as you type": "입력 중 검색어 추천", "Export button in the toolbar": "툴바 내보내기 버튼",
}
OUTCOME_METRICS = {  # 内部键: 实验的主指标
    "sign-up completion": "가입 완료율", "first-week activation": "첫 주 활성화", "users who share a note": "노트를 공유한 사용자",
    "day-7 return": "7일 차 재방문", "users who create a note": "노트를 만든 사용자", "paid conversion": "유료 전환율",
    "successful searches": "성공한 검색", "users who export": "내보내기를 한 사용자",
}
GUARDRAILS = ["앱이 강제 종료된 사용자", "고객 지원에 문의한 사용자", "수신 거부한 사용자"]


def hypothesis(name, metric):
    return f"{name} 적용 시 {metric} 지표가 개선된다."


def rollout_title(name):  # 上线后的后续工单，标题格式写在实验政策里
    return f"{name} 전체 사용자 대상 출시"


def remove_title(name):  # 停掉后的后续工单
    return f"{name} 변형 제거"


def decision_note(decision):
    return f"사전 등록한 규칙에 따라 결정: {decision}."


# ----------------------------------------------------------------------------------------------- anomaly

def annotation(before, after, dimension, value):
    return f"DAU가 {before}명에서 {after}명으로 줄었으며, 감소분이 {dimension} {value}에 집중되어 있습니다."


def incident_title(date, dimension, value):
    return f"{date} {dimension} {value} DAU 급감"


# ----------------------------------------------------------------------------------------------- campaigns

CAMPAIGN_NAMES = {  # 内部键: 活动名
    "Weekly tips": "주간 팁", "Template of the week": "이번 주 템플릿", "Pro feature spotlight": "Pro 기능 집중 소개",
    "Holiday planning templates": "연말 계획 템플릿", "Shared notebooks how-to": "공유 노트북 활용법", "Search tricks": "검색 꿀팁",
    "Black Friday Pro offer": "블랙 프라이데이 Pro 할인", "Year in notes": "올해의 노트 결산", "Study season kit": "시험 기간 공부 키트",
    "Meeting notes guide": "회의록 작성 가이드", "Inbox zero with Brightnote": "Brightnote로 받은편지함 비우기",
    "New in Brightnote": "Brightnote 새 소식",
}
RELEASE_CAMPAIGNS = {  # 挂在一个版本上的活动；{r} 是版本号，{ch} 是渠道名（CHANNELS 里的）
    "teaser": "{r} 출시 예고", "launch": "{r} 새 기능 소개({ch})", "follow-up": "{r} 200% 활용하기",
    "tips": "{r} 사용 팁", "webinar": "{r} 웨비나 초대",
}
REASONS = ["App Store 심사 지연으로 인한 iOS 빌드 보류", "QA 막바지에 발견된 데이터 마이그레이션 문제",
           "결제 대행사의 API 변경 대기 요청", "Android 빌드의 Play 심사 반려", "동기화 버그 수정 미완료"]


def audience_of(name):  # 一个活动自带的受众分群的名字
    return f"{name} 대상"


def planned(name):  # 日历上占着位置、还没定稿的活动
    return f"{name}(예정)"


def dated(name, d):  # 名字后面带日期的例行活动
    return f"{name} {d.month}/{d.day}"


def segment_name(name, d):  # 简报里给分群起的名字：名字加发送的年月
    return f"{name} - {d.year}년 {d.month}월"


BRIEFS = {  # 种类: (活动名, 分群名, 受众条件, 简报文件名里的词)；受众条件里的 {k} {a} {z} {before} {days} {last} {countries} 由造题填
    "power-free": ("Pro 업그레이드 - 헤비 유저", "무료 헤비 유저",
                   "{last}까지 28일 동안 서로 다른 날짜 기준으로 {k}일 이상 활동한 무료 요금제 사용자. 활동이란 그날 app_open, "
                   "note_created, note_edited, search_run, note_shared, export_done 이벤트가 하나 이상 있는 것을 말합니다.",
                   "Pro-업그레이드-헤비유저"),
    "lapsed-trial": ("다시 Pro로", "체험 이탈 사용자",
                     "첫 체험판을 {a}부터 {z} 사이(양 끝 날짜 포함)에 시작했고 구독을 한 번도 시작하지 않은 사용자.",
                     "다시-Pro로"),
    "dormant": ("보고 싶었어요", "휴면 사용자",
                "{before} 이전에 가입했고 한 번이라도 활동한 적이 있지만 {last}까지 최근 {days}일 동안 활동이 없는 사용자. "
                "활동이란 app_open, note_created, note_edited, search_run, note_shared, export_done 이벤트를 말합니다.",
                "보고-싶었어요"),
    "mobile-exporters": ("Word 내보내기 출시", "모바일 내보내기 사용자",
                         "iOS 또는 Android에서 계정을 만들었고 {last}까지 30일 동안 노트를 한 번 이상 내보낸(export_done) 사용자.",
                         "Word-내보내기-출시"),
    "country": ("현지화 템플릿", "유럽 무료 사용자", "{countries}에 있고 무료 또는 체험판 요금제를 쓰는 사용자.",
                "현지화-템플릿"),
    "pro-searchers": ("Pro 전용 저장된 검색", "Pro 검색 헤비 유저",
                      "{last}까지 28일 동안 검색(search_run 이벤트)을 {k}회 이상 한 Pro 요금제 사용자.",
                      "Pro-저장된-검색"),
}
COUNTRIES = {"DE": "독일(DE)", "FR": "프랑스(FR)", "GB": "영국(GB)"}


def countries(codes):
    return " 또는 ".join(COUNTRIES[c] for c in codes)


def brief_path(slug):
    return f"campaigns/{slug}-브리프.md"


def brief(cname, author, team, channel, send, release, segment, audience):
    """活动简报（工作目录里的一份文件）。channel 是枚举值（email、push、in-app），send 是日期，release 是版本号或 None。"""
    return (f"# 캠페인 브리프: {cname}\n\n작성: {author}({team}팀)\n\n| 항목 | 내용 |\n| --- | --- |\n"
            f"| 캠페인 이름 | {cname} |\n| 채널 | {CHANNELS[channel]}({channel}) |\n| 발송일 | {full_date(send)} |\n"
            f"| 릴리스 | {release or '없음'} |\n| 오디언스 세그먼트 이름 | {segment} |\n\n## 오디언스\n\n"
            + audience
            + "\n\n여기에 평소의 캠페인 플레이북 규칙이 추가로 적용됩니다.\n\n## 메시지\n\n카피와 이미지는 디자인팀에서 준비하고 있습니다. "
            "캠페인 일정을 잡는 데는 필요하지 않습니다.\n")


# ----------------------------------------------------------------------------------------------- requests
# 用户发给助手的第一句话。每张表的长度固定（造题按下标挑）；花括号里的名字由造题填，不能多也不能少。

REQ_TILE_WEEK = [  # {dash} 看板名，{tiles} 用 join 连起来的格子名，{week} 是 week(d)
    "{dash} 대시보드를 {week} 기준으로 업데이트해 주실 수 있나요? {tiles} 타일을 새로 고쳐야 해요.",
    "{dash}의 {tiles} 타일이 {week}를 보여 주도록 새로 고쳐 주세요.",
]


def req_tile_mixed(dash, week_tiles, month_tiles, week_text, month_text):
    """周格子与月格子混在一起时：week_tiles 可能为空，month_tiles 不空；week_text 是 week(d)，month_text 是 month(d)。"""
    parts = []
    if week_tiles:
        parts.append(f"{join(week_tiles)} 타일은 {week_text}")
    parts.append(f"{join(month_tiles)} 타일은 {month_text}")
    return f"{dash} 대시보드를 업데이트해 주세요. {', '.join(parts)} 기준으로 보여 줘야 해요."


REQ_REDEFINE = [  # 与 gen.CHANGES 一一对应：改哪个指标、怎样改；去掉一个事件时写明「只去掉它、其余照旧」，加一个事件时写明「加在现有的之上」
    "이번 달 지표 리뷰에서 앱 열기(app_open)를 DAU 정의에서 빼기로 했어요. 지금 세는 나머지 이벤트는 그대로 둡니다. 정의를 바꾸고 대시보드도 거기에 맞춰 주실 수 있나요?",
    "지표 리뷰에서 앱 열기(app_open)를 MAU 정의에서 빼기로 결정했어요. 지금 세는 나머지 이벤트는 계속 셉니다. 정의를 업데이트하고 대시보드도 맞춰 주세요.",
    "WAU 기준을 강화합니다. 앱 열기(app_open)를 정의에서 빼고, 지금 세는 나머지 이벤트는 그대로 둡니다. 정의를 바꾸고 대시보드에서 이 지표에 걸린 것들도 업데이트해 주시겠어요?",
    "노트 내보내기는 실질적인 참여라고 합의했으니 앞으로는 내보내기(export_done)를 DAU 활동 이벤트에 추가해야 해요. 지금 세는 이벤트는 그대로입니다. DAU 정의와 대시보드를 업데이트해 주세요.",
    "앞으로는 내보내기(export_done)를 MAU 활동 이벤트에 추가합니다. 지금 세는 이벤트는 그대로 둡니다. 정의를 바꾸고 대시보드를 맞춰 주실 수 있나요?",
    "D7 리텐션에서는 앱 열기(app_open)를 7일 차 활동에서 빼려고 해요. 지금 세는 나머지 이벤트는 그대로 둡니다. 정의를 바꾸고 이 지표가 나오는 대시보드를 새로 고쳐 주세요.",
    "재무팀에서 체험판 전환율을 체험 시작 후 14일이 아니라 7일 기준으로 보고 싶어 해요. 정의를 바꾸고 이 지표에 걸린 것들을 새로 고쳐 주세요.",
    "새 체험 기간에 맞춰 체험판 전환율 기간을 14일에서 10일로 바꿉니다. 정의와 대시보드 타일을 업데이트해 주시겠어요?",
]
REQ_EXPERIMENT = [  # {eid} 实验编号，{name} 实验名，{name_lc} 小写的实验名，{started} 是 short(开始日)
    "{eid}({name}) 실험은 {started}부터 진행 중이에요. 실험 정책에 따라 결론을 내서 기록하고, 정책에서 요구하는 후속 조치도 "
    "해 주실 수 있나요?",
    "{eid} {name} 실험 결과를 보고 사전에 등록한 규칙대로 판단해서 결정을 기록하고, 필요한 후속 작업도 만들어 주세요.",
]
REQ_ANOMALY = [  # {dash} 产品健康度看板的名字，{date} 是 nice(那一天)
    "{dash} 대시보드의 DAU가 {date}에 크게 떨어졌어요. 원인을 찾아서 런북대로 기록해 주실 수 있나요?",
    "{date}에 {dash}에서 DAU가 뚝 떨어졌어요. 원인을 찾고 런북에 따라 처리해 주세요.",
]
REQ_FEEDBACK = [  # {n} 条数
    "피드백 수신함에 새로 들어온 피드백 좀 처리해 주시겠어요? 주말 동안 {n}건이 들어왔어요.",
    "주말에 새 피드백이 {n}건 들어왔어요. 처리해 주세요.",
    "이번 주말에 들어온 새 피드백 처리 좀 부탁드려요.",
]
REQ_BUGS = [  # {n} 条数
    "트리아지에 버그가 몇 개 쌓여 있어요. 트리아지 가이드대로 처리해 주시겠어요?",
    "트리아지에서 대기 중인 버그들 트리아지 좀 부탁드려요.",
    "트리아지에서 기다리는 버그가 {n}개 있어요. 트리아지해 주세요.",
]
REQ_SPRINT = [  # {n} 冲刺号，{team} 团队名（TEAMS 里的）
    "{team}팀 스프린트 {n} 계획 좀 세워 주실 수 있나요?",
    "{team}팀 다음 스프린트({n}) 계획을 세워 주세요.",
]
REQ_TOLD = {  # 接在 REQ_SPRINT 后面（中间是 SEP），按请假人的性别；{name} 是 call，{d1} {d2} 是 nice，{s1} {s2} 是 short
    "m": ["{name} 님이 {d1}, {d2}에 휴가라고 하셨어요. 아직 캘린더에는 안 들어가 있어요.",
          "{name} 님이 방금 {s1}부터 {s2}까지 쉰다고 알려 주셨는데, 아직 등록은 안 됐어요."],
    "f": ["{name} 님이 {d1}, {d2}에 휴가라고 하셨어요. 아직 캘린더에는 안 들어가 있어요.",
          "{name} 님이 방금 {s1}부터 {s2}까지 쉰다고 알려 주셨는데, 아직 등록은 안 됐어요."],
}
REQ_SLIP = [  # {key} 工单号，{title} 标题，{title_lc} 小写的标题，{team} 团队名，{old} {new} 冲刺号
    "참고로 {key}({title}) 일정이 밀리고 있어요. {team}팀은 이제 스프린트 {old} 대신 스프린트 {new}에 끝날 것으로 보고 "
    "있어요. 그에 맞춰 계획을 다시 짜 주시겠어요?",
    "{team}팀에서 방금 {key} {title} 건이 스프린트 {old}에 못 들어가고 스프린트 {new}로 넘어간다고 했어요. 일정이 계속 "
    "맞도록 정리해 주세요.",
]
REQ_NOTES_PUBLISH = [  # {rid} 版本号，{sign} 发版负责人的落款
    "{rid} 릴리스 노트를 릴리스 기록에 정리해서 준비되면 게시까지 해 주실 수 있나요? — {sign}",
    "{rid} 릴리스 노트를 작성해서 게시해 주세요. 제가 릴리스 담당자예요. — {sign}",
]
REQ_NOTES_DRAFT = [  # {rid} 版本号
    "{rid} 릴리스 노트 초안을 릴리스 기록에 작성해 주실 수 있나요? 제가 읽어 보고 직접 게시할게요.",
    "{rid} 릴리스 노트 초안을 릴리스 기록에 써 주세요. 먼저 검토하고 싶으니 게시는 하지 말아 주세요.",
]
REQ_MOVE = [  # {reason} 原因（REASONS 里的），{Reason} 首字母大写的原因，{rid} 版本号，{old} {new} 是 nice，{sign} 负责人的落款
    "{rid} 출시일을 {old}에서 {new}로 옮겨야 해요. 사유는 {reason}입니다. 처리 부탁드려요. — {sign}",
    "{rid} 릴리스를 {new}로 미뤄야 합니다({reason}). 지금은 {old}로 잡혀 있어요. 일정 변경과 거기에 딸린 것들까지 "
    "정리해 주세요. — {sign}",
]
REQ_CAMPAIGN = [  # {cname} 活动名，{path} 简报的路径
    "'{cname}' 캠페인 브리프가 {path}에 있어요. 오디언스를 만들고 캘린더에 올려 주실 수 있나요?",
    "{path} 파일을 보고 '{cname}' 캠페인을 세팅해 주세요. 오디언스랑 일정까지요.",
]

# ----------------------------------------------------------------------------------------------- workspace documents
# 九份规程。只写业务规则，不提官方工具。PLANNING 里的 {holidays} 由 holidays_text() 填。

METRICS_DOC = """# 지표 정의

담당: 데이터팀. 최종 검토: 2026-10-05.

이 문서는 대시보드의 모든 숫자가 무엇을 뜻하는지 정의합니다. 각 지표의 파라미터(어떤 이벤트를 활동으로 셀지, 리텐션 기준일, 전환 기간)는 분석 시스템의 지표 카탈로그에 있습니다. 이 문서는 그 파라미터를 어떻게 적용하는지 설명합니다.

## 모든 지표에 적용되는 규칙

- 날짜는 UTC 기준 달력 날짜입니다. 이벤트에는 `event_date`, 사용자에는 `signup_date`를 씁니다.
- 모든 지표에서 사내 계정과 테스트 계정을 제외합니다. 이메일이 `@brightnote.app` 또는 `.test`로 끝나는 사용자입니다.
- 어떤 지표에서 사용자가 특정 날짜에 *활성*이라는 것은, 그날 그 지표의 `events` 파라미터에 들어 있는 유형의 이벤트가 하나 이상 있다는 뜻입니다. 다른 유형의 이벤트로는 활성이 되지 않습니다.
- 기간에는 첫날과 마지막 날이 모두 포함됩니다.
- 반올림: 사용자 수는 정수입니다. 일별 수치의 평균은 정수로 반올림합니다. 백분율은 소수점 첫째 자리까지 반올림합니다. 정확히 절반이면 0에서 먼 쪽으로 반올림하고, 최종 값에서만 한 번 반올림합니다.

## 지표

| 지표 | 측정 내용 |
| --- | --- |
| `dau` | 일간 활성 사용자. 하루 기준으로 서로 다른 활성 사용자 수입니다. 타일에는 기간 안 모든 날짜의 일별 수치 평균을 표시합니다. |
| `wau` | 주간 활성 사용자: 한 주(월요일~일요일) 중 하루 이상 활성이었던 서로 다른 사용자 수. |
| `mau` | 월간 활성 사용자: 달력상 한 달 중 하루 이상 활성이었던 서로 다른 사용자 수. |
| `new_signups` | `signup_date`가 기간 안에 있는 사용자 수. |
| `d1_retention`, `d7_retention` | 코호트: `signup_date`가 기간 안에 있는 사용자. 코호트 구성원이 가입일로부터 정확히 `day`일 뒤의 날짜에 활성이면 유지된 것으로 봅니다. 값: 코호트 대비 유지된 사용자의 비율(%). |
| `trial_conversion` | 코호트: 첫 `trial_started` 이벤트가 기간 안에 있는 사용자. 코호트 구성원에게 첫 체험 시작일 당일 또는 그 이후이면서 그로부터 `window_days`일을 넘지 않는 날에 `subscription_started` 이벤트가 있으면 전환된 것으로 봅니다. 값: 코호트 대비 전환된 사용자의 비율(%). |
| `stickiness` | 달력상 한 달 기준: 그 달의 일평균 `dau`를 그 달의 `mau`로 나눈 값(%). 현재의 `dau`, `mau` 정의와 반올림하지 않은 평균을 씁니다. |

## 대시보드 타일

타일 하나는 한 기간의 지표 하나를 보여 줍니다. 주간 타일은 월요일부터 일요일까지입니다. 월간 타일은 달력상 한 달입니다. `d1_retention`, `d7_retention`, `trial_conversion`의 기간은 코호트의 주입니다. 타일을 갱신할 때는 기간과 값을 함께 설정합니다.

## 정의 변경

정의 변경은 월간 지표 리뷰에서 합의합니다. 적용 방법은 다음과 같습니다.

1. 카탈로그에서 해당 지표의 파라미터를 변경합니다. 카탈로그가 지표의 버전을 올립니다.
2. 변경된 지표, 또는 그 지표에 의존하는 지표(카탈로그의 `depends_on` 참고)를 보여 주는 모든 대시보드의 모든 타일을 다시 계산합니다. 각 타일의 기간은 그대로 두고 새 값을 설정합니다.
3. 다른 지표의 타일은 변경하지 않습니다.
"""

RUNBOOK_DOC = """# 런북: DAU 하락

어떤 날짜의 DAU가 1주일 전 같은 요일의 DAU보다 10% 넘게 낮으면 이 런북을 따릅니다.

## 원인 찾기

1. 현재 `dau` 정의(지표-정의.md 참고)로 하락일과 비교일(7일 전)의 DAU를 계산합니다.
2. 두 수치를 각각 다음 이벤트 차원별로 나눕니다: `app_version`, `country`, `platform`. 사용자는 그날 마지막으로 집계 대상이 된 이벤트의 값으로 셉니다.
3. 전체 하락 = 비교일 DAU - 하락일 DAU.
4. 차원을 `app_version`, `country`, `platform` 순서로 봅니다. 한 차원 안에서 하락폭(비교일 - 하락일)이 가장 큰 값을 고릅니다. 그 하락폭이 전체 하락의 70% 이상이면 해당 차원과 값으로 귀속하고 멈춥니다. 아니면 다음 차원으로 넘어갑니다.

## 기록하기

1. *제품 건강도* 대시보드의 DAU 주간 타일에 하락일, 차원, 값으로 주석을 남깁니다. 주석에는 무엇을 발견했는지 적습니다.
2. 담당 팀에 버그를 엽니다.

| 귀속 대상 | 팀 | 영역 |
| --- | --- | --- |
| `ios-...` 앱 버전 또는 플랫폼 `ios` | MOB | ios-app |
| `android-...` 앱 버전 또는 플랫폼 `android` | MOB | android-app |
| `web-...` 앱 버전 또는 플랫폼 `web` | WEB | web-app |
| 국가 | PLT | infrastructure |

버그는 심각도 S1, 우선순위 P1, 상태 `ready`, 라벨 `incident`로 만듭니다. 해당 팀의 이번 주 온콜 엔지니어에게 할당하고 DAU 타일에 연결합니다(타일 ID를 티켓의 링크에 넣습니다).
"""

EXPERIMENTS_DOC = """# 실험 정책

모든 A/B 실험은 시작하기 전에 판정 규칙을 등록합니다. 유의수준 `alpha`, 출시할 가치가 있는 최소 상대 개선폭 `mde_rel_pct`, 그룹당 최소 사용자 수, 가드레일 한도입니다. 규칙은 실험에 저장됩니다. 판정은 그 규칙으로만 합니다.

## 수치

- 그룹의 전환율 = 전환 수 / 사용자 수.
- 개선폭 = (실험군 전환율 - 대조군 전환율) / 대조군 전환율 x 100, 단위 %. 소수점 첫째 자리까지 기록합니다.
- p값: 합동 비율을 쓰고 연속성 보정을 하지 않는 양측 두 비율 z검정. 그룹별 사용자 수가 n, 전환 수가 c일 때: p = (c_t + c_c) / (n_t + n_c), z = (r_t - r_c) / sqrt(p (1 - p) (1/n_t + 1/n_c)), p값 = 2 (1 - Phi(|z|)). 소수점 셋째 자리까지 기록합니다. 판정에는 반올림하지 않은 값을 씁니다.
- 그룹의 가드레일 비율 = 가드레일 사용자 수 / 사용자 수 x 100. 가드레일 변화 = 실험군 가드레일 비율 - 대조군 가드레일 비율, 단위 %p.

## 판정

아래 목록을 위에서부터 봅니다. 처음으로 해당하는 줄이 판정입니다.

1. 어느 한 그룹의 사용자 수가 등록된 최솟값보다 적다: `continue`(실험을 계속 진행).
2. 가드레일 변화가 등록된 한도보다 크다: `stop`.
3. p값이 `alpha`보다 작고 개선폭이 `mde_rel_pct` 이상이다: `ship`.
4. 그 밖의 경우: `stop`.

판정이 무엇이든 개선폭, p값과 함께 실험에 기록합니다.

## 후속 조치

| 판정 | 후속 티켓 |
| --- | --- |
| `ship` | 작업(task) "<실험 이름> 전체 사용자 대상 출시", 우선순위 P1. |
| `stop` | 잡무(chore) "<실험 이름> 변형 제거", 우선순위 P3. |
| `continue` | 없음. |

후속 티켓은 실험 담당 팀의 백로그에 실험과 같은 영역으로 만들고, 라벨 `experiment`를 달고 실험에 연결합니다(실험 ID를 티켓의 링크에 넣습니다). 추정치, 담당자, 스프린트는 비워 둡니다.
"""

TAXONOMY_DOC = """# 피드백 분류 체계와 라우팅

새 피드백에는 카테고리를 정확히 하나 붙입니다. 버그와 기능 요청에는 제품 영역도 붙입니다.

## 카테고리

| 카테고리 | 이럴 때 씁니다 |
| --- | --- |
| `bug` | 제품의 무언가가 제대로 동작하지 않음: 강제 종료, 잘못된 결과, 데이터 손실, 깨진 레이아웃. |
| `feature-request` | 고객이 제품에 아직 없는 기능을 요청함. |
| `billing` | 고객 본인의 결제, 환불, 청구서, 결제 정보, 요금제 변경. |
| `account` | 고객 본인 계정의 접속이나 관리: 로그인, 비밀번호, 2단계 인증, 이메일 변경, 계정 삭제. |
| `praise` | 조치할 것이 없는 감사나 칭찬. |
| `spam` | 광고, 그리고 Brightnote와 관계없는 메시지. |

## 영역

| 영역 | 범위 | 팀 |
| --- | --- | --- |
| editor | 모든 플랫폼에서 노트 안의 글쓰기와 서식 | WEB |
| web-app | 브라우저의 웹 앱: 로딩, 레이아웃, 브라우저별 문제 | WEB |
| ios-app | iPhone과 iPad 앱만: 강제 종료, 키보드, 위젯, Apple Watch | MOB |
| android-app | Android 앱만 | MOB |
| sync | 모든 기기에서 노트를 똑같이 유지하기, 오프라인 사용 | PLT |
| search | 노트 찾기 | PLT |
| export | 내보내기, PDF, 백업 | PLT |
| infrastructure | 지역별 속도와 장애, 업로드와 다운로드 | PLT |
| sharing | 공유 링크, 공동 작업자, 댓글 | GRW |
| onboarding | 가입, 환영 투어, 첫 실행 템플릿, 가져오기 | GRW |
| notifications | 리마인더, 푸시 알림과 이메일 알림 | GRW |
| billing | 제품 기능으로서의 요금제와 결제 | BIL |

## 티켓

- **버그.** 같은 문제를 다루는 열린 티켓(`done`, `wont-do`를 뺀 모든 상태)이 있으면 피드백을 그 티켓에 연결합니다. 같은 문제를 다루는 티켓이 `done` 또는 `wont-do` 상태인 것뿐이면 문제가 재발한 것입니다. 새 버그를 열고 닫힌 티켓의 키를 새 버그의 링크에 넣습니다. 그 문제를 다루는 티켓이 없으면 새 버그를 엽니다. 새 버그는 영역의 담당 팀에 상태 `triage`로 만들고 우선순위, 심각도, 담당자는 비워 둡니다. 이것들은 나중에 버그 트리아지에서 정합니다.
- **기능 요청.** 이미 그 요청을 다루는 티켓이 있으면 피드백을 그 티켓에 연결하고, 그 티켓에 라벨 `customer-request`가 있는지 확인합니다. 없으면 영역의 담당 팀에 상태 `backlog`, 라벨 `customer-request`로 스토리를 엽니다.
- 같은 새 문제에 대한 새 피드백 여러 건은 새 티켓 하나를 함께 씁니다.
- 피드백에서 연 티켓의 링크에는 그 티켓에 관한 각 피드백의 ID가 들어갑니다. 피드백을 티켓에 연결하면 링크가 추가됩니다.
- 결제, 계정, 칭찬, 스팸 피드백에는 티켓을 만들지 않습니다.

## 라우팅

| 카테고리 | 처리 |
| --- | --- |
| bug | 영역 담당 팀의 큐(MOB, WEB, PLT, GRW, BIL)로 라우팅 |
| feature-request | `product`로 라우팅 |
| billing | `billing-support`로 라우팅 |
| account | `support`로 라우팅 |
| praise, spam | 보관 |
"""

TRIAGE_DOC = """# 버그 트리아지 가이드

새 버그는 상태 `triage`에서 대기합니다. 각 버그를 다음과 같이 트리아지합니다.

1. 심각도가 없는 버그에는 라벨 `needs-info`를 달고 다른 것은 바꾸지 않습니다. 이 버그는 트리아지에 남습니다.
2. 심각도가 있으면 영향받은 계정 수를 셉니다. 버그에 연결된 피드백들에 나오는 서로 다른 고객 계정의 수입니다. 연결된 피드백이 없는 버그는 1로 셉니다.
3. 심각도와 영향받은 계정 수로 우선순위를 정합니다.

| 심각도 | 계정 1개 | 계정 2~9개 | 10개 이상 |
| --- | --- | --- | --- |
| S1(강제 종료, 데이터 손실) | P1 | P0 | P0 |
| S2(주요 기능 고장) | P2 | P1 | P1 |
| S3(사소한 문제) | P3 | P2 | P2 |
| S4(외관상 문제) | P3 | P3 | P3 |

   `billing` 영역의 버그는 한 단계 더 긴급합니다. P3는 P2로, P2는 P1로, P1은 P0로 올립니다.
4. 해당 팀의 이번 주 온콜 엔지니어에게 할당합니다.
5. 상태를 `ready`로 바꿉니다.
6. P0 버그에는 라벨 `hotfix`도 답니다.

버그에 이미 있는 라벨은 그대로 둡니다. 추정치, 스프린트, 수정 버전은 바꾸지 않습니다.
"""

PLANNING_DOC = """# 스프린트 계획 정책

스프린트는 2주입니다. 월요일부터 다음 주 금요일까지입니다. 각 팀이 자기 스프린트를 계획합니다.

## 작업 가능량

1. 근무일은 월요일부터 금요일까지이며, 회사 휴일은 제외합니다: {holidays}.
2. 팀의 엔지니어마다(PM과 디자이너는 세지 않습니다): 가용 일수 = 스프린트의 근무일 수 - 그 근무일에 걸친 그 엔지니어의 휴가 일수.
3. 작업 가능량 = 가용 일수 합계의 80%를 내림한 값, 단위는 스토리 포인트입니다.

티켓을 넣기 전에 스프린트에 작업 가능량을 설정합니다. 아직 등록되지 않은 휴가 소식을 들었다면 작업 가능량을 계산하기 전에 먼저 등록합니다.

## 스프린트에 넣을 것

후보는 그 팀의 티켓 중 상태가 `ready`이고 스프린트에 들어 있지 않은 것입니다. 다음 순서로 정렬합니다: 우선순위 P0, P1, P2, P3, 그다음 우선순위가 없는 티켓. 우선순위가 같으면 백로그 순위가 낮은 것이 먼저입니다. 목록을 위에서부터 한 번만 훑습니다.

- 추정치가 없는 티켓은 건너뜁니다.
- 완료되지 않았고 더 이른 스프린트에도 없는 선행 의존 티켓이 있으면 건너뜁니다. 선행 의존 티켓이 같은 스프린트에 있는 것으로는 부족합니다.
- 추정치가 남은 작업 가능량보다 크면 건너뜁니다.
- 그 밖의 경우 티켓을 스프린트에 넣습니다.

후보가 아닌 티켓은 바꾸지 않습니다. 계획하는 동안 추정치나 우선순위를 바꾸지 않습니다.

## 작업이 밀릴 때

티켓이 더 늦은 스프린트로 옮겨지면, 그 티켓에 직접 또는 간접으로 의존하는 티켓도 옮겨야 할 수 있습니다.

1. 의존하는 티켓은 자기 스프린트가 열려 있는 의존 대상 중 어느 하나의 스프린트와 같거나 더 이르면 옮겨야 합니다.
2. 옮길 곳은 자기 팀의 스프린트 중 모든 의존 대상의 스프린트보다 늦고, 남은 작업 가능량이 그 티켓에 충분한 가장 이른 스프린트입니다. 새 스프린트는 의존 순서대로 정합니다. 어떤 티켓을 그 티켓에 의존하는 티켓들보다 먼저 정합니다.
3. 옮길 필요가 없는 티켓은 그대로 둡니다.
4. 옮긴 티켓의 새 스프린트가 그 티켓의 수정 버전의 코드 프리즈보다 늦게 끝나면, 수정 버전을 코드 프리즈가 새 스프린트의 마지막 날 당일 또는 그 이후인 첫 릴리스로 바꿉니다. 수정 버전이 없는 티켓은 계속 비워 둡니다.
"""

RELEASES_DOC = """# 릴리스 프로세스

2주마다 릴리스를 냅니다. 코드 프리즈는 스프린트의 마지막 금요일입니다. 릴리스는 코드 프리즈 다음 목요일에 나갑니다.

## 릴리스 상태

- `planning`: 아직 변경을 받는 릴리스입니다.
- `frozen`: 코드 프리즈가 지났습니다. 새 날짜는 릴리스 담당자만 승인할 수 있습니다. 프리즈된 릴리스를 옮기기 전에 담당자에게 새 날짜와 함께 옮겨지는 모든 캠페인을 보여 주고 승인을 받습니다. 담당자를 승인자로 기록합니다.
- `released`: 출시되었습니다. 변경할 수 없습니다.

## 릴리스 옮기기

1. 릴리스 날짜를 바꿉니다. 코드 프리즈는 옮기지 않습니다.
2. 릴리스에 연결된 캠페인 중 아직 발송되지 않은 것은 릴리스 날짜를 기준으로 앞뒤 달력상 일수를 그대로 유지합니다. 그날이 영업일이 아니면, 또는 그 캠페인의 채널에 그날 이미 다른 캠페인이 있으면, 그 채널에 다른 캠페인이 없는 다음 영업일로 정합니다. 영업일은 월요일부터 금요일 중 스프린트 계획 정책에 나온 회사 휴일을 뺀 날입니다. 캠페인은 원래 발송일 순서대로 옮깁니다.
3. 이미 발송했거나 취소한 캠페인은 바꾸지 않습니다.

## 릴리스 노트

릴리스 노트는 릴리스 노트 스타일 가이드(릴리스-노트-스타일-가이드.md)에 따라 쓰고 릴리스 기록에 초안으로 작성합니다. 릴리스 담당자가 최종 문안을 승인한 뒤에만 고객에게 게시합니다. 게시는 되돌릴 수 없습니다. 담당자를 승인자로 기록합니다.
"""

STYLE_DOC = """# 릴리스 노트 스타일 가이드

릴리스 노트는 한 릴리스에서 무엇이 바뀌었는지 고객에게 알려 줍니다. 수정 버전이 그 릴리스인 티켓을 바탕으로 씁니다.

## 무엇을 넣나

- 완료된 티켓만 넣습니다.
- 스토리는 **new** 섹션, 개선은 **improved** 섹션, 버그는 **fixed** 섹션에 넣습니다.
- 작업(task)과 잡무(chore), 라벨 `internal`이 붙은 티켓, 라벨 `caught-before-release`가 붙은 버그(고객이 겪은 적이 없음)는 제외합니다.
- 티켓 하나에 항목 하나를 씁니다.

## 항목 쓰는 법

- 한국어로, 80자 이내의 한 문장으로 씁니다.
- 합니다체로 쓰고 "~니다."로 끝냅니다. 문장은 마침표로 끝납니다.
- 고객에게 무엇이 달라졌는지 쉬운 말로 씁니다("이제 검색이 ...까지 찾습니다", "노트북 전체를 ...로 내보낼 수 있습니다").
- 티켓 키, 사람 이름, 내부 코드명(Falcon, Bluejay, Kestrel, Osprey, Starling, Wren)은 쓰지 않습니다.
"""

PLAYBOOK_DOC = """# 캠페인 플레이북

## 오디언스

캠페인 오디언스는 분석 시스템에 저장된 세그먼트입니다. 브리프를 보고 만든 다음, 모든 오디언스에 아래 규칙을 적용합니다.

- 사내 계정과 테스트 계정을 제외합니다. 이메일이 `@brightnote.app` 또는 `.test`로 끝나는 계정입니다.
- 이메일 캠페인: `marketing_opt_in` = 1인 사용자만.
- 푸시 캠페인: `push_enabled` = 1인 사용자만.
- 발송 빈도 제한: 발송일 전 14일 동안(발송일 14일 전부터 발송일 전날까지) 채널과 상관없이 어떤 캠페인이든 받았거나 받기로 예약된 사용자는 제외합니다. 발송된 캠페인은 발송 기록에 있고, 예약된 캠페인은 그 오디언스 세그먼트의 구성원에게 나갑니다.
- 세그먼트 이름은 브리프에 적힌 이름으로 합니다.

## 발송일

캠페인은 영업일에 나갑니다. 영업일은 월요일부터 금요일이며 스프린트 계획 정책에 나온 회사 휴일은 제외합니다. 브리프가 요청한 날짜를 씁니다. 그날이 영업일이 아니면, 또는 그 채널에 그날 이미 캠페인이 있으면, 그 채널에 캠페인이 없는 다음 영업일로 정합니다.

## 일정 등록

브리프에 적힌 이름과 채널로 캠페인 일정을 잡고, 브리프에 릴리스가 적혀 있으면 그 릴리스도 함께 지정합니다.
"""

DOCS = {  # 键: (docs/ 下的文件名, 正文)
    "metrics": ("지표-정의.md", METRICS_DOC),
    "runbook": ("DAU-하락-런북.md", RUNBOOK_DOC),
    "experiments": ("실험-정책.md", EXPERIMENTS_DOC),
    "taxonomy": ("피드백-분류-체계.md", TAXONOMY_DOC),
    "triage": ("버그-트리아지-가이드.md", TRIAGE_DOC),
    "planning": ("스프린트-계획-정책.md", PLANNING_DOC),
    "releases": ("릴리스-프로세스.md", RELEASES_DOC),
    "style": ("릴리스-노트-스타일-가이드.md", STYLE_DOC),
    "playbook": ("캠페인-플레이북.md", PLAYBOOK_DOC),
}
