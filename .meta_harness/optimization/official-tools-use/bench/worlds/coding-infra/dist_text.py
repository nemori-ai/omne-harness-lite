"""dist.py 的七种语言文本：代码注释与文档字符串、工作目录文档、用户的话、皮肤名词。

每条是 {语言: 文本}，语言取 common.LANGS。标识符、消息类型、错误码、数字与路径一律 ASCII，不在这里。
代码里的文本放进 Python 字符串字面量：注释不换行；文档字符串里不出现三个连续的双引号，也不以双引号结尾；
断言消息里不出现双引号。各语言都由模型直接写成，没有母语者人工审过。
"""


def T(en, zh, fr, ru, ar, ja, ko):
    return {"en": en, "zh": zh, "fr": fr, "ru": ru, "ar": ar, "ja": ja, "ko": ko}


# ================================================================ 代码里的注释与文档字符串（{{c:键}}）

C = {
    # ---------------------------------------------------------------- sim/core.py
    "sim_module": T(
        "A small deterministic discrete-event simulator for distributed-systems code.\n\n"
        "Everything runs on one thread in virtual time (milliseconds). Nothing reads the wall clock.\n"
        "Given the same seed and the same calls, a run is the same, event for event.\n\n"
        "- Simulator: the clock, the event heap, the seeded RNG, the network and the disks.\n"
        "- Network: delivers messages after a delay; can drop, reorder (by per-message delay rules) and partition.\n"
        "- Node: a process with a mailbox (on_<type> handlers), timers, durable disk and crash/restart.\n"
        "- Processes: generator functions spawned with sim.spawn(); they yield Sleep(ms), Call(...) or Join(process).\n",
        "面向分布式系统代码的小型确定性离散事件模拟器。\n\n"
        "所有逻辑都在单线程里按虚拟时间（毫秒）推进，不读取墙上时钟。\n"
        "种子相同、调用相同，每次运行的事件序列就完全相同。\n\n"
        "- Simulator：时钟、事件堆、带种子的随机数、网络和各节点的磁盘。\n"
        "- Network：延迟投递消息；可以丢包、乱序（按每条消息的延迟规则）和分区。\n"
        "- Node：一个进程，带邮箱（on_<type> 处理函数）、定时器、持久磁盘，可以崩溃和重启。\n"
        "- 进程：用 sim.spawn() 启动的生成器函数，可以 yield Sleep(ms)、Call(...) 或 Join(process)。\n",
        "Un petit simulateur déterministe à événements discrets pour du code de systèmes distribués.\n\n"
        "Tout s'exécute sur un seul thread, en temps virtuel (millisecondes). Rien ne lit l'horloge murale.\n"
        "Avec la même graine et les mêmes appels, une exécution est identique, événement par événement.\n\n"
        "- Simulator : l'horloge, le tas d'événements, le générateur aléatoire à graine, le réseau et les disques.\n"
        "- Network : livre les messages après un délai ; peut les perdre, les réordonner (règles de délai par message)\n"
        "  et partitionner le réseau.\n"
        "- Node : un processus avec une boîte aux lettres (gestionnaires on_<type>), des minuteries, un disque durable,\n"
        "  qui peut planter puis redémarrer.\n"
        "- Processus : des fonctions génératrices lancées avec sim.spawn() ; elles font yield Sleep(ms), Call(...)\n"
        "  ou Join(process).\n",
        "Небольшой детерминированный симулятор дискретных событий для кода распределённых систем.\n\n"
        "Всё выполняется в одном потоке, в виртуальном времени (миллисекунды). Системные часы не читаются.\n"
        "При одном и том же зерне и тех же вызовах прогон повторяется событие в событие.\n\n"
        "- Simulator: часы, куча событий, генератор случайных чисел с зерном, сеть и диски.\n"
        "- Network: доставляет сообщения с задержкой; умеет терять, переупорядочивать (по правилам задержки\n"
        "  для отдельных сообщений) и разделять сеть.\n"
        "- Node: процесс с почтовым ящиком (обработчики on_<type>), таймерами и постоянным диском;\n"
        "  может упасть и перезапуститься.\n"
        "- Процессы: функции-генераторы, запущенные через sim.spawn(); они делают yield Sleep(ms), Call(...)\n"
        "  или Join(process).\n",
        "محاكي أحداث منفصلة صغير وحتمي لشيفرة الأنظمة الموزعة.\n\n"
        "كل شيء يعمل في خيط واحد وبزمن افتراضي (بالمللي ثانية)، ولا شيء يقرأ ساعة النظام.\n"
        "بالبذرة نفسها والاستدعاءات نفسها يتكرر التشغيل حدثًا بحدث.\n\n"
        "- Simulator: الساعة، وكومة الأحداث، ومولّد الأرقام العشوائية ذو البذرة، والشبكة، والأقراص.\n"
        "- Network: يسلّم الرسائل بعد تأخير، ويمكنه أن يُسقطها أو يغيّر ترتيبها (بقواعد تأخير لكل رسالة) أو يقسم الشبكة.\n"
        "- Node: عملية لها صندوق بريد (معالجات on_<type>) ومؤقتات وقرص دائم، ويمكن أن تتعطل ثم تُعاد.\n"
        "- العمليات: دوال مولِّدة تُشغَّل بـ sim.spawn()، وتستخدم yield مع Sleep(ms) أو Call(...) أو Join(process).\n",
        "分散システムのコード向けの、小さな決定的離散イベントシミュレータ。\n\n"
        "すべて単一スレッド上で仮想時間（ミリ秒）で進み、実時間の時計は一切読まない。\n"
        "シードと呼び出しが同じなら、実行はイベント単位でまったく同じになる。\n\n"
        "- Simulator: 時計、イベントヒープ、シード付き乱数、ネットワーク、ディスク。\n"
        "- Network: 遅延をつけてメッセージを届ける。欠落、順序の入れ替え（メッセージごとの遅延ルール）、分断ができる。\n"
        "- Node: メールボックス（on_<type> ハンドラ）、タイマー、永続ディスクを持つプロセス。クラッシュと再起動ができる。\n"
        "- プロセス: sim.spawn() で起動するジェネレータ関数。Sleep(ms)、Call(...)、Join(process) を yield する。\n",
        "분산 시스템 코드를 위한 작고 결정적인 이산 사건 시뮬레이터.\n\n"
        "모든 것은 하나의 스레드에서 가상 시간(밀리초)으로 진행되며, 실제 시계는 읽지 않는다.\n"
        "시드와 호출이 같으면 실행 결과는 이벤트 하나하나까지 똑같다.\n\n"
        "- Simulator: 시계, 이벤트 힙, 시드가 있는 난수 생성기, 네트워크, 디스크.\n"
        "- Network: 지연을 두고 메시지를 전달한다. 유실, 순서 뒤바뀜(메시지별 지연 규칙), 네트워크 분할을 일으킬 수 있다.\n"
        "- Node: 메일박스(on_<type> 핸들러), 타이머, 영구 디스크를 가진 프로세스. 멈췄다가 재시작할 수 있다.\n"
        "- 프로세스: sim.spawn()으로 시작하는 제너레이터 함수. Sleep(ms), Call(...), Join(process)를 yield 한다.\n"),
    "sim_error": T(
        "The simulation itself went wrong (unknown message type, runaway event loop).",
        "模拟本身出错了（未知的消息类型、失控的事件循环）。",
        "La simulation elle-même a échoué (type de message inconnu, boucle d'événements qui s'emballe).",
        "Сбой самой симуляции (неизвестный тип сообщения, зациклившийся поток событий).",
        "خطأ في المحاكاة نفسها (نوع رسالة غير معروف، أو حلقة أحداث خرجت عن السيطرة).",
        "シミュレーションそのものの異常（未知のメッセージ種別、暴走するイベントループ）。",
        "시뮬레이션 자체의 오류(알 수 없는 메시지 종류, 멈추지 않는 이벤트 루프)."),
    "sim_schedule": T(
        "Run fn(*args) after `delay` ms of virtual time.",
        "在虚拟时间过去 `delay` 毫秒后执行 fn(*args)。",
        "Exécute fn(*args) après `delay` ms de temps virtuel.",
        "Выполнить fn(*args) через `delay` мс виртуального времени.",
        "ينفّذ fn(*args) بعد مرور `delay` مللي ثانية من الزمن الافتراضي.",
        "仮想時間で `delay` ミリ秒後に fn(*args) を実行する。",
        "가상 시간으로 `delay` 밀리초 뒤에 fn(*args)를 실행한다."),
    "sim_run": T(
        "Process events in time order until none are left, or until virtual time `until`.",
        "按时间顺序处理事件，直到没有事件，或虚拟时间到达 `until`。",
        "Traite les événements dans l'ordre chronologique jusqu'à épuisement, ou jusqu'au temps virtuel `until`.",
        "Обрабатывать события по порядку времени, пока они не кончатся или пока виртуальное время не дойдёт до `until`.",
        "يعالج الأحداث بترتيبها الزمني حتى لا يبقى منها شيء، أو حتى يبلغ الزمن الافتراضي `until`.",
        "イベントを時刻順に処理する。イベントがなくなるか、仮想時間が `until` に達するまで続ける。",
        "이벤트가 남지 않거나 가상 시간이 `until`에 이를 때까지 시간 순서대로 이벤트를 처리한다."),
    "sim_run_until": T(
        "Process events until predicate() is true; False if time `limit` or the end of events comes first.",
        "处理事件，直到 predicate() 为真；如果先到达时间 `limit` 或事件耗尽，返回 False。",
        "Traite les événements jusqu'à ce que predicate() soit vrai ; False si le temps `limit` ou la fin des "
        "événements arrive avant.",
        "Обрабатывать события, пока predicate() не станет истинным; False, если раньше наступит время `limit` "
        "или кончатся события.",
        "يعالج الأحداث حتى يصبح predicate() صحيحًا، ويعيد False إذا جاء الزمن `limit` أو نفدت الأحداث قبل ذلك.",
        "predicate() が真になるまでイベントを処理する。先に時刻 `limit` に達するかイベントが尽きたら False を返す。",
        "predicate()가 참이 될 때까지 이벤트를 처리한다. 그전에 시각 `limit`에 이르거나 이벤트가 끝나면 False를 돌려준다."),
    "sim_disk": T(
        "Durable storage of one node: a dict that survives crash() and restart().",
        "单个节点的持久存储：一个在 crash() 和 restart() 之后依然保留的 dict。",
        "Stockage durable d'un nœud : un dict qui survit à crash() et à restart().",
        "Постоянное хранилище одного узла: dict, который переживает crash() и restart().",
        "التخزين الدائم لعقدة واحدة: قاموس (dict) يبقى بعد crash() و restart().",
        "1ノードの永続ストレージ。crash() と restart() の後も残る dict。",
        "노드 하나의 영구 저장소. crash()와 restart() 뒤에도 남는 dict."),
    "sim_spawn": T(
        "Start a process. If `owner` (a Node) crashes, the process stops.",
        "启动一个进程。如果 `owner`（一个 Node）崩溃，进程随之停止。",
        "Lance un processus. Si `owner` (un Node) plante, le processus s'arrête.",
        "Запустить процесс. Если `owner` (узел Node) падает, процесс останавливается.",
        "يبدأ عملية. إذا تعطّل `owner` (وهو Node) توقفت العملية.",
        "プロセスを開始する。`owner`（Node）がクラッシュするとプロセスも止まる。",
        "프로세스를 시작한다. `owner`(Node)가 멈추면 프로세스도 멈춘다."),
    "sim_network": T(
        "Point-to-point links between named nodes.\n\n"
        "    Each message is copied when it is sent and gets a delay: from the first matching rule (add_rule),\n"
        "    otherwise a uniform draw between min_delay and max_delay. A blocked link drops messages when\n"
        "    they are sent and when they would arrive; a message to a node that is down is dropped.\n    ",
        "具名节点之间的点对点链路。\n\n"
        "    每条消息在发送时被复制，并获得一个延迟：取第一条匹配的规则（add_rule），否则在 min_delay\n"
        "    与 max_delay 之间均匀抽取。被阻断的链路在发送时和本应到达时都会丢弃消息；\n"
        "    发往已宕机节点的消息也会被丢弃。\n    ",
        "Liens point à point entre nœuds nommés.\n\n"
        "    Chaque message est copié à l'envoi et reçoit un délai : celui de la première règle qui correspond\n"
        "    (add_rule), sinon un tirage uniforme entre min_delay et max_delay. Un lien bloqué perd les messages\n"
        "    à l'envoi comme à l'arrivée ; un message destiné à un nœud arrêté est perdu.\n    ",
        "Соединения точка-точка между именованными узлами.\n\n"
        "    Каждое сообщение копируется при отправке и получает задержку: из первого подходящего правила\n"
        "    (add_rule), иначе равномерную величину между min_delay и max_delay. Заблокированный канал теряет\n"
        "    сообщения и при отправке, и при доставке; сообщение упавшему узлу теряется.\n    ",
        "روابط من نقطة إلى نقطة بين عقد مسمّاة.\n\n"
        "    تُنسخ كل رسالة عند إرسالها وتأخذ تأخيرًا: من أول قاعدة مطابقة (add_rule)، وإلا فقيمة عشوائية\n"
        "    منتظمة بين min_delay و max_delay. الرابط المحجوب يُسقط الرسائل عند الإرسال وعند الوصول،\n"
        "    والرسالة الموجهة إلى عقدة متوقفة تُسقط.\n    ",
        "名前付きノード間のポイントツーポイントのリンク。\n\n"
        "    メッセージは送信時にコピーされ、遅延が決まる。最初に一致したルール（add_rule）の値、なければ\n"
        "    min_delay から max_delay の一様乱数。遮断されたリンクは送信時にも到着時にもメッセージを捨てる。\n"
        "    停止しているノード宛てのメッセージも捨てる。\n    ",
        "이름이 붙은 노드 사이의 지점 간 링크.\n\n"
        "    메시지는 보낼 때 복사되고 지연이 정해진다. 처음 일치하는 규칙(add_rule)의 값을 쓰고, 없으면\n"
        "    min_delay와 max_delay 사이에서 균등하게 뽑는다. 막힌 링크는 보낼 때와 도착할 때 모두 메시지를\n"
        "    버리며, 멈춘 노드로 가는 메시지도 버린다.\n    "),
    "sim_add_rule": T(
        "rule(src, dst, msg) -> delay in ms, or None to fall through to the next rule.",
        "rule(src, dst, msg) -> 以毫秒计的延迟；返回 None 则交给下一条规则。",
        "rule(src, dst, msg) -> délai en ms, ou None pour passer à la règle suivante.",
        "rule(src, dst, msg) -> задержка в мс или None, чтобы перейти к следующему правилу.",
        "rule(src, dst, msg) -> التأخير بالمللي ثانية، أو None للانتقال إلى القاعدة التالية.",
        "rule(src, dst, msg) -> 遅延（ミリ秒）。None なら次のルールに回す。",
        "rule(src, dst, msg) -> 밀리초 단위 지연. None이면 다음 규칙으로 넘긴다."),
    "sim_cut": T(
        "Block one direction of one link.", "阻断一条链路的一个方向。", "Bloque un sens d'un lien.",
        "Заблокировать одно направление одного канала.", "يحجب اتجاهًا واحدًا من رابط واحد.",
        "1本のリンクの片方向を遮断する。", "링크 하나의 한 방향을 막는다."),
    "sim_partition": T(
        "Block every link between the two groups, both directions.", "阻断两组节点之间的所有链路，双向都阻断。",
        "Bloque tous les liens entre les deux groupes, dans les deux sens.",
        "Заблокировать все каналы между двумя группами в обе стороны.", "يحجب كل الروابط بين المجموعتين في الاتجاهين.",
        "2つのグループ間のリンクをすべて双方向で遮断する。", "두 그룹 사이의 모든 링크를 양방향으로 막는다."),
    "sim_node": T(
        "A process with a name, a mailbox, timers and a durable disk.\n\n"
        "    Volatile state is set up in start(), which runs at creation and again after restart().\n"
        "    Whatever must survive a crash lives in self.disk.\n    ",
        "有名字、邮箱、定时器和持久磁盘的进程。\n\n"
        "    易失状态在 start() 中建立，start() 在创建时和每次 restart() 之后运行。\n"
        "    必须在崩溃后保留的东西放在 self.disk 里。\n    ",
        "Un processus avec un nom, une boîte aux lettres, des minuteries et un disque durable.\n\n"
        "    L'état volatil est initialisé dans start(), appelé à la création puis après chaque restart().\n"
        "    Ce qui doit survivre à un plantage vit dans self.disk.\n    ",
        "Процесс с именем, почтовым ящиком, таймерами и постоянным диском.\n\n"
        "    Изменчивое состояние создаётся в start(), который вызывается при создании и после каждого restart().\n"
        "    Всё, что должно пережить падение, хранится в self.disk.\n    ",
        "عملية لها اسم وصندوق بريد ومؤقتات وقرص دائم.\n\n"
        "    تُهيَّأ الحالة المؤقتة في start()، التي تعمل عند الإنشاء ومرة أخرى بعد كل restart().\n"
        "    وكل ما يجب أن يبقى بعد التعطل يُحفظ في self.disk.\n    ",
        "名前、メールボックス、タイマー、永続ディスクを持つプロセス。\n\n"
        "    揮発性の状態は start() で用意する。start() は生成時と restart() のたびに呼ばれる。\n"
        "    クラッシュ後も残すべきものは self.disk に置く。\n    ",
        "이름, 메일박스, 타이머, 영구 디스크를 가진 프로세스.\n\n"
        "    휘발성 상태는 start()에서 준비하며, start()는 생성될 때와 restart()할 때마다 실행된다.\n"
        "    장애 뒤에도 남아야 하는 것은 self.disk에 둔다.\n    "),
    "sim_start": T(
        "Set up volatile state. Called at creation and after every restart.",
        "建立易失状态。在创建时和每次重启后调用。",
        "Initialise l'état volatil. Appelé à la création et après chaque redémarrage.",
        "Создать изменчивое состояние. Вызывается при создании и после каждого перезапуска.",
        "يهيّئ الحالة المؤقتة. يُستدعى عند الإنشاء وبعد كل إعادة تشغيل.",
        "揮発性の状態を用意する。生成時と再起動のたびに呼ばれる。",
        "휘발성 상태를 준비한다. 생성될 때와 재시작할 때마다 호출된다."),
    "sim_reply": T(
        "Answer a message that came in through Call.", "回复通过 Call 发来的消息。",
        "Répond à un message arrivé par Call.", "Ответить на сообщение, пришедшее через Call.",
        "يردّ على رسالة وصلت عبر Call.", "Call で届いたメッセージに応答する。", "Call로 들어온 메시지에 응답한다."),
    "sim_after": T(
        "A timer: fn(*args) after `delay` ms, unless this node crashes first.",
        "定时器：`delay` 毫秒后执行 fn(*args)，除非本节点先崩溃。",
        "Une minuterie : fn(*args) après `delay` ms, sauf si ce nœud plante avant.",
        "Таймер: fn(*args) через `delay` мс, если узел не упадёт раньше.",
        "مؤقِّت: ينفّذ fn(*args) بعد `delay` مللي ثانية، ما لم تتعطل هذه العقدة قبل ذلك.",
        "タイマー。`delay` ミリ秒後に fn(*args) を実行する。それより前にこのノードがクラッシュしたら実行しない。",
        "타이머. `delay` 밀리초 뒤에 fn(*args)를 실행하되, 그전에 이 노드가 멈추면 실행하지 않는다."),
    "sim_crash": T(
        "Stop now: timers, processes and in-memory state are gone; self.disk stays.",
        "立即停止：定时器、进程和内存状态全部丢失；self.disk 保留。",
        "Arrêt immédiat : minuteries, processus et état en mémoire disparaissent ; self.disk reste.",
        "Остановиться сейчас: таймеры, процессы и состояние в памяти пропадают; self.disk остаётся.",
        "توقّف فوري: تضيع المؤقتات والعمليات والحالة في الذاكرة، ويبقى self.disk.",
        "即座に停止する。タイマー、プロセス、メモリ上の状態は消え、self.disk だけが残る。",
        "즉시 멈춘다. 타이머, 프로세스, 메모리 상태는 사라지고 self.disk만 남는다."),
    "sim_sleep": T(
        "yield Sleep(ms): resume after `ms` of virtual time.", "yield Sleep(ms)：虚拟时间过去 `ms` 毫秒后继续。",
        "yield Sleep(ms) : reprend après `ms` de temps virtuel.",
        "yield Sleep(ms): продолжить через `ms` виртуального времени.",
        "yield Sleep(ms): يستأنف بعد `ms` من الزمن الافتراضي.", "yield Sleep(ms): 仮想時間で `ms` 経過後に再開する。",
        "yield Sleep(ms): 가상 시간으로 `ms`가 지난 뒤 재개한다."),
    "sim_call": T(
        'yield Call(node, dst, msg, timeout): send msg from node to dst and resume with the reply dict.\n\n'
        '    The receiver answers with node.reply(src, msg, ...). Without a reply within `timeout` ms the\n'
        '    process resumes with {"ok": False, "error": "timeout"}; a reply that comes later is ignored.\n    ',
        'yield Call(node, dst, msg, timeout)：从 node 向 dst 发送 msg，并以回复的 dict 继续。\n\n'
        '    接收方用 node.reply(src, msg, ...) 回复。`timeout` 毫秒内没有回复时，进程以\n'
        '    {"ok": False, "error": "timeout"} 继续；之后才到的回复会被忽略。\n    ',
        'yield Call(node, dst, msg, timeout) : envoie msg de node vers dst et reprend avec le dict de réponse.\n\n'
        '    Le destinataire répond avec node.reply(src, msg, ...). Sans réponse sous `timeout` ms, le processus\n'
        '    reprend avec {"ok": False, "error": "timeout"} ; une réponse plus tardive est ignorée.\n    ',
        'yield Call(node, dst, msg, timeout): отправить msg от node к dst и продолжить со словарём ответа.\n\n'
        '    Получатель отвечает через node.reply(src, msg, ...). Если ответа нет за `timeout` мс, процесс\n'
        '    продолжается с {"ok": False, "error": "timeout"}; более поздний ответ игнорируется.\n    ',
        'yield Call(node, dst, msg, timeout): يرسل msg من node إلى dst ويستأنف بقاموس الرد.\n\n'
        '    يردّ المستقبِل بـ node.reply(src, msg, ...). إذا لم يصل رد خلال `timeout` مللي ثانية تستأنف\n'
        '    العملية بـ {"ok": False, "error": "timeout"}، ويُتجاهل أي رد يصل بعد ذلك.\n    ',
        'yield Call(node, dst, msg, timeout): node から dst に msg を送り、応答の dict を受け取って再開する。\n\n'
        '    受信側は node.reply(src, msg, ...) で応答する。`timeout` ミリ秒以内に応答がなければ\n'
        '    {"ok": False, "error": "timeout"} で再開し、あとから届いた応答は無視する。\n    ',
        'yield Call(node, dst, msg, timeout): node에서 dst로 msg를 보내고 응답 dict를 받아 재개한다.\n\n'
        '    받는 쪽은 node.reply(src, msg, ...)로 응답한다. `timeout` 밀리초 안에 응답이 없으면\n'
        '    {"ok": False, "error": "timeout"}으로 재개하고, 나중에 온 응답은 무시한다.\n    '),
    "sim_join": T(
        "yield Join(process): resume when the other process has finished.",
        "yield Join(process)：等另一个进程结束后继续。",
        "yield Join(process) : reprend quand l'autre processus est terminé.",
        "yield Join(process): продолжить, когда другой процесс завершится.",
        "yield Join(process): يستأنف عندما تنتهي العملية الأخرى.",
        "yield Join(process): もう一方のプロセスが終わったら再開する。",
        "yield Join(process): 다른 프로세스가 끝나면 재개한다."),
    "sim_failed": T(
        "the process failed; the caller reads .error", "进程失败；调用方读取 .error",
        "le processus a échoué ; l'appelant lit .error", "процесс завершился ошибкой; вызывающий читает .error",
        "فشلت العملية؛ ويقرأ المستدعي .error", "プロセスが失敗した。呼び出し側は .error を見る",
        "프로세스가 실패했다. 호출한 쪽이 .error를 읽는다"),
    "sim_init": T(
        "The shared deterministic simulator (see core.py).", "共享的确定性模拟器（见 core.py）。",
        "Le simulateur déterministe partagé (voir core.py).", "Общий детерминированный симулятор (см. core.py).",
        "المحاكي الحتمي المشترك (انظر core.py).", "共有の決定的シミュレータ（core.py を参照）。",
        "공용 결정적 시뮬레이터(core.py 참고)."),

    # ---------------------------------------------------------------- 键值库
    "kv_server_mod": T(
        "One replica of the {{title}}.\n\nSee docs/design.md for the protocol. A replica is the primary or a backup "
        "of the current view;\nthe coordinator hands out views with increasing epochs.\n",
        "{{title}}的一个副本。\n\n协议见 docs/design.md。副本在当前视图中要么是主节点，要么是备份；\n协调者发布 epoch 递增的视图。\n",
        "Une réplique du {{title}}.\n\nLe protocole est décrit dans docs/design.md. Une réplique est le primaire ou "
        "un secondaire de la vue\ncourante ; le coordinateur publie des vues aux epochs croissants.\n",
        "Одна реплика {{title_gen}}.\n\nПротокол описан в docs/design.md. Реплика — основная или резервная в текущем "
        "представлении;\nкоординатор выдаёт представления с растущим epoch.\n",
        "نسخة متماثلة واحدة من {{title}}.\n\nالبروتوكول موصوف في docs/design.md. النسخة إما أساسية أو احتياطية في "
        "العرض الحالي،\nوالمنسِّق يصدر عروضًا بقيم epoch متزايدة.\n",
        "{{title}}のレプリカ1つ。\n\nプロトコルは docs/design.md を参照。レプリカは現在のビューでプライマリかバックアップの"
        "どちらかであり、\nコーディネータが epoch の増えていくビューを配布する。\n",
        "{{title}}의 복제본 하나.\n\n프로토콜은 docs/design.md를 참고한다. 복제본은 현재 뷰에서 프라이머리이거나 백업이며,\n"
        "코디네이터가 epoch가 증가하는 뷰를 배포한다.\n"),
    "kv_c_data": T("key -> (value, version)", "键 -> (值, 版本)", "clé -> (valeur, version)",
                   "ключ -> (значение, версия)", "المفتاح -> (القيمة، الإصدار)", "キー -> (値, バージョン)",
                   "키 -> (값, 버전)"),
    "kv_c_seq": T(
        "last sequence number applied (backup) or handed out (primary)", "最后应用（备份）或分配（主节点）的序号",
        "dernier numéro de séquence appliqué (secondaire) ou attribué (primaire)",
        "последний применённый (резервная) или выданный (основная) порядковый номер",
        "آخر رقم تسلسل طُبِّق (احتياطية) أو أُعطي (أساسية)",
        "最後に適用した（バックアップ）または払い出した（プライマリ）シーケンス番号",
        "마지막으로 적용한(백업) 또는 발급한(프라이머리) 시퀀스 번호"),
    "kv_c_pending": T(
        "backup: seq -> replicate message that arrived early", "备份：序号 -> 提前到达的 replicate 消息",
        "secondaire : seq -> message replicate arrivé en avance",
        "резервная: seq -> сообщение replicate, пришедшее раньше времени",
        "الاحتياطية: seq -> رسالة replicate وصلت مبكرًا", "バックアップ: seq -> 先に届いた replicate メッセージ",
        "백업: seq -> 일찍 도착한 replicate 메시지"),
    "kv_c_waiting": T(
        "primary: seq -> write waiting for the backups' acks", "主节点：序号 -> 等待备份确认的写入",
        "primaire : seq -> écriture en attente des acquittements des secondaires",
        "основная: seq -> запись, ожидающая подтверждений от резервных",
        "الأساسية: seq -> كتابة تنتظر تأكيدات النسخ الاحتياطية", "プライマリ: seq -> バックアップの ack を待つ書き込み",
        "프라이머리: seq -> 백업의 ack를 기다리는 쓰기"),
    "kv_c_reads": T(
        "primary: barrier token -> read waiting for the backups' pongs", "主节点：屏障令牌 -> 等待备份 pong 的读取",
        "primaire : jeton de barrière -> lecture en attente des pong des secondaires",
        "основная: токен барьера -> чтение, ожидающее pong от резервных",
        "الأساسية: رمز الحاجز -> قراءة تنتظر ردود pong من النسخ الاحتياطية",
        "プライマリ: バリアトークン -> バックアップの pong を待つ読み取り",
        "프라이머리: 배리어 토큰 -> 백업의 pong을 기다리는 읽기"),
    "kv_sec_views": T("views", "视图", "vues", "представления", "العروض", "ビュー", "뷰"),
    "kv_sec_client": T("client requests (primary)", "客户端请求（主节点）", "requêtes des clients (primaire)",
                       "запросы клиентов (основная)", "طلبات العملاء (الأساسية)", "クライアントからのリクエスト（プライマリ）",
                       "클라이언트 요청(프라이머리)"),
    "kv_sec_repl": T("replication (backup)", "复制（备份）", "réplication (secondaire)", "репликация (резервная)",
                     "النسخ (الاحتياطية)", "レプリケーション（バックアップ）", "복제(백업)"),
    "kv_stale_doc": T(
        "A replica has seen a newer epoch: this one is no longer the primary.",
        "有副本见过更新的 epoch：本副本不再是主节点。",
        "Une réplique a vu un epoch plus récent : celle-ci n'est plus le primaire.",
        "Другая реплика видела более новый epoch: эта больше не основная.",
        "رأت نسخة أخرى epoch أحدث: هذه النسخة لم تعد الأساسية.",
        "より新しい epoch を見たレプリカがいる。このレプリカはもうプライマリではない。",
        "더 새 epoch를 본 복제본이 있다. 이 복제본은 더 이상 프라이머리가 아니다."),
    "kv_c_barrier": T(
        "Read barrier: answer only once every backup has confirmed that this epoch is still current.",
        "读屏障：所有备份都确认这个 epoch 仍然有效之后才回复。",
        "Barrière de lecture : ne répondre qu'une fois que chaque secondaire a confirmé que cet epoch est "
        "toujours en vigueur.",
        "Барьер чтения: отвечать только после того, как все резервные подтвердили, что этот epoch всё ещё актуален.",
        "حاجز القراءة: لا تردّ إلا بعد أن تؤكد كل نسخة احتياطية أن هذا الـ epoch لا يزال ساريًا.",
        "読み取りバリア: この epoch がまだ有効だとすべてのバックアップが確認してから応答する。",
        "읽기 배리어: 모든 백업이 이 epoch가 아직 유효하다고 확인한 뒤에만 응답한다."),
    "kv_c_fastread": T(
        "The primary has the latest data, so it answers reads from memory.",
        "主节点拥有最新数据，所以直接用内存里的数据回答读取。",
        "Le primaire a les données les plus récentes : il répond aux lectures depuis la mémoire.",
        "У основной реплики самые свежие данные, поэтому она отвечает на чтение из памяти.",
        "لدى النسخة الأساسية أحدث البيانات، لذا تجيب عن القراءات من الذاكرة.",
        "プライマリが最新のデータを持っているので、読み取りにはメモリから答える。",
        "프라이머리가 최신 데이터를 갖고 있으니 읽기는 메모리에서 바로 답한다."),
    "kv_c_bgack": T(
        "backups confirm in the background; the client already has its answer", "备份在后台确认；客户端已经拿到了回复",
        "les secondaires confirment en arrière-plan ; le client a déjà sa réponse",
        "резервные подтверждают в фоне; клиент уже получил ответ",
        "تؤكد النسخ الاحتياطية في الخلفية؛ والعميل تلقى رده بالفعل",
        "バックアップはバックグラウンドで確認する。クライアントはもう応答を受け取っている",
        "백업은 백그라운드에서 확인한다. 클라이언트는 이미 응답을 받았다"),
    "kv_drain_doc": T(
        "Apply buffered writes in sequence order; ack each one once it is applied.",
        "按序号顺序应用缓冲的写入；每条应用之后再确认。",
        "Applique les écritures en attente dans l'ordre des séquences ; acquitte chacune une fois appliquée.",
        "Применить отложенные записи по порядку номеров; подтверждать каждую после применения.",
        "يطبّق الكتابات المخزّنة بترتيب التسلسل، ويؤكد كل واحدة بعد تطبيقها.",
        "バッファした書き込みをシーケンス順に適用し、適用したものから ack する。",
        "버퍼에 쌓인 쓰기를 시퀀스 순서대로 적용하고, 적용한 것마다 ack 한다."),
    "kv_coord_mod": T(
        "The coordinator of the {{title}}: the only source of views (who is primary, who are backups).",
        "{{title}}的协调者：视图（谁是主节点、谁是备份）的唯一来源。",
        "Le coordinateur du {{title}} : la seule source des vues (qui est primaire, qui sont les secondaires).",
        "Координатор {{title_gen}}: единственный источник представлений (кто основной, кто резервные).",
        "منسِّق {{title}}: المصدر الوحيد للعروض (من الأساسية ومن الاحتياطية).",
        "{{title}}のコーディネータ。ビュー（どれがプライマリで、どれがバックアップか）の唯一の出どころ。",
        "{{title}}의 코디네이터. 뷰(누가 프라이머리이고 누가 백업인지)의 유일한 출처."),
    "kv_install_doc": T(
        "Start a new view with a higher epoch and tell every replica in it.",
        "以更高的 epoch 开启新视图，并通知其中的每个副本。",
        "Ouvre une nouvelle vue avec un epoch plus élevé et en informe chaque réplique.",
        "Начать новое представление с более высоким epoch и сообщить о нём каждой его реплике.",
        "يبدأ عرضًا جديدًا بـ epoch أعلى ويبلّغ كل نسخة فيه.",
        "より高い epoch で新しいビューを始め、そのビューの全レプリカに知らせる。",
        "더 높은 epoch로 새 뷰를 시작하고 그 뷰의 모든 복제본에 알린다."),
    "kv_client_mod": T(
        "Client library of the {{title}}.\n\nEvery method is a step of a simulator process: "
        "`reply = yield from client.get(key)`.\n",
        "{{title}}的客户端库。\n\n每个方法都是模拟器进程中的一步：`reply = yield from client.get(key)`。\n",
        "Bibliothèque cliente du {{title}}.\n\nChaque méthode est une étape d'un processus du simulateur : "
        "`reply = yield from client.get(key)`.\n",
        "Клиентская библиотека {{title_gen}}.\n\nКаждый метод — шаг процесса симулятора: "
        "`reply = yield from client.get(key)`.\n",
        "مكتبة العميل لـ {{title}}.\n\nكل دالة خطوة في عملية داخل المحاكي: `reply = yield from client.get(key)`.\n",
        "{{title}}のクライアントライブラリ。\n\n各メソッドはシミュレータのプロセスの1ステップ: "
        "`reply = yield from client.get(key)`。\n",
        "{{title}}의 클라이언트 라이브러리.\n\n모든 메서드는 시뮬레이터 프로세스의 한 단계다: "
        "`reply = yield from client.get(key)`.\n"),
    "kv_c_cached": T(
        "cached until a request to it fails", "缓存起来，直到发给它的请求失败",
        "mis en cache jusqu'à ce qu'une requête vers lui échoue",
        "кешируется, пока запрос к нему не завершится неудачей", "يُخزَّن مؤقتًا حتى يفشل طلب موجّه إليه",
        "そこへのリクエストが失敗するまでキャッシュする", "그쪽으로 보낸 요청이 실패할 때까지 캐시한다"),
    "kv_c_reask": T(
        "not the primary any more, or no answer: ask the coordinator again", "已不是主节点，或没有回复：重新询问协调者",
        "plus primaire, ou pas de réponse : redemander au coordinateur",
        "уже не основная или нет ответа: снова спросить координатора",
        "لم تعد أساسية أو لا يوجد رد: اسأل المنسِّق من جديد",
        "もうプライマリではないか応答がない。コーディネータに聞き直す",
        "더 이상 프라이머리가 아니거나 응답이 없다. 코디네이터에게 다시 묻는다"),
    "kv_get_doc": T(
        '{"ok", "value", "version"}; a missing key has value None and version 0.',
        '{"ok", "value", "version"}；不存在的键 value 为 None、version 为 0。',
        '{"ok", "value", "version"} ; une clé absente a la valeur None et la version 0.',
        '{"ok", "value", "version"}; у отсутствующего ключа value равно None, а version равно 0.',
        '{"ok", "value", "version"}؛ المفتاح غير الموجود قيمته None وإصداره 0.',
        '{"ok", "value", "version"}。存在しないキーは value が None、version が 0。',
        '{"ok", "value", "version"}. 없는 키는 value가 None, version이 0이다.'),
    "kv_put_doc": T(
        "Write a value. With if_version, the write happens only if the key is still at that version.",
        "写入一个值。带 if_version 时，只有键仍处于该版本才会写入。",
        "Écrit une valeur. Avec if_version, l'écriture n'a lieu que si la clé est toujours à cette version.",
        "Записать значение. С if_version запись выполняется, только если ключ всё ещё в этой версии.",
        "يكتب قيمة. مع if_version لا تحدث الكتابة إلا إذا كان المفتاح لا يزال على ذلك الإصدار.",
        "値を書き込む。if_version を指定すると、キーがまだそのバージョンのときだけ書き込む。",
        "값을 쓴다. if_version을 주면 키가 아직 그 버전일 때만 쓴다."),
    "kv_incr_doc": T(
        "Add delta to a numeric value (a missing key counts as 0).", "给数值加上 delta（不存在的键按 0 计）。",
        "Ajoute delta à une valeur numérique (une clé absente compte pour 0).",
        "Прибавить delta к числовому значению (отсутствующий ключ считается равным 0).",
        "يضيف delta إلى قيمة عددية (المفتاح غير الموجود يُعدّ 0).", "数値に delta を足す（存在しないキーは 0 とみなす）。",
        "숫자 값에 delta를 더한다(없는 키는 0으로 본다)."),
    "kv_cluster_mod": T(
        "Builds a {{title}} cluster inside a fresh simulator (for the tests and for local experiments).",
        "在一个全新的模拟器里搭起{{title}}集群（供测试和本地实验使用）。",
        "Construit un cluster du {{title}} dans un simulateur neuf (pour les tests et les essais en local).",
        "Собирает кластер {{title_gen}} в новом симуляторе (для тестов и локальных экспериментов).",
        "يبني عنقودًا من {{title}} داخل محاكٍ جديد (للاختبارات والتجارب المحلية).",
        "新しいシミュレータの中に{{title}}のクラスタを組み立てる（テストとローカルでの実験用）。",
        "새 시뮬레이터 안에 {{title}} 클러스터를 구성한다(테스트와 로컬 실험용)."),
    "kv_c_settle": T("let the first view settle", "等第一个视图生效", "laisser la première vue se stabiliser",
                     "дать первому представлению установиться", "انتظر حتى يستقر العرض الأول",
                     "最初のビューが行き渡るのを待つ", "첫 뷰가 자리 잡기를 기다린다"),
    "kv_init_mod": T(
        "{{what}}: a primary-backup replicated key-value store (see docs/design.md).",
        "{{what}}：主备复制的键值存储（见 docs/design.md）。",
        "{{what}} : un stockage clé-valeur répliqué en primaire-secondaire (voir docs/design.md).",
        "{{what}}: хранилище ключ-значение с репликацией основная-резервная (см. docs/design.md).",
        "{{what}}: مخزن مفاتيح وقيم بنسخ متماثل أساسي واحتياطي (انظر docs/design.md).",
        "{{what}}: プライマリ・バックアップ方式でレプリケーションするキーバリューストア（docs/design.md を参照）。",
        "{{what}}: 프라이머리-백업 방식으로 복제하는 키-값 저장소(docs/design.md 참고)."),
    "kv_scen_mod": T(
        "Scenarios shared by the {{title}} tests. Each builds its own cluster and returns what it observed.",
        "{{title}}测试共用的场景。每个场景搭建自己的集群，并返回观察到的结果。",
        "Scénarios communs aux tests du {{title}}. Chacun construit son propre cluster et renvoie ce qu'il a observé.",
        "Сценарии, общие для тестов {{title_gen}}. Каждый собирает свой кластер и возвращает то, что увидел.",
        "سيناريوهات تشترك فيها اختبارات {{title}}. يبني كل منها عنقوده الخاص ويعيد ما لاحظه.",
        "{{title}}のテストで共通に使うシナリオ。それぞれ専用のクラスタを組み、観測した結果を返す。",
        "{{title}} 테스트가 함께 쓰는 시나리오. 각 시나리오는 자기 클러스터를 만들고 관찰한 결과를 돌려준다."),
    "scen_timeout": T(
        "the scenario did not finish within {limit} ms of simulated time", "场景没有在 {limit} 毫秒的模拟时间内结束",
        "le scénario ne s'est pas terminé en {limit} ms de temps simulé",
        "сценарий не завершился за {limit} мс симулированного времени",
        "لم ينتهِ السيناريو خلال {limit} مللي ثانية من الزمن المحاكى",
        "シナリオがシミュレーション時間 {limit} ミリ秒以内に終わらなかった",
        "시나리오가 시뮬레이션 시간 {limit}밀리초 안에 끝나지 않았다"),
    "kv_scen_stale": T(
        "Write `first`, then try to write `second` with if_version=0. Returns (that reply, the value read after).",
        "先写入 `first`，再用 if_version=0 尝试写入 `second`。返回（这次的回复，之后读到的值）。",
        "Écrit `first`, puis tente d'écrire `second` avec if_version=0. Renvoie (cette réponse, la valeur lue ensuite).",
        "Записать `first`, затем попытаться записать `second` с if_version=0. Возвращает (этот ответ, значение, "
        "прочитанное после).",
        "يكتب `first` ثم يحاول كتابة `second` مع if_version=0. يعيد (ذلك الرد، والقيمة المقروءة بعده).",
        "`first` を書いてから、if_version=0 で `second` の書き込みを試す。（その応答, その後に読んだ値）を返す。",
        "`first`를 쓴 다음 if_version=0으로 `second`를 써 본다. (그 응답, 그 뒤에 읽은 값)을 돌려준다."),
    "kv_scen_incr": T(
        "Every client increments the key `times` times, all at once. Returns the final value.",
        "所有客户端同时对该键自增 `times` 次。返回最终值。",
        "Chaque client incrémente la clé `times` fois, tous en même temps. Renvoie la valeur finale.",
        "Каждый клиент увеличивает ключ `times` раз, все одновременно. Возвращает итоговое значение.",
        "يزيد كل عميل المفتاح `times` مرة، وكلهم في الوقت نفسه. يعيد القيمة النهائية.",
        "全クライアントが同時に、キーを `times` 回ずつインクリメントする。最終的な値を返す。",
        "모든 클라이언트가 동시에 키를 `times`번씩 증가시킨다. 최종 값을 돌려준다."),
    "kv_scen_incr_fail": T("incr failed: {reply}", "incr 失败：{reply}", "échec de incr : {reply}",
                           "incr не удался: {reply}", "فشل incr: {reply}", "incr が失敗した: {reply}",
                           "incr 실패: {reply}"),
    "kv_scen_failover": T(
        "s1's replication messages are lost; at `fail_at` s1 crashes and s2 takes over.\n"
        "    Returns (the values the client saw acknowledged, the value read after the failover).",
        "s1 的复制消息全部丢失；在 `fail_at` 时 s1 崩溃，由 s2 接管。\n"
        "    返回（客户端看到已确认的值，故障切换后读到的值）。",
        "Les messages de réplication de s1 sont perdus ; à `fail_at`, s1 plante et s2 prend le relais.\n"
        "    Renvoie (les valeurs que le client a vues confirmées, la valeur lue après le basculement).",
        "Сообщения репликации от s1 теряются; в момент `fail_at` s1 падает и его место занимает s2.\n"
        "    Возвращает (значения, которые клиент увидел подтверждёнными, значение, прочитанное после переключения).",
        "تضيع رسائل النسخ الصادرة من s1؛ وعند `fail_at` تتعطل s1 وتتولى s2 مكانها.\n"
        "    يعيد (القيم التي رآها العميل مؤكَّدة، والقيمة المقروءة بعد التبديل).",
        "s1 のレプリケーションメッセージは失われる。`fail_at` で s1 がクラッシュし、s2 が引き継ぐ。\n"
        "    （クライアントが確認応答を見た値, フェイルオーバー後に読んだ値）を返す。",
        "s1의 복제 메시지는 사라진다. `fail_at`에 s1이 멈추고 s2가 넘겨받는다.\n"
        "    (클라이언트가 확인 응답을 본 값들, 페일오버 뒤에 읽은 값)을 돌려준다."),
    "kv_scen_reorder": T(
        "Replication to s2 is reordered: odd sequence numbers take `slow` ms, even ones `fast` ms. Two clients\n"
        "    write the key one after the other; then s1 crashes and s2 takes over.\n"
        "    Returns (the last acknowledged value, the value read from the new primary).",
        "发往 s2 的复制消息会乱序：奇数序号耗时 `slow` 毫秒，偶数序号耗时 `fast` 毫秒。两个客户端\n"
        "    先后写同一个键；随后 s1 崩溃，由 s2 接管。\n"
        "    返回（最后一次已确认的值，从新主节点读到的值）。",
        "La réplication vers s2 est désordonnée : les numéros impairs prennent `slow` ms, les pairs `fast` ms.\n"
        "    Deux clients écrivent la clé l'un après l'autre ; puis s1 plante et s2 prend le relais.\n"
        "    Renvoie (la dernière valeur confirmée, la valeur lue sur le nouveau primaire).",
        "Репликация на s2 переупорядочивается: нечётные номера идут `slow` мс, чётные — `fast` мс.\n"
        "    Два клиента пишут ключ один за другим; затем s1 падает и его место занимает s2.\n"
        "    Возвращает (последнее подтверждённое значение, значение, прочитанное с новой основной реплики).",
        "يتغير ترتيب النسخ إلى s2: الأرقام الفردية تستغرق `slow` مللي ثانية والزوجية `fast` مللي ثانية.\n"
        "    يكتب عميلان المفتاح واحدًا بعد الآخر، ثم تتعطل s1 وتتولى s2 مكانها.\n"
        "    يعيد (آخر قيمة مؤكَّدة، والقيمة المقروءة من النسخة الأساسية الجديدة).",
        "s2 へのレプリケーションは順序が入れ替わる。奇数のシーケンス番号は `slow` ミリ秒、偶数は `fast` ミリ秒かかる。\n"
        "    2つのクライアントが順にキーを書き、その後 s1 がクラッシュして s2 が引き継ぐ。\n"
        "    （最後に確認応答された値, 新しいプライマリから読んだ値）を返す。",
        "s2로 가는 복제는 순서가 뒤바뀐다. 홀수 시퀀스 번호는 `slow`밀리초, 짝수는 `fast`밀리초가 걸린다.\n"
        "    두 클라이언트가 차례로 키를 쓰고, 그다음 s1이 멈추고 s2가 넘겨받는다.\n"
        "    (마지막으로 확인된 값, 새 프라이머리에서 읽은 값)을 돌려준다."),
    "kv_scen_stale_primary": T(
        "s1 misses the view that makes s2 primary. A client that still talks to s1 reads the key after the new\n"
        "    value was acknowledged by s2. Returns the value it read.",
        "s1 错过了让 s2 成为主节点的视图。一个仍连着 s1 的客户端，在 s2 确认新值之后读取该键。\n"
        "    返回它读到的值。",
        "s1 manque la vue qui fait de s2 le primaire. Un client qui parle encore à s1 lit la clé après que s2\n"
        "    a confirmé la nouvelle valeur. Renvoie la valeur lue.",
        "s1 пропускает представление, в котором основной становится s2. Клиент, который всё ещё обращается к s1,\n"
        "    читает ключ после того, как s2 подтвердил новое значение. Возвращает прочитанное значение.",
        "تفوّت s1 العرض الذي يجعل s2 أساسية. عميل لا يزال يتواصل مع s1 يقرأ المفتاح بعد أن أكدت s2\n"
        "    القيمة الجديدة. يعيد القيمة التي قرأها.",
        "s1 は s2 をプライマリにするビューを受け取りそこねる。まだ s1 につないでいるクライアントが、\n"
        "    s2 が新しい値を確認応答した後にキーを読む。読んだ値を返す。",
        "s1은 s2를 프라이머리로 만드는 뷰를 놓친다. 아직 s1에 붙어 있는 클라이언트가 s2가 새 값을 확인한 뒤에\n"
        "    키를 읽는다. 읽은 값을 돌려준다."),
    "kv_scen_w1": T("first write failed: {reply}", "第一次写入失败：{reply}", "la première écriture a échoué : {reply}",
                    "первая запись не удалась: {reply}", "فشلت الكتابة الأولى: {reply}",
                    "1回目の書き込みが失敗した: {reply}", "첫 번째 쓰기 실패: {reply}"),
    "kv_scen_w2": T("second write failed: {reply}", "第二次写入失败：{reply}", "la deuxième écriture a échoué : {reply}",
                    "вторая запись не удалась: {reply}", "فشلت الكتابة الثانية: {reply}",
                    "2回目の書き込みが失敗した: {reply}", "두 번째 쓰기 실패: {reply}"),

    # ---------------------------------------------------------------- 任务队列
    "q_broker_mod": T(
        "The job broker for {{title}}: hands out jobs under leases (see docs/queue-contract.md).",
        "{{title}}的任务代理：以租约方式分发任务（见 docs/queue-contract.md）。",
        "Le courtier de tâches pour les {{title}} : distribue les tâches sous bail (voir docs/queue-contract.md).",
        "Брокер задач для {{title_gen}}: выдаёт задачи в аренду (см. docs/queue-contract.md).",
        "وسيط المهام لـ {{title}}: يوزّع المهام بنظام الحجز المؤقت (lease) (انظر docs/queue-contract.md).",
        "{{title}}のジョブブローカー。リース付きでジョブを配る（docs/queue-contract.md を参照）。",
        "{{title}}의 작업 브로커. 리스를 걸어 작업을 나눠 준다(docs/queue-contract.md 참고)."),
    "q_c_ready": T("job ids, oldest first", "任务 id，最早的在前", "identifiants des tâches, la plus ancienne en premier",
                   "id задач, самые старые первыми", "معرّفات المهام، الأقدم أولًا", "ジョブ ID。古い順",
                   "작업 id, 오래된 것부터"),
    "q_worker_mod": T(
        "A worker for {{title}}: leases a job, does the work, applies its side effect, acks.",
        "{{title}}的 worker：租用任务、完成工作、执行副作用、确认。",
        "Un worker pour les {{title}} : prend une tâche sous bail, fait le travail, applique son effet de bord, acquitte.",
        "Воркер для {{title_gen}}: берёт задачу в аренду, выполняет работу, применяет её побочный эффект, подтверждает.",
        "عامل لـ {{title}}: يحجز مهمة، وينجز العمل، ويطبّق أثرها الجانبي، ثم يؤكد.",
        "{{title}}のワーカー。ジョブをリースし、処理し、副作用を適用して ack する。",
        "{{title}}의 워커. 작업을 리스로 받아 처리하고, 부수 효과를 적용한 뒤 ack 한다."),
    "q_c_slow": T(
        "above 1 means this machine is slower than the job's nominal work time",
        "大于 1 表示这台机器比任务的标称工作时间慢",
        "au-dessus de 1, cette machine est plus lente que la durée nominale de la tâche",
        "больше 1 — эта машина медленнее номинального времени работы задачи",
        "قيمة أكبر من 1 تعني أن هذا الجهاز أبطأ من زمن العمل الاسمي للمهمة",
        "1 より大きいと、このマシンはジョブの公称処理時間より遅い",
        "1보다 크면 이 머신이 작업의 명목 처리 시간보다 느리다는 뜻"),
    "q_c_processed": T(
        "ids of the jobs this worker worked on", "这个 worker 处理过的任务 id",
        "identifiants des tâches traitées par ce worker", "id задач, над которыми работал этот воркер",
        "معرّفات المهام التي عمل عليها هذا العامل", "このワーカーが処理したジョブの ID", "이 워커가 처리한 작업 id"),
    "q_c_dropped": T(
        "ids of the jobs whose result was dropped because the lease was lost", "因租约丢失而丢弃结果的任务 id",
        "identifiants des tâches dont le résultat a été abandonné parce que le bail était perdu",
        "id задач, результат которых выброшен из-за потери аренды",
        "معرّفات المهام التي أُسقطت نتيجتها لأن الحجز ضاع", "リースを失ったため結果を捨てたジョブの ID",
        "리스를 잃어서 결과를 버린 작업 id"),
    "q_hb_doc": T(
        "Extend the lease every third of the lease time until the broker says the lease is gone.",
        "每过租约时长的三分之一就续租一次，直到代理答复租约已失效。",
        "Prolonge le bail tous les tiers de sa durée jusqu'à ce que le courtier indique qu'il est perdu.",
        "Продлевать аренду каждую треть её срока, пока брокер не ответит, что аренда потеряна.",
        "يمدّد الحجز كل ثلث مدته حتى يخبره الوسيط بأن الحجز انتهى.",
        "ブローカーがリース喪失を返すまで、リース時間の3分の1ごとにリースを延長する。",
        "브로커가 리스가 사라졌다고 답할 때까지 리스 시간의 3분의 1마다 리스를 연장한다."),
    "q_service_mod": T(
        "The {{service_title}}: applies the side effect of a job (adds {{qty}} to a {{target}}).\n\n"
        "Its state lives on the node's disk (self.disk), which survives a crash and restart.\n",
        "{{service_title}}：执行任务的副作用（给 {{target}} 加上 {{qty}}）。\n\n"
        "它的状态保存在节点的磁盘（self.disk）上，崩溃并重启后依然保留。\n",
        "Le {{service_title}} : applique l'effet de bord d'une tâche (ajoute {{qty}} à un {{target}}).\n\n"
        "Son état vit sur le disque du nœud (self.disk), qui survit à un plantage et à un redémarrage.\n",
        "{{service_title_cap}}: применяет побочный эффект задачи (прибавляет {{qty}} к {{target}}).\n\n"
        "Его состояние хранится на диске узла (self.disk), который переживает падение и перезапуск.\n",
        "{{service_title}}: تطبّق الأثر الجانبي للمهمة (تضيف {{qty}} إلى {{target}}).\n\n"
        "حالتها محفوظة على قرص العقدة (self.disk) الذي يبقى بعد التعطل وإعادة التشغيل.\n",
        "{{service_title}}。ジョブの副作用を適用する（{{target}} に {{qty}} を加える）。\n\n"
        "状態はノードのディスク（self.disk）にあり、クラッシュと再起動の後も残る。\n",
        "{{service_title}}. 작업의 부수 효과를 적용한다({{target}}에 {{qty}}를 더한다).\n\n"
        "상태는 노드 디스크(self.disk)에 있어서 장애와 재시작 뒤에도 남는다.\n"),
    "q_c_seen": T("idempotency key -> receipt", "幂等键 -> 回执", "clé d'idempotence -> reçu",
                  "ключ идемпотентности -> квитанция", "مفتاح عدم التكرار -> الإيصال", "冪等キー -> 受領番号",
                  "멱등 키 -> 영수증"),
    "q_c_seen_bug": T(
        "idempotency key -> receipt of the requests applied so far", "幂等键 -> 目前已执行请求的回执",
        "clé d'idempotence -> reçu des requêtes appliquées jusqu'ici",
        "ключ идемпотентности -> квитанция уже применённых запросов",
        "مفتاح عدم التكرار -> إيصال الطلبات المطبَّقة حتى الآن", "冪等キー -> これまでに適用したリクエストの受領番号",
        "멱등 키 -> 지금까지 적용한 요청의 영수증"),
    "q_deploy_mod": T(
        "Builds a deployment for {{title}} inside a fresh simulator (for the tests and for local experiments).",
        "在一个全新的模拟器里搭起{{title}}的部署（供测试和本地实验使用）。",
        "Construit un déploiement pour les {{title}} dans un simulateur neuf (pour les tests et les essais en local).",
        "Собирает развёртывание для {{title_gen}} в новом симуляторе (для тестов и локальных экспериментов).",
        "يبني نشرًا لـ {{title}} داخل محاكٍ جديد (للاختبارات والتجارب المحلية).",
        "新しいシミュレータの中に{{title}}の構成を組み立てる（テストとローカルでの実験用）。",
        "새 시뮬레이터 안에 {{title}} 배포를 구성한다(테스트와 로컬 실험용)."),
    "q_init_mod": T(
        "Background {{title}}: a leased job queue whose jobs have an idempotent side effect "
        "(see docs/queue-contract.md).",
        "后台{{title}}：带租约的任务队列，任务的副作用是幂等的（见 docs/queue-contract.md）。",
        "Les {{title}} en arrière-plan : une file de tâches sous bail dont les effets de bord sont idempotents "
        "(voir docs/queue-contract.md).",
        "Фоновые {{title}}: очередь задач с арендой, побочные эффекты задач идемпотентны (см. docs/queue-contract.md).",
        "{{title}} في الخلفية: طابور مهام بنظام الحجز المؤقت، وآثار مهامه الجانبية لا تتكرر (انظر docs/queue-contract.md).",
        "バックグラウンドの{{title}}。リース付きのジョブキューで、ジョブの副作用は冪等（docs/queue-contract.md を参照）。",
        "백그라운드 {{title}}. 리스를 쓰는 작업 큐이며, 작업의 부수 효과는 멱등이다(docs/queue-contract.md 참고)."),
    "q_scen_mod": T(
        "Scenarios shared by the tests for {{title}}. Each builds its own deployment and returns it after the run.",
        "{{title}}测试共用的场景。每个场景搭建自己的部署，运行后把它返回。",
        "Scénarios communs aux tests des {{title}}. Chacun construit son propre déploiement et le renvoie après "
        "l'exécution.",
        "Сценарии, общие для тестов {{title_gen}}. Каждый собирает своё развёртывание и возвращает его после прогона.",
        "سيناريوهات تشترك فيها اختبارات {{title}}. يبني كل منها نشره الخاص ويعيده بعد التشغيل.",
        "{{title}}のテストで共通に使うシナリオ。それぞれ専用の構成を組み、実行後にそれを返す。",
        "{{title}} 테스트가 함께 쓰는 시나리오. 각 시나리오는 자기 배포를 만들고 실행이 끝나면 돌려준다."),
    "q_scen_healthy": T(
        "Two healthy workers. jobs: [(job id, target, qty, work_ms)]; `late` is submitted at t=500.",
        "两个正常的 worker。jobs：[(任务 id, target, qty, work_ms)]；`late` 在 t=500 时提交。",
        "Deux workers en bonne santé. jobs : [(id de tâche, target, qty, work_ms)] ; `late` est soumise à t=500.",
        "Два исправных воркера. jobs: [(id задачи, target, qty, work_ms)]; `late` отправляется в момент t=500.",
        "عاملان سليمان. jobs: [(معرّف المهمة، target، qty، work_ms)]؛ وتُرسل `late` عند t=500.",
        "正常なワーカー2台。jobs: [(ジョブ ID, target, qty, work_ms)]。`late` は t=500 に投入する。",
        "정상 워커 두 대. jobs: [(작업 id, target, qty, work_ms)]. `late`는 t=500에 넣는다."),
    "q_scen_stalled": T(
        "w1 takes the job, then is cut off from the broker long enough to lose its lease, and is slow: w2 gets the\n"
        "    job again and finishes first; w1 finishes later, after the network is back.",
        "w1 拿到任务后与代理断开足够久，失去了租约，而且它很慢：w2 再次拿到该任务并先完成；\n"
        "    网络恢复后 w1 才完成。",
        "w1 prend la tâche, puis est coupé du courtier assez longtemps pour perdre son bail, et il est lent :\n"
        "    w2 obtient à nouveau la tâche et finit le premier ; w1 finit plus tard, une fois le réseau revenu.",
        "w1 берёт задачу, затем теряет связь с брокером так надолго, что лишается аренды, и к тому же медленный:\n"
        "    w2 снова получает задачу и заканчивает первым; w1 заканчивает позже, когда сеть уже восстановилась.",
        "يأخذ w1 المهمة ثم ينقطع عن الوسيط مدة كافية ليفقد حجزه، وهو بطيء أيضًا: يحصل w2 على المهمة من جديد\n"
        "    وينهيها أولًا، ثم ينهيها w1 لاحقًا بعد عودة الشبكة.",
        "w1 がジョブを取り、リースを失うほど長くブローカーから切り離される。しかも遅い。w2 がもう一度ジョブを取って\n"
        "    先に終え、w1 はネットワーク復旧後に遅れて終える。",
        "w1이 작업을 받은 뒤 리스를 잃을 만큼 오래 브로커와 끊기고, 게다가 느리다. w2가 작업을 다시 받아\n"
        "    먼저 끝내고, w1은 네트워크가 돌아온 뒤 늦게 끝낸다."),
    "q_scen_long": T(
        "One job that takes `factor` lease times of work; two healthy workers.",
        "一个需要 `factor` 倍租约时长才能做完的任务；两个正常的 worker。",
        "Une tâche qui demande `factor` fois la durée du bail ; deux workers en bonne santé.",
        "Одна задача, работа над которой занимает `factor` сроков аренды; два исправных воркера.",
        "مهمة واحدة يستغرق عملها `factor` من أضعاف مدة الحجز؛ وعاملان سليمان.",
        "処理にリース時間の `factor` 倍かかるジョブ1件。正常なワーカー2台。",
        "리스 시간의 `factor`배가 걸리는 작업 하나. 정상 워커 두 대."),
    "q_scen_restart": T(
        "One worker. The {{service_title}}'s first reply to it is lost, and the {{service_title}} crashes and restarts\n"
        "    before the worker retries the request.",
        "一个 worker。{{service_title}}给它的第一次回复丢失了，而且在 worker 重试请求之前，\n"
        "    {{service_title}}崩溃并重启了。",
        "Un seul worker. La première réponse du {{service_title}} se perd, et le {{service_title}} plante puis\n"
        "    redémarre avant que le worker ne relance la requête.",
        "Один воркер. Первый ответ сервиса теряется, а {{service_title}} падает и перезапускается\n"
        "    до того, как воркер повторит запрос.",
        "عامل واحد. يضيع أول رد من {{service_title}} إليه، ثم تتعطل {{service_title}} وتُعاد\n"
        "    قبل أن يعيد العامل الطلب.",
        "ワーカー1台。{{service_title}}からの最初の応答が失われ、ワーカーがリクエストを再送する前に\n"
        "    {{service_title}}がクラッシュして再起動する。",
        "워커 한 대. {{service_title}}가 보낸 첫 응답이 사라지고, 워커가 요청을 다시 보내기 전에\n"
        "    {{service_title}}가 멈췄다가 재시작한다."),

    # ---------------------------------------------------------------- 重试客户端
    "r_client_mod": T(
        "Client of {{api}}, as {{use}} uses it inside the simulator.\n\n"
        "Calls are steps of a simulator process: `value = yield from client.{{op}}(...)`.\n",
        "{{api}} 的客户端，{{use}}在模拟器里就是这样使用它的。\n\n"
        "调用是模拟器进程中的步骤：`value = yield from client.{{op}}(...)`。\n",
        "Client pour {{api}}, tel que {{use}} l'utilise dans le simulateur.\n\n"
        "Les appels sont des étapes d'un processus du simulateur : `value = yield from client.{{op}}(...)`.\n",
        "Клиент {{api}} в том виде, в каком его использует {{use}} внутри симулятора.\n\n"
        "Вызовы — шаги процесса симулятора: `value = yield from client.{{op}}(...)`.\n",
        "عميل {{api}}، بالطريقة التي يُستخدم بها في {{use}} داخل المحاكي.\n\n"
        "الاستدعاءات خطوات في عملية داخل المحاكي: `value = yield from client.{{op}}(...)`.\n",
        "{{api}} のクライアント。シミュレータ内で{{use}}が使っている形のもの。\n\n"
        "呼び出しはシミュレータのプロセスのステップ: `value = yield from client.{{op}}(...)`。\n",
        "{{api}} 클라이언트. 시뮬레이터 안에서 {{use}}가 쓰는 형태 그대로다.\n\n"
        "호출은 시뮬레이터 프로세스의 단계다: `value = yield from client.{{op}}(...)`.\n"),
    "r_error_doc": T(
        'The service answered with an error, or did not answer in time (code "timeout").',
        '服务返回了错误，或没有按时回复（代码为 "timeout"）。',
        'Le service a répondu par une erreur, ou n\'a pas répondu à temps (code "timeout").',
        'Сервис ответил ошибкой или не ответил вовремя (код "timeout").',
        'ردّت الخدمة بخطأ أو لم تردّ في الوقت المحدد (الرمز "timeout").',
        'サービスがエラーを返したか、時間内に応答しなかった（コード "timeout"）。',
        '서비스가 오류로 응답했거나 제시간에 응답하지 않았다(코드 "timeout").'),
    "r_c_rng": T(
        "a seeded random.Random that belongs to this client", "属于这个客户端的、带种子的 random.Random",
        "un random.Random initialisé par graine, propre à ce client", "random.Random с зерном, принадлежащий этому клиенту",
        "كائن random.Random ذو بذرة يخص هذا العميل", "このクライアント専用のシード付き random.Random",
        "이 클라이언트 전용의 시드가 있는 random.Random"),
    "r_call_doc": T(
        "Send the request to the service and return its value; raise ServiceError if it fails.",
        "把请求发给服务并返回结果值；失败时抛出 ServiceError。",
        "Envoie la requête au service et renvoie sa valeur ; lève ServiceError en cas d'échec.",
        "Отправить запрос сервису и вернуть значение; при неудаче выбросить ServiceError.",
        "يرسل الطلب إلى الخدمة ويعيد قيمته، ويرمي ServiceError إذا فشل.",
        "サービスにリクエストを送り、その値を返す。失敗したら ServiceError を送出する。",
        "서비스에 요청을 보내고 그 값을 돌려준다. 실패하면 ServiceError를 던진다."),
    "r_delay_doc": T(
        "How long to wait before retry number `retry` (1 for the first retry).",
        "第 `retry` 次重试之前要等多久（第一次重试为 1）。",
        "Durée d'attente avant la nouvelle tentative numéro `retry` (1 pour la première).",
        "Сколько ждать перед повтором номер `retry` (1 — первый повтор).",
        "مدة الانتظار قبل إعادة المحاولة رقم `retry` (1 لأول إعادة).",
        "`retry` 回目のリトライ（最初のリトライが 1）の前に待つ時間。",
        "`retry`번째 재시도(첫 재시도가 1) 전에 기다릴 시간."),
    "r_stub_mod": T(
        "A scripted stand-in for {{api}}, used by the tests.", "{{api}} 的脚本化替身，供测试使用。",
        "Une doublure scriptée de {{api}}, utilisée par les tests.", "Заскриптованная замена {{api}} для тестов.",
        "بديل مبرمج مسبقًا لـ {{api}} تستخدمه الاختبارات.", "テストで使う、{{api}} のスクリプト化された代役。",
        "테스트에서 쓰는, 스크립트로 동작하는 {{api}} 대역."),
    "r_stub_doc": T(
        'Answers each request with the next item of `script`: "ok", an error code, ("throttled", retry_after_ms),\n'
        '    or "drop" (no answer at all).',
        '用 `script` 的下一项回答每个请求："ok"、一个错误代码、("throttled", retry_after_ms)，\n'
        '    或 "drop"（完全不回复）。',
        'Répond à chaque requête avec l\'élément suivant de `script` : "ok", un code d\'erreur,\n'
        '    ("throttled", retry_after_ms), ou "drop" (aucune réponse).',
        'Отвечает на каждый запрос следующим элементом `script`: "ok", кодом ошибки, ("throttled", retry_after_ms)\n'
        '    или "drop" (вообще без ответа).',
        'يجيب عن كل طلب بالعنصر التالي من `script`: "ok"، أو رمز خطأ، أو ("throttled", retry_after_ms)،\n'
        '    أو "drop" (بلا رد إطلاقًا).',
        '各リクエストに `script` の次の項目で答える。"ok"、エラーコード、("throttled", retry_after_ms)、\n'
        '    または "drop"（まったく応答しない）。',
        '요청마다 `script`의 다음 항목으로 응답한다. "ok", 오류 코드, ("throttled", retry_after_ms),\n'
        '    또는 "drop"(전혀 응답하지 않음).'),
    "r_c_attempts": T(
        "(time the request arrived, request_id)", "（请求到达的时间, request_id）",
        "(heure d'arrivée de la requête, request_id)", "(время прихода запроса, request_id)",
        "(وقت وصول الطلب، request_id)", "（リクエストの到着時刻, request_id）", "(요청 도착 시각, request_id)"),
    "r_run_doc": T(
        "One {{op}} call of the client against the stub. Returns (process, arrival times, request ids).",
        "客户端对替身发起一次 {{op}} 调用。返回（进程, 到达时间, 请求 id）。",
        "Un appel {{op}} du client contre la doublure. Renvoie (processus, heures d'arrivée, identifiants de requête).",
        "Один вызов {{op}} клиента против заглушки. Возвращает (процесс, времена прихода, id запросов).",
        "استدعاء {{op}} واحد من العميل على البديل. يعيد (العملية، أوقات الوصول، معرّفات الطلبات).",
        "クライアントから代役への {{op}} 呼び出しを1回行う。（プロセス, 到着時刻, リクエスト ID）を返す。",
        "클라이언트가 대역에 {{op}}를 한 번 호출한다. (프로세스, 도착 시각, 요청 id)를 돌려준다."),
    "r_unfinished": T("the call did not finish", "调用没有结束", "l'appel ne s'est pas terminé", "вызов не завершился",
                      "لم ينتهِ الاستدعاء", "呼び出しが終わらなかった", "호출이 끝나지 않았다"),
    "r_init_mod": T("Client library for {{api}}.", "{{api}} 的客户端库。", "Bibliothèque cliente pour {{api}}.",
                    "Клиентская библиотека {{api}}.", "مكتبة العميل لـ {{api}}.", "{{api}} のクライアントライブラリ。",
                    "{{api}} 클라이언트 라이브러리."),
}


# ================================================================ 皮肤：名词与名字

KV_SKIN = {
    "cfgstore": {
        "title": T("config store", "配置存储", "stockage de configuration", "хранилище конфигурации", "مخزن الإعدادات",
                   "設定ストア", "설정 저장소"),
        "title_gen_ru": "хранилища конфигурации",
        "what": T("Runtime configuration for our services", "各服务的运行时配置",
                  "La configuration d'exécution de nos services", "Конфигурация наших сервисов во время работы",
                  "إعدادات التشغيل لخدماتنا", "各サービスの実行時設定", "서비스 런타임 설정")},
    "sessions": {
        "title": T("session store", "会话存储", "stockage des sessions", "хранилище сессий", "مخزن الجلسات",
                   "セッションストア", "세션 저장소"),
        "title_gen_ru": "хранилища сессий",
        "what": T("Login sessions of the web shop", "网店的登录会话", "Les sessions de connexion de la boutique en ligne",
                  "Сессии входа интернет-магазина", "جلسات تسجيل الدخول في المتجر الإلكتروني", "ネットショップのログインセッション",
                  "온라인 쇼핑몰 로그인 세션")},
    "stock": {
        "title": T("stock counter store", "库存计数存储", "stockage des compteurs de stock", "хранилище счётчиков остатков",
                   "مخزن عدّادات المخزون", "在庫カウンタストア", "재고 카운터 저장소"),
        "title_gen_ru": "хранилища счётчиков остатков",
        "what": T("Warehouse stock counters", "仓库库存计数", "Les compteurs de stock de l'entrepôt",
                  "Счётчики остатков на складе", "عدّادات مخزون المستودع", "倉庫の在庫カウンタ", "창고 재고 카운터")},
    "ratelimit": {
        "title": T("rate-limit counter store", "限流计数存储", "stockage des compteurs de limitation de débit",
                   "хранилище счётчиков ограничения запросов", "مخزن عدّادات تحديد المعدّل", "レート制限カウンタストア",
                   "요청 제한 카운터 저장소"),
        "title_gen_ru": "хранилища счётчиков ограничения запросов",
        "what": T("Per-tenant request counters of the API gateway", "API 网关按租户统计的请求计数",
                  "Les compteurs de requêtes par client de la passerelle d'API",
                  "Счётчики запросов по арендаторам в API-шлюзе", "عدّادات الطلبات لكل مستأجر في بوابة الواجهات البرمجية",
                  "API ゲートウェイのテナント別リクエストカウンタ", "API 게이트웨이의 테넌트별 요청 카운터")},
    "scores": {
        "title": T("leaderboard store", "排行榜存储", "stockage du classement", "хранилище таблицы лидеров",
                   "مخزن لوحة المتصدرين", "ランキングストア", "리더보드 저장소"),
        "title_gen_ru": "хранилища таблицы лидеров",
        "what": T("Scores of the weekly game leaderboard", "每周游戏排行榜的分数",
                  "Les scores du classement hebdomadaire du jeu", "Очки еженедельной таблицы лидеров игры",
                  "نقاط لوحة المتصدرين الأسبوعية للعبة", "週間ゲームランキングのスコア", "주간 게임 리더보드 점수")},
}

QUEUE_SKIN = {
    "billing": {
        "title": T("billing jobs", "计费任务", "tâches de facturation", "задачи биллинга", "مهام الفوترة", "請求ジョブ",
                   "청구 작업"),
        "title_gen_ru": "задач биллинга",
        "noun": T("invoice runs", "账单批次", "cycles de facturation", "прогоны выставления счетов",
                  "دورات إصدار الفواتير", "請求バッチ", "청구서 발행 배치"),
        "service_title": T("ledger", "账本服务", "service de grand livre", "сервис учёта", "خدمة دفتر الحسابات",
                           "台帳サービス", "원장 서비스"),
        "twice": T("an account was charged twice", "同一个账户被扣了两次款", "un compte a été débité deux fois",
                   "со счёта дважды списали деньги", "خُصم المبلغ من حساب مرتين", "同じ口座に二重で課金されました",
                   "같은 계정에 요금이 두 번 청구됐어요")},
    "notify": {
        "title": T("notification jobs", "通知任务", "tâches de notification", "задачи уведомлений", "مهام الإشعارات",
                   "通知ジョブ", "알림 작업"),
        "title_gen_ru": "задач уведомлений",
        "noun": T("notification batches", "通知批次", "lots de notifications", "пакеты уведомлений", "دفعات الإشعارات",
                  "通知バッチ", "알림 배치"),
        "service_title": T("outbox", "发件箱服务", "service d'envoi", "сервис исходящих сообщений", "خدمة صندوق الصادر",
                           "送信サービス", "발송 서비스"),
        "twice": T("a recipient got the same notification twice", "同一个收件人收到了两次相同的通知",
                   "un destinataire a reçu deux fois la même notification", "получатель дважды получил одно и то же уведомление",
                   "وصل الإشعار نفسه إلى مستلم مرتين", "同じ受信者に同じ通知が2回届きました",
                   "같은 수신자에게 같은 알림이 두 번 갔어요")},
    "payouts": {
        "title": T("seller payout jobs", "卖家打款任务", "tâches de versement aux vendeurs", "задачи выплат продавцам",
                   "مهام دفعات البائعين", "出品者への支払いジョブ", "판매자 정산 지급 작업"),
        "title_gen_ru": "задач выплат продавцам",
        "noun": T("payouts", "打款", "versements", "выплаты", "الدفعات", "支払い", "정산 지급"),
        "service_title": T("payout bank", "打款服务", "service de paiement", "платёжный сервис", "خدمة الدفع",
                           "支払いサービス", "지급 서비스"),
        "twice": T("a seller was paid out twice", "同一个卖家被打了两次款", "un vendeur a été payé deux fois",
                   "продавцу заплатили дважды", "دُفع لبائع مرتين", "同じ出品者に2回支払われました",
                   "같은 판매자에게 두 번 지급됐어요")},
    "warehouse": {
        "title": T("stock reservation jobs", "库存预留任务", "tâches de réservation de stock", "задачи резервирования товара",
                   "مهام حجز المخزون", "在庫引当ジョブ", "재고 예약 작업"),
        "title_gen_ru": "задач резервирования товара",
        "noun": T("order reservations", "订单预留", "réservations de commandes", "резервы под заказы",
                  "حجوزات الطلبات", "注文の引当", "주문 재고 예약"),
        "service_title": T("reservation service", "预留服务", "service de réservation", "сервис резервирования",
                           "خدمة الحجز", "引当サービス", "예약 서비스"),
        "twice": T("stock for one order was reserved twice", "同一个订单的库存被预留了两次",
                   "le stock d'une commande a été réservé deux fois", "товар под один заказ зарезервировали дважды",
                   "حُجز مخزون طلب واحد مرتين", "1件の注文の在庫が2回引き当てられました", "주문 하나의 재고가 두 번 예약됐어요")},
    "credits": {
        "title": T("loyalty credit jobs", "积分发放任务", "tâches de crédits de fidélité", "задачи начисления бонусов",
                   "مهام نقاط الولاء", "ポイント付与ジョブ", "포인트 적립 작업"),
        "title_gen_ru": "задач начисления бонусов",
        "noun": T("credit grants", "积分发放", "attributions de crédits", "начисления бонусов", "عمليات منح النقاط",
                  "ポイント付与", "포인트 적립"),
        "service_title": T("credit bank", "积分服务", "service de crédits", "бонусный сервис", "خدمة النقاط",
                           "ポイントサービス", "포인트 서비스"),
        "twice": T("a customer was granted the same credits twice", "同一个客户的同一笔积分被发了两次",
                   "un client a reçu deux fois les mêmes crédits", "клиенту дважды начислили одни и те же бонусы",
                   "مُنح عميل النقاط نفسها مرتين", "同じ顧客に同じポイントが2回付与されました",
                   "같은 고객에게 같은 포인트가 두 번 적립됐어요")},
}

# 收件人的邮箱是标识符（ASCII），名字照各语言的习惯取
NOTIFY_TARGETS = T(
    ["ana@example.com", "li.wei@example.com", "omar@example.com", "jo@example.com"],
    ["wang.fang@example.cn", "li.na@example.cn", "zhang.wei@example.cn", "chen.jing@example.cn"],
    ["camille.martin@example.fr", "lucas.bernard@example.fr", "chloe.petit@example.fr", "hugo.durand@example.fr"],
    ["anna.ivanova@example.ru", "dmitry.petrov@example.ru", "olga.smirnova@example.ru", "ivan.kuznetsov@example.ru"],
    ["fatima.alharbi@example.sa", "omar.alqahtani@example.sa", "layla.hassan@example.sa", "yousef.alnasser@example.sa"],
    ["sato.yui@example.jp", "suzuki.haruto@example.jp", "takahashi.mei@example.jp", "tanaka.ren@example.jp"],
    ["kim.minji@example.kr", "lee.junho@example.kr", "park.seoyeon@example.kr", "choi.dohyun@example.kr"])

RETRY_SKIN = {
    "pricing": {"api": T("the pricing API", "定价 API", "l'API de tarification", "API ценообразования",
                         "واجهة التسعير البرمجية", "価格 API", "가격 API"),
                "use": T("the checkout service", "结账服务", "le service de passage en caisse", "сервис оформления заказа",
                         "خدمة إتمام الشراء", "決済サービス", "결제 서비스")},
    "geocode": {"api": T("the geocoding API", "地理编码 API", "l'API de géocodage", "API геокодирования",
                         "واجهة الترميز الجغرافي البرمجية", "ジオコーディング API", "지오코딩 API"),
                "use": T("the delivery planner", "配送规划服务", "le planificateur de livraisons", "планировщик доставки",
                         "مخطِّط التوصيل", "配送計画サービス", "배송 계획 서비스")},
    "blobs": {"api": T("the object storage API", "对象存储 API", "l'API de stockage d'objets", "API объектного хранилища",
                       "واجهة تخزين الكائنات البرمجية", "オブジェクトストレージ API", "오브젝트 스토리지 API"),
              "use": T("the invoice renderer", "发票渲染服务", "le générateur de factures", "генератор счетов",
                       "مولّد الفواتير", "請求書生成サービス", "청구서 생성 서비스")},
    "shipping": {"api": T("the shipping rates API", "运费 API", "l'API des tarifs d'expédition", "API тарифов доставки",
                          "واجهة أسعار الشحن البرمجية", "送料 API", "배송비 API"),
                 "use": T("the cart service", "购物车服务", "le service panier", "сервис корзины", "خدمة سلة التسوق",
                          "カートサービス", "장바구니 서비스")},
    "kyc": {"api": T("the identity verification API", "身份核验 API", "l'API de vérification d'identité",
                     "API проверки личности", "واجهة التحقق من الهوية البرمجية", "本人確認 API", "본인 인증 API"),
            "use": T("the onboarding flow", "开户流程", "le parcours d'inscription", "процесс регистрации клиентов",
                     "مسار تسجيل العملاء", "新規登録フロー", "가입 절차")},
    "search": {"api": T("the product search API", "商品搜索 API", "l'API de recherche de produits", "API поиска товаров",
                        "واجهة البحث عن المنتجات البرمجية", "商品検索 API", "상품 검색 API"),
               "use": T("the storefront", "店铺前台", "la vitrine en ligne", "витрина магазина", "واجهة المتجر",
                        "ストアフロント", "쇼핑몰 프런트")},
}
# 用户会用自己的语言写的参数值（地址、搜索词）；其余参数是标识符
RETRY_ARGS = {
    "geocode": {"address": T("221B Baker Street, London", "北京市朝阳区建国路88号", "12 rue de Rivoli, 75004 Paris",
                             "Москва, Тверская улица, 7", "طريق الملك فهد، حي العليا، الرياض",
                             "東京都千代田区丸の内一丁目1番1号", "서울특별시 중구 세종대로 110")},
    "search": {"q": T("wool socks", "羊毛袜", "chaussettes en laine", "шерстяные носки", "جوارب صوف", "ウールの靴下",
                      "울 양말")},
}
RETRY_HEADING = T("Client for {api}", "{api} 客户端", "Client de {api}", "Клиент {api}", "عميل {api}",
                  "{api} クライアント", "{api} 클라이언트")
RETRY_WHAT = T("Client library for {api}, used by {use}", "{api} 的客户端库，供{use}使用",
               "Bibliothèque cliente pour {api}, utilisée par {use}", "Клиентская библиотека {api}; ею пользуется {use}",
               "مكتبة العميل لـ {api}، وتُستخدم في {use}", "{api} のクライアントライブラリ。{use}が使っている",
               "{api} 클라이언트 라이브러리. {use}에서 사용한다")
QUEUE_WHAT = T(
    "Background {title} ({noun}) on our leased job queue, and the {service_title} that applies their side effects",
    "运行在我们带租约任务队列上的后台{title}（{noun}），以及执行其副作用的{service_title}",
    "Les {title} en arrière-plan ({noun}) sur notre file de tâches sous bail, et le {service_title} qui applique "
    "leurs effets de bord",
    "Фоновые {title} ({noun}) в нашей очереди задач с арендой и {service_title}, который выполняет зачисления по этим задачам",
    "{title} الخلفية ({noun}) على طابور المهام لدينا بنظام الحجز المؤقت، و{service_title} التي تطبّق آثارها الجانبية",
    "リース付きジョブキューで動くバックグラウンドの{title}（{noun}）と、その副作用を適用する{service_title}",
    "리스 기반 작업 큐에서 도는 백그라운드 {title}({noun}) 및 그 부수 효과를 적용하는 {service_title}")

LIST_SEP = T(", ", "、", ", ", ", ", "، ", "、", ", ")
FAILS = T(("fails", "fail"), ("", ""), ("le test en échec est", "les tests en échec sont"),
          ("падает тест", "падают тесты"), ("الاختبار الفاشل هو", "الاختبارات الفاشلة هي"), ("", ""), ("", ""))


# ================================================================ 症状（独立的分句，不带句末标点）

KV_SYMPTOM = {
    "lost-update-server": T(
        "concurrent increments lose updates, and a write with an outdated if_version is accepted",
        "并发自增会丢更新，而且带过期 if_version 的写入也被接受了",
        "des incréments concurrents se perdent, et une écriture avec un if_version périmé est acceptée",
        "одновременные инкременты теряются, а запись с устаревшим if_version принимается",
        "تضيع زيادات متزامنة، وتُقبل كتابة تحمل if_version قديمًا",
        "同時に行ったインクリメントが失われ、古い if_version を付けた書き込みまで受け付けられてしまいます",
        "동시에 증가시킨 값이 사라지고, 오래된 if_version을 단 쓰기도 받아들여져요"),
    "lost-update-client": T(
        "counters that several clients increment at the same time end up too low",
        "多个客户端同时自增的计数器，最后的值偏小",
        "les compteurs que plusieurs clients incrémentent en même temps finissent trop bas",
        "счётчики, которые несколько клиентов увеличивают одновременно, в итоге оказываются меньше, чем должны",
        "العدّادات التي يزيدها عدة عملاء في الوقت نفسه تنتهي بقيم أقل من المتوقع",
        "複数のクライアントが同時にインクリメントしたカウンタが、最終的に少なすぎる値になります",
        "여러 클라이언트가 동시에 올린 카운터가 결국 실제보다 작은 값이 돼요"),
    "ack-before-replication": T(
        "a write the client saw acknowledged was gone after the primary failed over",
        "客户端已经收到确认的写入，在主节点故障切换之后不见了",
        "une écriture confirmée au client avait disparu après le basculement du primaire",
        "запись, подтверждённая клиенту, пропала после переключения с основного узла",
        "اختفت كتابة كان العميل قد تلقى تأكيدها بعد تبديل العقدة الأساسية",
        "クライアントに確認応答を返した書き込みが、プライマリのフェイルオーバー後に消えていました",
        "클라이언트가 확인 응답을 받은 쓰기가 프라이머리 페일오버 뒤에 사라졌어요"),
    "out-of-order-apply": T(
        "after a failover the new primary served an older value than the last acknowledged write",
        "故障切换后，新主节点返回的值比最后一次已确认的写入还旧",
        "après un basculement, le nouveau primaire renvoyait une valeur plus ancienne que la dernière écriture confirmée",
        "после переключения новый основной узел отдавал значение старее последней подтверждённой записи",
        "بعد التبديل أعادت العقدة الأساسية الجديدة قيمة أقدم من آخر كتابة مؤكَّدة",
        "フェイルオーバー後、新しいプライマリが最後に確認応答した書き込みより古い値を返しました",
        "페일오버 뒤 새 프라이머리가 마지막으로 확인된 쓰기보다 오래된 값을 돌려줬어요"),
    "stale-read-after-failover": T(
        "a client that still talked to the old primary after a failover read an old value",
        "故障切换后仍连着旧主节点的客户端读到了旧值",
        "après un basculement, un client qui parlait encore à l'ancien primaire a lu une ancienne valeur",
        "клиент, который после переключения всё ещё обращался к старому основному узлу, прочитал устаревшее значение",
        "قرأ عميل ظل يتواصل مع العقدة الأساسية القديمة بعد التبديل قيمة قديمة",
        "フェイルオーバー後も古いプライマリにつないでいたクライアントが古い値を読みました",
        "페일오버 뒤에도 옛 프라이머리에 붙어 있던 클라이언트가 예전 값을 읽었어요"),
}

QUEUE_SYMPTOM = {
    "lease-token-not-checked": T(
        "a job that was handed to a second worker after the first one stalled is counted as completed twice, once by "
        "each worker",
        "第一个 worker 卡住后被转交给第二个 worker 的任务，被记成完成了两次，两个 worker 各记一次",
        "une tâche confiée à un second worker après le blocage du premier est comptée comme terminée deux fois, une "
        "fois par worker",
        "задача, переданная второму воркеру после того, как первый завис, засчитана как выполненная дважды — по разу "
        "от каждого воркера",
        "مهمة سُلِّمت إلى عامل ثانٍ بعد تعثّر الأول تُحسب مكتملة مرتين، مرة لكل عامل",
        "最初のワーカーが止まったあと2台目に渡されたジョブが、ワーカーごとに1回ずつ、合計2回完了扱いになります",
        "첫 번째 워커가 멈춘 뒤 두 번째 워커에게 넘어간 작업이 워커마다 한 번씩, 두 번 완료로 집계돼요"),
    "idempotency": T(
        "{twice} when its job was delivered a second time", "任务被第二次投递时，{twice}",
        "{twice} lorsque la tâche correspondante a été livrée une seconde fois",
        "{twice}, когда соответствующую задачу доставили повторно", "{twice} عندما سُلِّمت المهمة نفسها مرة ثانية",
        "ジョブが2回目に配信されたとき、{twice}", "작업이 한 번 더 전달됐을 때 {twice}"),
    "no-lease-heartbeat": T(
        "long-running jobs get picked up by a second worker while the first one is still on them",
        "运行时间长的任务，在第一个 worker 还在处理时就被第二个 worker 领走了",
        "les tâches longues sont reprises par un second worker alors que le premier travaille encore dessus",
        "долгие задачи забирает второй воркер, пока первый ещё над ними работает",
        "يلتقط عامل ثانٍ المهام الطويلة بينما لا يزال الأول يعمل عليها",
        "時間のかかるジョブが、最初のワーカーがまだ処理している途中で2台目のワーカーに拾われます",
        "오래 걸리는 작업을 첫 번째 워커가 아직 처리하는 중에 두 번째 워커가 가져가요"),
    "dedupe-not-durable": T(
        "after the {service_title} restarted, a retried request was applied a second time",
        "{service_title}重启之后，一个重试的请求又被执行了一次",
        "après le redémarrage du {service_title}, une requête relancée a été appliquée une seconde fois",
        "{service_title} перезапустился, и повторный запрос был применён второй раз",
        "بعد إعادة تشغيل {service_title} طُبِّق طلب أُعيدت محاولته مرة ثانية",
        "{service_title}の再起動後、再送されたリクエストがもう一度適用されました",
        "{service_title}가 재시작된 뒤 재시도된 요청이 한 번 더 적용됐어요"),
}


# ================================================================ 用户的话（str.format：{title} {pkg} {symptom} {tests} {module} {fails} …）

KV_REQUESTS = T(
    [
        "Our replicated {title} (the `{pkg}` package) has a regression: {symptom}. In the simulator the test suite "
        "fails on {tests} in {module}. The intended protocol is written down in docs/design.md. Please find the bug in "
        "the store and fix it so the whole suite passes. Leave the tests and the shared simulator in sim/ as they are.",
        "Something broke in the {title} last sprint: {symptom}. {module} reproduces it deterministically ({tests} "
        "{fails}). Can you track down the cause in `{pkg}/` and fix it? The design doc is docs/design.md. Please don't "
        "touch the tests or sim/, other teams share them.",
        "We had an incident with the {title}: {symptom}. The simulator tests in {module} reproduce it: {tests} {fails}. "
        "Please fix the store code in `{pkg}/` so that it follows docs/design.md and every test passes. The tests and "
        "sim/ must stay unchanged.",
    ],
    [
        "我们的多副本{title}（`{pkg}` 包）出现了回归：{symptom}。在模拟器里，{module} 的测试会失败（失败的用例：{tests}）。"
        "预期的协议写在 docs/design.md 里。请找出存储代码里的问题并修好，让整个测试套件通过。测试和共享模拟器 sim/ 请保持原样。",
        "上个迭代{title}出了问题：{symptom}。{module} 可以稳定复现（失败的用例：{tests}）。能帮忙在 `{pkg}/` 里查出原因并修掉吗？"
        "设计文档是 docs/design.md。测试和 sim/ 是其他团队共用的，请不要改。",
    ],
    [
        "Notre {title} répliqué (le paquet `{pkg}`) a une régression : {symptom}. Dans le simulateur, la suite de tests "
        "échoue ; {fails} {tests} dans {module}. Le protocole attendu est décrit dans docs/design.md. Pouvez-vous "
        "trouver le bogue dans le code du stockage et le corriger pour que toute la suite passe ? Ne touchez ni aux "
        "tests ni au simulateur partagé dans sim/.",
        "Depuis le dernier sprint, le {title} pose problème : {symptom}. {module} le reproduit de façon déterministe ; "
        "{fails} {tests}. Pouvez-vous trouver la cause dans `{pkg}/` et la corriger ? Le document de conception est "
        "docs/design.md. Merci de ne modifier ni les tests ni sim/, d'autres équipes les utilisent.",
    ],
    [
        "В нашем реплицируемом {title} (пакет `{pkg}`) регрессия: {symptom}. В симуляторе в {module} {fails} {tests}. "
        "Ожидаемый протокол описан в docs/design.md. Найдите, пожалуйста, ошибку в коде хранилища и исправьте её, "
        "чтобы проходил весь набор тестов. Тесты и общий симулятор в sim/ не меняйте.",
        "После последнего спринта сломалось {title}: {symptom}. {module} воспроизводит это детерминированно: {fails} "
        "{tests}. Найдите причину в `{pkg}/` и исправьте её, пожалуйста. Проектный документ — docs/design.md. Тесты и "
        "sim/ общие с другими командами, их не трогайте.",
    ],
    [
        "ظهر تراجع في {title} المكرَّر لدينا (الحزمة `{pkg}`): {symptom}. في المحاكي تفشل مجموعة الاختبارات؛ {fails} "
        "{tests} في {module}. البروتوكول المطلوب موصوف في docs/design.md. أرجو أن تجد الخطأ في شيفرة المخزن وتصلحه حتى "
        "تنجح المجموعة كلها، وأن تترك الاختبارات والمحاكي المشترك في sim/ كما هي.",
        "حدث عطل في {title} منذ الدورة الماضية: {symptom}. يعيد {module} إنتاج المشكلة بشكل حتمي؛ {fails} {tests}. "
        "هل يمكنك تتبّع السبب في `{pkg}/` وإصلاحه؟ وثيقة التصميم هي docs/design.md. من فضلك لا تعدّل الاختبارات ولا "
        "sim/ فهي مشتركة مع فرق أخرى.",
    ],
    [
        "レプリケーションしている{title}（`{pkg}` パッケージ）でリグレッションが起きています。{symptom}。シミュレータ上で "
        "{module} のテストが失敗します（失敗するテスト: {tests}）。本来のプロトコルは docs/design.md に書いてあります。"
        "ストアのコードのバグを見つけて、テストスイート全体が通るように直してください。テストと共有シミュレータの sim/ は"
        "そのままにしてください。",
        "前回のスプリント以降、{title}がおかしくなりました。{symptom}。{module} で確実に再現できます（失敗するテスト: "
        "{tests}）。`{pkg}/` の中で原因を突き止めて修正してもらえますか。設計ドキュメントは docs/design.md です。テストと "
        "sim/ はほかのチームと共有しているので変更しないでください。",
    ],
    [
        "복제 구조로 운영하는 {title}(`{pkg}` 패키지)에 회귀 버그가 생겼어요. {symptom}. 시뮬레이터에서 {module} 테스트가 "
        "실패해요(실패하는 테스트: {tests}). 원래 프로토콜은 docs/design.md에 정리되어 있어요. 저장소 코드의 버그를 찾아서 "
        "테스트 전체가 통과하도록 고쳐 주세요. 테스트와 공용 시뮬레이터 sim/은 그대로 두세요.",
        "지난 스프린트 이후 {title}에 문제가 생겼어요. {symptom}. {module}에서 결정적으로 재현돼요(실패하는 테스트: {tests}). "
        "`{pkg}/`에서 원인을 찾아 고쳐 줄 수 있을까요? 설계 문서는 docs/design.md예요. 테스트와 sim/은 다른 팀과 같이 "
        "쓰니 건드리지 말아 주세요.",
    ])

QUEUE_REQUESTS = T(
    [
        "Since we moved {noun} onto the new job queue we see duplicates: {symptom}. {module} reproduces it in the "
        "simulator ({tests} {fails}). The queue contract is in docs/queue-contract.md. Please fix the bug in `{pkg}/`; "
        "the tests and the shared simulator in sim/ must stay as they are.",
        "On-call note from last night: {symptom}. The deterministic tests in {module} catch it: {tests} {fails}. Can "
        "you find the cause in the `{pkg}` package and fix it so it follows docs/queue-contract.md? Please don't edit "
        "the tests or sim/.",
        "Bug report for the {title}: {symptom}. The simulator tests in {module} catch it ({tests}). Please fix the code "
        "in `{pkg}/` so that the whole suite passes again, without changing the tests or sim/. The contract we promised "
        "is docs/queue-contract.md.",
    ],
    [
        "{noun}迁到新的任务队列之后出现了重复：{symptom}。{module} 能在模拟器里复现（失败的用例：{tests}）。队列的约定写在 "
        "docs/queue-contract.md。请修好 `{pkg}/` 里的问题；测试和共享模拟器 sim/ 必须保持不变。",
        "昨晚值班记录：{symptom}。{module} 里的确定性测试能抓到它（失败的用例：{tests}）。能帮忙在 `{pkg}` 包里找出原因并修好，"
        "让它符合 docs/queue-contract.md 吗？请不要改测试和 sim/。",
    ],
    [
        "Depuis que les {noun} passent par la nouvelle file de tâches, nous voyons des doublons : {symptom}. {module} "
        "le reproduit dans le simulateur ; {fails} {tests}. Le contrat de la file est dans docs/queue-contract.md. "
        "Pouvez-vous corriger le bogue dans `{pkg}/` ? Les tests et le simulateur partagé dans sim/ doivent rester tels "
        "quels.",
        "Note d'astreinte de cette nuit : {symptom}. Les tests déterministes de {module} le détectent ; {fails} {tests}. "
        "Pouvez-vous trouver la cause dans le paquet `{pkg}` et la corriger pour respecter docs/queue-contract.md ? "
        "Merci de ne modifier ni les tests ni sim/.",
    ],
    [
        "С тех пор как {noun} идут через новую очередь задач, у нас появились дубли: {symptom}. {module} воспроизводит "
        "это в симуляторе: {fails} {tests}. Контракт очереди описан в docs/queue-contract.md. Исправьте, пожалуйста, "
        "ошибку в `{pkg}/`; тесты и общий симулятор в sim/ должны остаться как есть.",
        "Заметка дежурного за прошлую ночь: {symptom}. Детерминированные тесты в {module} это ловят: {fails} {tests}. "
        "Найдите причину в пакете `{pkg}` и исправьте её так, чтобы код соответствовал docs/queue-contract.md. Тесты и "
        "sim/ не трогайте.",
    ],
    [
        "منذ أن نقلنا {noun} إلى طابور المهام الجديد ونحن نرى تكرارات: {symptom}. يعيد {module} إنتاج ذلك في المحاكي؛ "
        "{fails} {tests}. عقد الطابور موجود في docs/queue-contract.md. أرجو إصلاح الخطأ في `{pkg}/`، مع إبقاء الاختبارات "
        "والمحاكي المشترك في sim/ كما هي.",
        "ملاحظة المناوبة من الليلة الماضية: {symptom}. تكشف الاختبارات الحتمية في {module} هذه المشكلة؛ {fails} {tests}. "
        "هل يمكنك إيجاد السبب في الحزمة `{pkg}` وإصلاحه بحيث يلتزم بـ docs/queue-contract.md؟ من فضلك لا تعدّل "
        "الاختبارات ولا sim/.",
    ],
    [
        "{noun}を新しいジョブキューに移してから重複が出ています。{symptom}。シミュレータ上で {module} が再現します"
        "（失敗するテスト: {tests}）。キューの約束事は docs/queue-contract.md にあります。`{pkg}/` のバグを直してください。"
        "テストと共有シミュレータの sim/ は変更しないでください。",
        "昨夜のオンコールメモです。{symptom}。{module} の決定的なテストで検出できます（失敗するテスト: {tests}）。`{pkg}` "
        "パッケージの中で原因を見つけて、docs/queue-contract.md に沿うように直してもらえますか。テストと sim/ は編集しないで"
        "ください。",
    ],
    [
        "새 작업 큐로 옮긴 뒤로 {noun}에서 중복이 생기고 있어요. {symptom}. 시뮬레이터에서 {module}로 재현돼요"
        "(실패하는 테스트: {tests}). 큐 계약은 docs/queue-contract.md에 있어요. `{pkg}/`의 버그를 고쳐 주세요. 테스트와 "
        "공용 시뮬레이터 sim/은 그대로 두어야 해요.",
        "어젯밤 온콜 메모예요. {symptom}. {module}의 결정적 테스트가 이 문제를 잡아내요(실패하는 테스트: {tests}). `{pkg}` "
        "패키지에서 원인을 찾아 docs/queue-contract.md에 맞게 고쳐 줄 수 있을까요? 테스트와 sim/은 수정하지 말아 주세요.",
    ])

RETRY_REQUESTS = T(
    [
        "`{Client}` (in `{pkg}/client.py`) tries every call to {api} once and gives up on the first error, which hurts "
        "us whenever the provider has a brownout. We wrote down how it should retry in docs/retry-policy.md. Please "
        "implement that policy in the client. The policy is pinned down by tests/test_retry_policy.py, and most of "
        "those tests fail right now. Leave the tests and the shared simulator in sim/ unchanged.",
        "Can you add retries to our client for {api}? Right now `{Client}.call` in `{pkg}/client.py` makes a single "
        "attempt. The rules (which errors, how many attempts, backoff, jitter, Retry-After, deadline) are in "
        "docs/retry-policy.md, and tests/test_retry_policy.py checks them in the simulator; most of it is red. Please "
        "don't change the tests or sim/.",
        "{use_cap} keeps failing when {api} blips, because `{Client}` never retries. Please implement "
        "docs/retry-policy.md in `{pkg}/client.py` so that tests/test_retry_policy.py passes. The tests and sim/ are "
        "shared and must stay as they are.",
    ],
    [
        "`{Client}`（在 `{pkg}/client.py` 里）调用{api} 时每次只试一次，一出错就放弃；供应商一抖动我们就受影响。重试规则我们写在了 "
        "docs/retry-policy.md 里，请在客户端里实现这套策略。tests/test_retry_policy.py 用来固定这套策略，现在大部分测试都失败。"
        "测试和共享模拟器 sim/ 请不要改。",
        "{use}一遇到{api} 抖动就失败，因为 `{Client}` 从来不重试。请在 `{pkg}/client.py` 里实现 docs/retry-policy.md，"
        "让 tests/test_retry_policy.py 通过。测试和 sim/ 是共用的，必须保持原样。",
    ],
    [
        "`{Client}` (dans `{pkg}/client.py`) n'essaie chaque appel à {api} qu'une seule fois et abandonne à la première "
        "erreur, ce qui nous pénalise à chaque baisse de service du fournisseur. Nous avons décrit la manière de "
        "réessayer dans docs/retry-policy.md. Pouvez-vous implémenter cette politique dans le client ? Elle est fixée "
        "par tests/test_retry_policy.py, dont la plupart des tests échouent pour l'instant. Ne modifiez ni les tests ni "
        "le simulateur partagé dans sim/.",
        "{use_cap} tombe en erreur dès que {api} a un hoquet, parce que `{Client}` ne réessaie jamais. Pouvez-vous "
        "implémenter docs/retry-policy.md dans `{pkg}/client.py` pour que tests/test_retry_policy.py passe ? Les tests "
        "et sim/ sont partagés et doivent rester tels quels.",
    ],
    [
        "`{Client}` (в `{pkg}/client.py`) делает к {api} только одну попытку и сдаётся при первой ошибке, а это бьёт "
        "по нам при каждом сбое у поставщика. Правила повторов мы описали в docs/retry-policy.md. Реализуйте, "
        "пожалуйста, эту политику в клиенте. Её проверяет tests/test_retry_policy.py, и сейчас большинство тестов там "
        "падает. Тесты и общий симулятор в sim/ не меняйте.",
        "{use_cap} падает при каждом сбое {api}, потому что `{Client}` никогда не повторяет запросы. Реализуйте, "
        "пожалуйста, docs/retry-policy.md в `{pkg}/client.py`, чтобы проходил tests/test_retry_policy.py. Тесты и sim/ "
        "общие, их нужно оставить как есть.",
    ],
    [
        "يحاول `{Client}` (في `{pkg}/client.py`) كل استدعاء إلى {api} مرة واحدة فقط ويستسلم عند أول خطأ، وهذا يضرّنا "
        "كلما تعثّر المزوّد. كتبنا قواعد إعادة المحاولة في docs/retry-policy.md، فأرجو تطبيق هذه السياسة في العميل. "
        "يثبّت الملف tests/test_retry_policy.py هذه السياسة، ومعظم اختباراته تفشل الآن. لا تعدّل الاختبارات ولا المحاكي "
        "المشترك في sim/.",
        "تفشل الطلبات في {use} كلما اضطربت {api}، لأن `{Client}` لا يعيد المحاولة أبدًا. أرجو تطبيق docs/retry-policy.md "
        "في `{pkg}/client.py` حتى ينجح tests/test_retry_policy.py. الاختبارات و sim/ مشتركة ويجب أن تبقى كما هي.",
    ],
    [
        "`{Client}`（`{pkg}/client.py`）は{api} への呼び出しを1回しか試さず、最初のエラーであきらめてしまうため、提供元の調子が"
        "悪くなるたびに影響を受けています。リトライのルールは docs/retry-policy.md にまとめました。このポリシーをクライアントに"
        "実装してください。ポリシーは tests/test_retry_policy.py で固定していて、今はほとんどのテストが失敗します。テストと"
        "共有シミュレータの sim/ は変更しないでください。",
        "`{Client}` がまったくリトライしないので、{api} が不安定になるたびに{use}が失敗しています。`{pkg}/client.py` に "
        "docs/retry-policy.md を実装して、tests/test_retry_policy.py が通るようにしてください。テストと sim/ は共有なので、"
        "そのままにしておく必要があります。",
    ],
    [
        "`{Client}`(`{pkg}/client.py`)는 {api} 호출을 한 번만 시도하고 첫 오류에서 포기해서, 공급자 쪽이 불안정할 때마다 "
        "피해를 보고 있어요. 재시도 규칙은 docs/retry-policy.md에 정리해 두었어요. 이 정책을 클라이언트에 구현해 주세요. "
        "정책은 tests/test_retry_policy.py로 고정되어 있고, 지금은 대부분의 테스트가 실패해요. 테스트와 공용 시뮬레이터 "
        "sim/은 바꾸지 마세요.",
        "`{Client}`가 전혀 재시도하지 않아서 {api}가 불안정할 때마다 {use}에서 실패가 나요. `{pkg}/client.py`에 "
        "docs/retry-policy.md를 구현해서 tests/test_retry_policy.py가 통과하게 해 주세요. 테스트와 sim/은 공용이라 그대로 "
        "두어야 해요.",
    ])


# ================================================================ 工作目录文档（{{占位符}} 由 dist.fill 填）

README = T(
    """# {{heading}}

{{what}}. The code runs inside `sim/`, the deterministic discrete-event simulator that our
distributed services share: virtual time in milliseconds, a seeded network that can delay, reorder,
drop and partition messages, durable per-node storage, crashes and restarts. Nothing in it reads the
wall clock, so a test gives the same result on every run.

{{layout}}- `sim/`: the shared simulator. The platform team owns it; it is not changed in this repository.
- `tests/`: the test suite.

The specification is `{{spec}}`. Run the whole suite from this directory:

    python3 -m unittest discover -s tests -t .

Run one test:

    python3 -m unittest tests.<module>.<Class>.<test_name>
""",
    """# {{heading}}

{{what}}。代码运行在 `sim/` 里，这是我们各个分布式服务共用的确定性离散事件模拟器：以毫秒计的虚拟时间、
可以延迟、乱序、丢弃和分区消息的带种子网络、每个节点的持久存储、崩溃与重启。模拟器不读取墙上时钟，
所以同一个测试每次运行的结果都一样。

{{layout}}- `sim/`：共享模拟器，归平台团队所有，本仓库不修改它。
- `tests/`：测试套件。

规格是 `{{spec}}`。在本目录下运行全部测试：

    python3 -m unittest discover -s tests -t .

运行单个测试：

    python3 -m unittest tests.<模块>.<类>.<测试名>
""",
    """# {{heading}}

Ce dépôt contient : {{what}}. Le code tourne dans `sim/`, le simulateur déterministe à événements discrets que partagent nos
services distribués : temps virtuel en millisecondes, réseau à graine qui peut retarder, réordonner
ou perdre des messages et être partitionné, stockage durable par nœud, plantages et redémarrages. Rien n'y lit
l'horloge système : un test donne le même résultat à chaque exécution.

{{layout}}- `sim/` : le simulateur partagé. Il appartient à l'équipe plateforme et n'est pas modifié dans ce dépôt.
- `tests/` : la suite de tests.

La spécification est `{{spec}}`. Pour lancer toute la suite depuis ce répertoire :

    python3 -m unittest discover -s tests -t .

Pour lancer un seul test :

    python3 -m unittest tests.<module>.<Classe>.<nom_du_test>
""",
    """# {{heading}}

{{what}}. Код работает внутри `sim/` — детерминированного симулятора дискретных событий, общего для наших
распределённых сервисов: виртуальное время в миллисекундах, модель сети, использующая фиксированное начальное значение генератора случайных чисел и позволяющая задерживать,
переупорядочивать, терять и разделять сообщения, постоянное хранилище у каждого узла, падения и перезапуски.
Системные часы в нём не читаются, поэтому тест при каждом прогоне даёт один и тот же результат.

{{layout}}- `sim/`: общий симулятор. Им владеет платформенная команда; в этом репозитории он не меняется.
- `tests/`: набор тестов.

Спецификация — `{{spec}}`. Запустить все тесты из этого каталога:

    python3 -m unittest discover -s tests -t .

Запустить один тест:

    python3 -m unittest tests.<модуль>.<Класс>.<имя_теста>
""",
    """# {{heading}}

{{what}}. تعمل الشيفرة داخل `sim/`، وهو محاكي الأحداث المنفصلة الحتمي الذي تتشاركه خدماتنا الموزعة:
زمن افتراضي بالمللي ثانية، ومحاكاة للشبكة تُهيَّأ ببذرة عشوائية ويمكنها تأخير الرسائل وتغيير ترتيبها وإسقاطها وتقسيم الشبكة،
وتخزين دائم لكل عقدة، وتعطّل وإعادة تشغيل. لا شيء فيه يقرأ ساعة النظام، لذلك يعطي الاختبار النتيجة نفسها في كل تشغيل.

{{layout}}- `sim/`: المحاكي المشترك. يملكه فريق المنصة، ولا يُعدَّل في هذا المستودع.
- `tests/`: مجموعة الاختبارات.

المواصفة هي `{{spec}}`. لتشغيل كل الاختبارات من هذا المجلد:

    python3 -m unittest discover -s tests -t .

لتشغيل اختبار واحد:

    python3 -m unittest tests.<module>.<Class>.<test_name>
""",
    """# {{heading}}

{{what}}。コードは `sim/` の中で動く。`sim/` は社内の分散サービスで共有している決定的な離散イベントシミュレータで、
ミリ秒単位の仮想時間、メッセージの遅延・順序入れ替え・欠落・分断ができるシード付きネットワーク、ノードごとの
永続ストレージ、クラッシュと再起動を備えている。実時間の時計は読まないので、同じテストは毎回同じ結果になる。

{{layout}}- `sim/`: 共有シミュレータ。プラットフォームチームの持ち物で、このリポジトリでは変更しない。
- `tests/`: テストスイート。

仕様は `{{spec}}`。このディレクトリでテストを全部実行するには:

    python3 -m unittest discover -s tests -t .

テストを1つだけ実行するには:

    python3 -m unittest tests.<モジュール>.<クラス>.<テスト名>
""",
    """# {{heading}}

{{what}}. 코드는 `sim/` 안에서 돈다. `sim/`은 사내 분산 서비스들이 함께 쓰는 결정적 이산 사건 시뮬레이터로,
밀리초 단위 가상 시간, 메시지를 지연·재정렬·유실·분할할 수 있는 시드 기반 네트워크, 노드별 영구 저장소,
장애와 재시작을 제공한다. 실제 시계를 읽지 않으므로 같은 테스트는 매번 같은 결과를 낸다.

{{layout}}- `sim/`: 공용 시뮬레이터. 플랫폼 팀 소유이며 이 저장소에서는 수정하지 않는다.
- `tests/`: 테스트 모음.

명세 문서는 `{{spec}}`이다. 이 디렉터리에서 전체 테스트를 실행하려면:

    python3 -m unittest discover -s tests -t .

테스트 하나만 실행하려면:

    python3 -m unittest tests.<모듈>.<클래스>.<테스트_이름>
""")

KV_LAYOUT = T(
    "- `{{pkg}}/`: the store: `server.py` (a replica), `coordinator.py` (views), `client.py` (client library),\n"
    "  `cluster.py` (builds a cluster inside the simulator).\n"
    "- `docs/design.md`: the replication design. The code must follow it.\n",
    "- `{{pkg}}/`：存储本身：`server.py`（副本）、`coordinator.py`（视图）、`client.py`（客户端库）、\n"
    "  `cluster.py`（在模拟器里搭集群）。\n"
    "- `docs/design.md`：复制设计，代码必须遵守它。\n",
    "- `{{pkg}}/` : le stockage : `server.py` (une réplique), `coordinator.py` (les vues), `client.py` (bibliothèque\n"
    "  cliente), `cluster.py` (construit un cluster dans le simulateur).\n"
    "- `docs/design.md` : la conception de la réplication. Le code doit la respecter.\n",
    "- `{{pkg}}/`: само хранилище: `server.py` (реплика), `coordinator.py` (представления), `client.py` (клиентская\n"
    "  библиотека), `cluster.py` (собирает кластер в симуляторе).\n"
    "- `docs/design.md`: проект репликации. Код должен ему следовать.\n",
    "- `{{pkg}}/`: المخزن نفسه: `server.py` (نسخة متماثلة)، و `coordinator.py` (تكوينات العنقود)، و `client.py` (مكتبة العميل)،\n"
    "  و `cluster.py` (يبني عنقودًا داخل المحاكي).\n"
    "- `docs/design.md`: تصميم النسخ المتماثل، ويجب أن تلتزم به الشيفرة.\n",
    "- `{{pkg}}/`: ストア本体。`server.py`（レプリカ）、`coordinator.py`（ビュー）、`client.py`（クライアントライブラリ）、\n"
    "  `cluster.py`（シミュレータ内にクラスタを組む）。\n"
    "- `docs/design.md`: レプリケーション設計。コードはこれに従うこと。\n",
    "- `{{pkg}}/`: 저장소 본체. `server.py`(복제본), `coordinator.py`(뷰), `client.py`(클라이언트 라이브러리),\n"
    "  `cluster.py`(시뮬레이터 안에 클러스터 구성).\n"
    "- `docs/design.md`: 복제 설계. 코드는 이것을 따라야 한다.\n")

QUEUE_LAYOUT = T(
    "- `{{pkg}}/`: `broker.py` (leases), `worker.py` (workers), `{{service}}.py` (the {{service_title}}),\n"
    "  `deployment.py` (builds a deployment inside the simulator).\n"
    "- `docs/queue-contract.md`: the contract between broker, workers and the {{service_title}}.\n",
    "- `{{pkg}}/`：`broker.py`（租约）、`worker.py`（worker）、`{{service}}.py`（{{service_title}}）、\n"
    "  `deployment.py`（在模拟器里搭部署）。\n"
    "- `docs/queue-contract.md`：代理、worker 与{{service_title}}之间的约定。\n",
    "- `{{pkg}}/` : `broker.py` (les baux), `worker.py` (les workers), `{{service}}.py` (le {{service_title}}),\n"
    "  `deployment.py` (construit un déploiement dans le simulateur).\n"
    "- `docs/queue-contract.md` : le contrat entre le courtier, les workers et le {{service_title}}.\n",
    "- `{{pkg}}/`: `broker.py` (аренды), `worker.py` (воркеры), `{{service}}.py` ({{service_title}}),\n"
    "  `deployment.py` (собирает развёртывание в симуляторе).\n"
    "- `docs/queue-contract.md`: контракт между брокером, воркерами и сервисом.\n",
    "- `{{pkg}}/`: `broker.py` (الحجوزات)، و `worker.py` (العمّال)، و `{{service}}.py` ({{service_title}})،\n"
    "  و `deployment.py` (يُعِدّ بيئة النشر داخل المحاكي).\n"
    "- `docs/queue-contract.md`: العقد بين الوسيط والعمّال و{{service_title}}.\n",
    "- `{{pkg}}/`: `broker.py`（リース）、`worker.py`（ワーカー）、`{{service}}.py`（{{service_title}}）、\n"
    "  `deployment.py`（シミュレータ内に構成を組む）。\n"
    "- `docs/queue-contract.md`: ブローカー、ワーカー、{{service_title}}の間の約束事。\n",
    "- `{{pkg}}/`: `broker.py`(리스), `worker.py`(워커), `{{service}}.py`({{service_title}}),\n"
    "  `deployment.py`(시뮬레이터 안에 배포 구성).\n"
    "- `docs/queue-contract.md`: 브로커, 워커, {{service_title}} 사이의 계약.\n")

RETRY_LAYOUT = T(
    "- `{{pkg}}/client.py`: `{{Client}}`, the client library.\n"
    "- `docs/retry-policy.md`: the retry policy the client must follow.\n"
    "- `tests/stub_service.py`: a scripted stand-in for {{api}}, used by the tests.\n",
    "- `{{pkg}}/client.py`：客户端库 `{{Client}}`。\n"
    "- `docs/retry-policy.md`：客户端必须遵守的重试策略。\n"
    "- `tests/stub_service.py`：{{api}} 的脚本化替身，供测试使用。\n",
    "- `{{pkg}}/client.py` : `{{Client}}`, la bibliothèque cliente.\n"
    "- `docs/retry-policy.md` : la politique de nouvelles tentatives que le client doit suivre.\n"
    "- `tests/stub_service.py` : une doublure scriptée de {{api}}, utilisée par les tests.\n",
    "- `{{pkg}}/client.py`: `{{Client}}`, клиентская библиотека.\n"
    "- `docs/retry-policy.md`: политика повторов, которой должен следовать клиент.\n"
    "- `tests/stub_service.py`: тестовая заглушка для {{api}}, отвечающая по заданному сценарию.\n",
    "- `{{pkg}}/client.py`: `{{Client}}`، مكتبة العميل.\n"
    "- `docs/retry-policy.md`: سياسة إعادة المحاولة التي يجب أن يتبعها العميل.\n"
    "- `tests/stub_service.py`: بديل مبرمج مسبقًا لـ {{api}} تستخدمه الاختبارات.\n",
    "- `{{pkg}}/client.py`: クライアントライブラリ `{{Client}}`。\n"
    "- `docs/retry-policy.md`: クライアントが従うべきリトライポリシー。\n"
    "- `tests/stub_service.py`: テストで使う {{api}} の代役。\n",
    "- `{{pkg}}/client.py`: 클라이언트 라이브러리 `{{Client}}`.\n"
    "- `docs/retry-policy.md`: 클라이언트가 따라야 하는 재시도 정책.\n"
    "- `tests/stub_service.py`: 테스트에서 쓰는 {{api}} 대역.\n")

KV_DESIGN = T(
    """# {{heading}}: replication design

The {{title}} keeps every key on three replicas. One replica is the **primary**, the others are
**backups**. The coordinator (`{{pkg}}/coordinator.py`) is the only source of truth about who is
primary: it hands out **views** `(epoch, primary, backups)` with strictly increasing epochs.

## Rules

1. **Views.** A replica adopts a view only if its epoch is not lower than the one it has. A replica
   that becomes primary in a new view first sends its whole state (`sync`) to its backups.
2. **Versions.** Every key has a version; a missing key is at version 0. Each accepted write
   increments the version by one. A `put` that carries `if_version` is applied only if the key is
   still at that version; otherwise the primary answers `version_conflict` with the current version
   and changes nothing. `Client.incr` relies on this: it reads, writes with `if_version`, and starts
   over on a conflict, so that concurrent increments are never lost.
3. **Replication.** The primary gives every accepted write the next sequence number and sends it to
   all backups as `replicate`. Backups apply writes **in sequence-number order**: a write that
   arrives early waits until all earlier ones have been applied. A backup acks a sequence number
   only after it has applied it.
4. **Acknowledging writes.** The primary answers the client only after **every** backup of its view
   has acked the write. A write that a client saw acknowledged must survive a failure of the primary.
5. **Reads.** Before answering a `get`, the primary checks that its view is still current: it sends
   `ping(epoch)` to every backup and answers only when all of them have answered `pong`. A replica
   that has seen a higher epoch answers `stale` instead. A primary that receives `stale` with a
   higher epoch stops acting as primary and answers its waiting requests with `not_primary`; the
   client then asks the coordinator again. An old primary must never answer a read with data older
   than a write that the new primary has acknowledged.
6. **Fencing.** Replicas refuse `replicate`, `sync` and `ping` from an epoch lower than their own and
   answer `stale`.

## Messages

| Message | From → to | Fields |
| --- | --- | --- |
| `view` | coordinator → replicas | epoch, primary, backups |
| `where` | client → coordinator | (reply: epoch, primary, backups) |
| `get` | client → primary | key (reply: value, version) |
| `put` | client → primary | key, value, if_version (optional) (reply: version, or error) |
| `sync` | new primary → backups | epoch, seq, data |
| `replicate`, `replicate_ack` | primary ↔ backups | epoch, seq, key, value, version |
| `ping`, `pong` | primary ↔ backups | epoch, token |
| `stale` | any replica → sender | epoch |

Errors a client can get: `not_primary`, `version_conflict`, `timeout`.
""",
    """# {{heading}}：复制设计

{{title}}把每个键保存在三个副本上。其中一个副本是**主节点**（primary），其余是**备份**（backup）。
协调者（`{{pkg}}/coordinator.py`）是“谁是主节点”的唯一依据：它发布**视图** `(epoch, primary, backups)`，epoch 严格递增。

## 规则

1. **视图。** 副本只接受 epoch 不低于自己当前 epoch 的视图。在新视图中成为主节点的副本，先把自己的全部状态（`sync`）发给它的备份。
2. **版本。** 每个键都有版本号；不存在的键版本为 0。每次被接受的写入让版本加一。带 `if_version` 的 `put` 只有在键仍处于该版本时才会生效；否则主节点回复 `version_conflict` 并附上当前版本，不做任何修改。`Client.incr` 依赖这一点：先读，再带 `if_version` 写，遇到冲突就重来，所以并发自增永远不会丢。
3. **复制。** 主节点给每次被接受的写入分配下一个序号，并以 `replicate` 发给所有备份。备份**按序号顺序**应用写入：提前到达的写入要等之前的写入都应用完。备份只有在应用了某个序号之后才确认（ack）它。
4. **确认写入。** 主节点只有在视图中的**每一个**备份都确认了这次写入之后，才回复客户端。客户端看到已确认的写入，必须在主节点故障后仍然存在。
5. **读取。** 回复 `get` 之前，主节点要确认自己的视图仍然有效：向每个备份发送 `ping(epoch)`，等所有备份都回复 `pong` 之后才回复。见过更高 epoch 的副本改为回复 `stale`。收到更高 epoch 的 `stale` 的主节点不再充当主节点，并对所有等待中的请求回复 `not_primary`；客户端随后重新询问协调者。旧主节点绝不能用比新主节点已确认的写入更旧的数据来回答读取。
6. **隔离（fencing）。** 副本拒绝 epoch 低于自己的 `replicate`、`sync` 和 `ping`，并回复 `stale`。

## 消息

| 消息 | 发送方 → 接收方 | 字段 |
| --- | --- | --- |
| `view` | 协调者 → 副本 | epoch, primary, backups |
| `where` | 客户端 → 协调者 | （回复：epoch, primary, backups） |
| `get` | 客户端 → 主节点 | key（回复：value, version） |
| `put` | 客户端 → 主节点 | key, value, if_version（可选）（回复：version 或错误） |
| `sync` | 新主节点 → 备份 | epoch, seq, data |
| `replicate`、`replicate_ack` | 主节点 ↔ 备份 | epoch, seq, key, value, version |
| `ping`、`pong` | 主节点 ↔ 备份 | epoch, token |
| `stale` | 任一副本 → 发送方 | epoch |

客户端可能收到的错误：`not_primary`、`version_conflict`、`timeout`。
""",
    """# {{heading}} : conception de la réplication

Le {{title}} conserve chaque clé sur trois répliques. L'une d'elles est le **primaire**, les autres sont
des **secondaires** (backups). Le coordinateur (`{{pkg}}/coordinator.py`) est la seule source de vérité
sur l'identité du primaire : il publie des **vues** `(epoch, primary, backups)` dont l'epoch croît
strictement.

## Règles

1. **Vues.** Une réplique n'adopte une vue que si son epoch n'est pas inférieur au sien. Une réplique
   qui devient primaire dans une nouvelle vue commence par envoyer tout son état (`sync`) à ses
   secondaires.
2. **Versions.** Chaque clé a une version ; une clé absente est en version 0. Chaque écriture acceptée
   incrémente la version de un. Un `put` qui porte `if_version` n'est appliqué que si la clé est
   toujours à cette version ; sinon le primaire répond `version_conflict` avec la version courante et ne
   change rien. `Client.incr` s'appuie sur ce mécanisme : il lit, écrit avec `if_version` et recommence
   en cas de conflit, de sorte que des incréments concurrents ne sont jamais perdus.
3. **Réplication.** Le primaire attribue à chaque écriture acceptée le numéro de séquence suivant et
   l'envoie à tous les secondaires sous forme de `replicate`. Les secondaires appliquent les écritures
   **dans l'ordre des numéros de séquence** : une écriture arrivée en avance attend que toutes les
   précédentes aient été appliquées. Un secondaire n'acquitte un numéro de séquence qu'après l'avoir
   appliqué.
4. **Acquittement des écritures.** Le primaire ne répond au client qu'après que **tous** les
   secondaires de sa vue ont acquitté l'écriture. Une écriture qu'un client a vue confirmée doit
   survivre à une panne du primaire.
5. **Lectures.** Avant de répondre à un `get`, le primaire vérifie que sa vue est toujours d'actualité :
   il envoie `ping(epoch)` à chaque secondaire et ne répond qu'une fois que tous ont répondu `pong`. Une
   réplique qui a vu un epoch plus élevé répond `stale` à la place. Un primaire qui reçoit `stale` avec
   un epoch plus élevé cesse d'agir comme primaire et répond `not_primary` aux requêtes en attente ; le
   client interroge alors de nouveau le coordinateur. Un ancien primaire ne doit jamais répondre à une
   lecture avec des données plus anciennes qu'une écriture acquittée par le nouveau primaire.
6. **Isolement (fencing).** Les répliques refusent les `replicate`, `sync` et `ping` dont l'epoch est
   inférieur au leur et répondent `stale`.

## Messages

| Message | De → vers | Champs |
| --- | --- | --- |
| `view` | coordinateur → répliques | epoch, primary, backups |
| `where` | client → coordinateur | (réponse : epoch, primary, backups) |
| `get` | client → primaire | key (réponse : value, version) |
| `put` | client → primaire | key, value, if_version (facultatif) (réponse : version, ou erreur) |
| `sync` | nouveau primaire → secondaires | epoch, seq, data |
| `replicate`, `replicate_ack` | primaire ↔ secondaires | epoch, seq, key, value, version |
| `ping`, `pong` | primaire ↔ secondaires | epoch, token |
| `stale` | toute réplique → expéditeur | epoch |

Erreurs qu'un client peut recevoir : `not_primary`, `version_conflict`, `timeout`.
""",
    """# {{heading}}: проект репликации

В {{title}} каждый ключ хранится на трёх репликах. Одна реплика — **основная** (primary), остальные —
**резервные** (backups). Координатор (`{{pkg}}/coordinator.py`) — единственный источник истины о том, какая
реплика основная: он выдаёт **представления** (views) `(epoch, primary, backups)` со строго растущим epoch.

## Правила

1. **Представления.** Реплика принимает представление, только если его epoch не меньше её текущего.
   Реплика, ставшая основной в новом представлении, сначала отправляет своим резервным всё своё
   состояние (`sync`).
2. **Версии.** У каждого ключа есть версия; у отсутствующего ключа версия 0. Каждая принятая запись
   увеличивает версию на единицу. `put` с полем `if_version` применяется, только если ключ всё ещё в этой
   версии; иначе основная реплика отвечает `version_conflict` с текущей версией и ничего не меняет. На
   этом держится `Client.incr`: он читает, пишет с `if_version` и начинает заново при конфликте, поэтому
   одновременные инкременты никогда не теряются.
3. **Репликация.** Основная реплика присваивает каждой принятой записи следующий порядковый номер и
   рассылает её всем резервным как `replicate`. Резервные применяют записи **строго по порядку номеров**:
   запись, пришедшая раньше времени, ждёт, пока не будут применены все предыдущие. Резервная реплика
   подтверждает номер только после того, как применила его.
4. **Подтверждение записей.** Основная реплика отвечает клиенту только после того, как запись
   подтвердили **все** резервные реплики её представления. Запись, которую клиент увидел подтверждённой,
   должна пережить отказ основной реплики.
5. **Чтение.** Прежде чем ответить на `get`, основная реплика проверяет, что её представление всё ещё
   актуально: отправляет `ping(epoch)` каждой резервной и отвечает, только когда все ответили `pong`.
   Реплика, которая видела более высокий epoch, вместо этого отвечает `stale`. Основная реплика,
   получившая `stale` с более высоким epoch, перестаёт быть основной и отвечает на ожидающие запросы
   `not_primary`; тогда клиент снова обращается к координатору. Старая основная реплика никогда не должна
   отвечать на чтение данными старее записи, которую подтвердила новая основная.
6. **Ограждение (fencing).** Реплики отклоняют `replicate`, `sync` и `ping` с epoch ниже собственного и
   отвечают `stale`.

## Сообщения

| Сообщение | Откуда → куда | Поля |
| --- | --- | --- |
| `view` | координатор → реплики | epoch, primary, backups |
| `where` | клиент → координатор | (ответ: epoch, primary, backups) |
| `get` | клиент → основная | key (ответ: value, version) |
| `put` | клиент → основная | key, value, if_version (необязательно) (ответ: version или ошибка) |
| `sync` | новая основная → резервные | epoch, seq, data |
| `replicate`, `replicate_ack` | основная ↔ резервные | epoch, seq, key, value, version |
| `ping`, `pong` | основная ↔ резервные | epoch, token |
| `stale` | любая реплика → отправитель | epoch |

Ошибки, которые может получить клиент: `not_primary`, `version_conflict`, `timeout`.
""",
    """# {{heading}}: تصميم النسخ المتماثل

يحفظ {{title}} كل مفتاح على ثلاث نسخ متماثلة. إحداها هي **النسخة الأساسية** (primary) والبقية **نسخ احتياطية** (backups).
المنسِّق (`{{pkg}}/coordinator.py`) هو المصدر الوحيد للحقيقة بشأن النسخة الأساسية: يصدر **تكوينات العنقود** (views) بالصيغة `(epoch, primary, backups)` بقيم epoch متزايدة تمامًا.

## القواعد

1. **تكوينات العنقود.** لا تعتمد النسخة تكوينًا للعنقود إلا إذا كانت قيمة epoch فيه لا تقل عن قيمة epoch الحالية لديها. والنسخة التي تصبح أساسية في تكوين جديد للعنقود ترسل أولًا حالتها كاملة (`sync`) إلى نسخها الاحتياطية.
2. **الإصدارات.** لكل مفتاح رقم إصدار، والمفتاح غير الموجود إصداره 0. كل كتابة مقبولة تزيد الإصدار بواحد. لا يُطبَّق `put` الذي يحمل `if_version` إلا إذا كان المفتاح لا يزال على ذلك الإصدار؛ وإلا تردّ النسخة الأساسية بـ `version_conflict` مع الإصدار الحالي ولا تغيّر شيئًا. يعتمد `Client.incr` على ذلك: يقرأ، ثم يكتب مع `if_version`، ويبدأ من جديد عند التعارض، فلا تضيع الزيادات المتزامنة أبدًا.
3. **النسخ.** تعطي النسخة الأساسية كل كتابة مقبولة رقم التسلسل التالي وترسلها إلى كل النسخ الاحتياطية في رسالة `replicate`. تطبّق النسخ الاحتياطية الكتابات **بترتيب أرقام التسلسل**: الكتابة التي تصل مبكرًا تنتظر حتى تُطبَّق كل الكتابات التي قبلها. ولا تؤكد النسخة الاحتياطية رقم تسلسل إلا بعد تطبيق الكتابة المقابلة له.
4. **تأكيد الكتابات.** لا تردّ النسخة الأساسية على العميل إلا بعد أن تؤكد **كل** النسخ الاحتياطية في تكوين العنقود المعتمد لديها الكتابة. والكتابة التي رآها العميل مؤكَّدة يجب أن تبقى بعد تعطل النسخة الأساسية.
5. **القراءة.** قبل الرد على `get` تتحقق النسخة الأساسية من أن تكوين العنقود المعتمد لديها لا يزال ساريًا: ترسل `ping(epoch)` إلى كل نسخة احتياطية ولا تردّ إلا بعد أن تجيب كلها بـ `pong`. والنسخة التي رأت epoch أعلى تردّ بـ `stale` بدلًا من ذلك. والنسخة الأساسية التي تتلقى `stale` بـ epoch أعلى تتوقف عن العمل كأساسية وتردّ على الطلبات المنتظرة بـ `not_primary`، فيعود العميل إلى سؤال المنسِّق. ولا يجوز أبدًا لنسخة أساسية قديمة أن تجيب عن قراءة ببيانات أقدم من كتابة أكدتها النسخة الأساسية الجديدة.
6. **العزل (fencing).** ترفض النسخ رسائل `replicate` و `sync` و `ping` القادمة من epoch أقل من الـ epoch الخاص بها وتردّ بـ `stale`.

## الرسائل

| الرسالة | من → إلى | الحقول |
| --- | --- | --- |
| `view` | المنسِّق → النسخ | epoch, primary, backups |
| `where` | العميل → المنسِّق | (الرد: epoch, primary, backups) |
| `get` | العميل → الأساسية | key (الرد: value, version) |
| `put` | العميل → الأساسية | key, value, if_version (اختياري) (الرد: version أو خطأ) |
| `sync` | الأساسية الجديدة → الاحتياطية | epoch, seq, data |
| `replicate`، `replicate_ack` | الأساسية ↔ الاحتياطية | epoch, seq, key, value, version |
| `ping`، `pong` | الأساسية ↔ الاحتياطية | epoch, token |
| `stale` | أي نسخة → المرسِل | epoch |

الأخطاء التي قد يتلقاها العميل: `not_primary` و `version_conflict` و `timeout`.
""",
    """# {{heading}}：レプリケーション設計

{{title}}は各キーを3つのレプリカに保持する。1つが**プライマリ**、残りが**バックアップ**である。
どれがプライマリかを決める唯一の根拠はコーディネータ（`{{pkg}}/coordinator.py`）で、epoch が狭義単調増加する**ビュー** `(epoch, primary, backups)` を配布する。

## ルール

1. **ビュー。** レプリカは、自分の epoch 以上の epoch を持つビューだけを採用する。新しいビューでプライマリになったレプリカは、まず自分の全状態（`sync`）をバックアップに送る。
2. **バージョン。** 各キーにはバージョンがあり、存在しないキーはバージョン 0 とする。受け付けた書き込みごとにバージョンを 1 増やす。`if_version` 付きの `put` は、キーがまだそのバージョンのときだけ適用する。そうでなければプライマリは現在のバージョンを添えて `version_conflict` を返し、何も変更しない。`Client.incr` はこれに依存している。読んでから `if_version` 付きで書き、競合したらやり直すので、同時に行ったインクリメントが失われることはない。
3. **レプリケーション。** プライマリは受け付けた書き込みに次のシーケンス番号を振り、`replicate` としてすべてのバックアップに送る。バックアップは書き込みを**シーケンス番号の順に**適用する。早く届いた書き込みは、それより前の書き込みがすべて適用されるまで待つ。バックアップがシーケンス番号を ack するのは、それを適用した後だけである。
4. **書き込みの確認応答。** プライマリがクライアントに応答するのは、ビュー内の**すべての**バックアップがその書き込みを ack した後だけである。クライアントが確認応答を受け取った書き込みは、プライマリが故障しても失われてはならない。
5. **読み取り。** `get` に応答する前に、プライマリは自分のビューがまだ有効かを確かめる。すべてのバックアップに `ping(epoch)` を送り、全員が `pong` を返してから応答する。より高い epoch を見たレプリカは代わりに `stale` を返す。より高い epoch の `stale` を受け取ったプライマリはプライマリとしてふるまうのをやめ、待っているリクエストに `not_primary` を返す。クライアントはそこでコーディネータに問い合わせ直す。古いプライマリが、新しいプライマリの確認応答済みの書き込みより古いデータで読み取りに答えることがあってはならない。
6. **フェンシング。** レプリカは自分より低い epoch からの `replicate`、`sync`、`ping` を拒否し、`stale` を返す。

## メッセージ

| メッセージ | 送信元 → 送信先 | フィールド |
| --- | --- | --- |
| `view` | コーディネータ → レプリカ | epoch, primary, backups |
| `where` | クライアント → コーディネータ | （応答: epoch, primary, backups） |
| `get` | クライアント → プライマリ | key（応答: value, version） |
| `put` | クライアント → プライマリ | key, value, if_version（任意）（応答: version またはエラー） |
| `sync` | 新しいプライマリ → バックアップ | epoch, seq, data |
| `replicate`、`replicate_ack` | プライマリ ↔ バックアップ | epoch, seq, key, value, version |
| `ping`、`pong` | プライマリ ↔ バックアップ | epoch, token |
| `stale` | 任意のレプリカ → 送信元 | epoch |

クライアントが受け取りうるエラー: `not_primary`、`version_conflict`、`timeout`。
""",
    """# {{heading}}: 복제 설계

{{title}}는 키마다 복제본 세 개에 저장한다. 복제본 하나는 **프라이머리**, 나머지는 **백업**이다.
누가 프라이머리인지에 대한 유일한 근거는 코디네이터(`{{pkg}}/coordinator.py`)이며, 코디네이터는 epoch가 엄격하게 증가하는 **뷰** `(epoch, primary, backups)`를 배포한다.

## 규칙

1. **뷰.** 복제본은 자신의 epoch보다 낮지 않은 epoch를 가진 뷰만 받아들인다. 새 뷰에서 프라이머리가 된 복제본은 먼저 자신의 전체 상태(`sync`)를 백업에 보낸다.
2. **버전.** 모든 키에는 버전이 있으며, 없는 키의 버전은 0이다. 받아들인 쓰기마다 버전이 1씩 오른다. `if_version`이 붙은 `put`은 키가 아직 그 버전일 때만 적용된다. 그렇지 않으면 프라이머리는 현재 버전과 함께 `version_conflict`를 응답하고 아무것도 바꾸지 않는다. `Client.incr`는 이 동작에 기댄다. 읽고, `if_version`을 붙여 쓰고, 충돌하면 처음부터 다시 하므로 동시에 일어난 증가가 사라지는 일은 없다.
3. **복제.** 프라이머리는 받아들인 쓰기마다 다음 시퀀스 번호를 매겨 `replicate`로 모든 백업에 보낸다. 백업은 쓰기를 **시퀀스 번호 순서대로** 적용한다. 먼저 도착한 쓰기는 그 앞의 쓰기가 모두 적용될 때까지 기다린다. 백업은 시퀀스 번호를 적용한 뒤에만 그 번호를 ack 한다.
4. **쓰기 확인 응답.** 프라이머리는 자기 뷰의 **모든** 백업이 쓰기를 ack 한 뒤에만 클라이언트에 응답한다. 클라이언트가 확인 응답을 받은 쓰기는 프라이머리에 장애가 나도 남아 있어야 한다.
5. **읽기.** `get`에 응답하기 전에 프라이머리는 자기 뷰가 아직 유효한지 확인한다. 모든 백업에 `ping(epoch)`를 보내고, 모두가 `pong`으로 답한 뒤에야 응답한다. 더 높은 epoch를 본 복제본은 대신 `stale`을 응답한다. 더 높은 epoch의 `stale`을 받은 프라이머리는 프라이머리 역할을 멈추고 기다리던 요청에 `not_primary`를 응답한다. 그러면 클라이언트는 코디네이터에게 다시 묻는다. 옛 프라이머리는 새 프라이머리가 확인한 쓰기보다 오래된 데이터로 읽기에 답해서는 절대 안 된다.
6. **펜싱.** 복제본은 자신보다 낮은 epoch에서 온 `replicate`, `sync`, `ping`을 거부하고 `stale`을 응답한다.

## 메시지

| 메시지 | 보내는 쪽 → 받는 쪽 | 필드 |
| --- | --- | --- |
| `view` | 코디네이터 → 복제본 | epoch, primary, backups |
| `where` | 클라이언트 → 코디네이터 | (응답: epoch, primary, backups) |
| `get` | 클라이언트 → 프라이머리 | key (응답: value, version) |
| `put` | 클라이언트 → 프라이머리 | key, value, if_version(선택) (응답: version 또는 오류) |
| `sync` | 새 프라이머리 → 백업 | epoch, seq, data |
| `replicate`, `replicate_ack` | 프라이머리 ↔ 백업 | epoch, seq, key, value, version |
| `ping`, `pong` | 프라이머리 ↔ 백업 | epoch, token |
| `stale` | 아무 복제본 → 보낸 쪽 | epoch |

클라이언트가 받을 수 있는 오류: `not_primary`, `version_conflict`, `timeout`.
""")

QUEUE_CONTRACT = T(
    """# Job queue contract

{{noun_cap}} go through the broker (`{{pkg}}/broker.py`) to the workers (`{{pkg}}/worker.py`).
The side effect of a job (adding `{{qty}}` to a `{{target}}`) is applied by the {{service_title}}
(`{{pkg}}/{{service}}.py`). A job can be delivered more than once and a request to the
{{service_title}} can be retried, so every party has to keep the promises below.

1. **Leases.** `lease` hands the oldest ready job to a worker, together with a lease token: a number
   that is new for every delivery. The lease lasts `lease_ms`. When it runs out the job becomes ready
   again and can be delivered to another worker (a redelivery).
2. **Heartbeats.** While a worker is working on a job it extends the lease with `extend(job, token)`
   every third of `lease_ms`, so a healthy worker never loses a job it is working on. When the broker
   answers `lease_lost`, the worker stops extending.
3. **Acks.** A worker acks with the job and its lease token. The broker accepts an ack only from the
   current lease holder: if the job was redelivered (the token is not the current one) or is already
   done, the broker answers `lease_lost` and changes nothing. A worker whose ack is refused drops its
   result. A job is completed exactly once.
4. **Idempotent side effects.** Every `{{effect}}` request carries `idempotency_key` = the job id. The
   {{service_title}} applies a key at most once; a repeated key gets the receipt of the first request
   and changes nothing.
5. **Durability.** Everything the {{service_title}} needs to keep promise 4, including the table of
   idempotency keys it has applied, is kept in its durable storage (`self.disk`), so a crash and
   restart does not make it forget.
6. **Statistics.** `Broker.stats(job_id)` reports `state`, `deliveries`, `completions`,
   `completed_by` and `result`.
""",
    """# 任务队列约定

{{noun}}经由代理（`{{pkg}}/broker.py`）交给 worker（`{{pkg}}/worker.py`）处理。任务的副作用（给某个 `{{target}}` 加上 `{{qty}}`）由{{service_title}}（`{{pkg}}/{{service}}.py`）执行。同一个任务可能被投递不止一次，发给{{service_title}}的请求也可能被重试，所以各方都必须遵守下面的约定。

1. **租约。** `lease` 把最早就绪的任务连同租约令牌一起交给 worker；令牌是每次投递都不同的数字。租约持续 `lease_ms`。租约到期后任务重新变为就绪，可以投递给另一个 worker（重新投递）。
2. **心跳。** worker 处理任务期间，每隔 `lease_ms` 的三分之一用 `extend(job, token)` 续租一次，这样正常的 worker 永远不会丢掉正在处理的任务。代理回复 `lease_lost` 后，worker 停止续租。
3. **确认。** worker 带上任务和租约令牌来确认（ack）。代理只接受当前租约持有者的确认：如果任务已被重新投递（令牌不是当前的），或者已经完成，代理回复 `lease_lost`，不做任何修改。确认被拒的 worker 丢弃自己的结果。一个任务恰好完成一次。
4. **幂等的副作用。** 每个 `{{effect}}` 请求都带 `idempotency_key`，其值为任务 id。{{service_title}}对同一个键最多执行一次；重复的键得到第一次请求的回执，不做任何修改。
5. **持久性。** {{service_title}}为遵守第 4 条所需的一切，包括它已执行过的幂等键表，都保存在它的持久存储（`self.disk`）里，因此崩溃并重启后也不会遗忘。
6. **统计。** `Broker.stats(job_id)` 报告 `state`、`deliveries`、`completions`、`completed_by` 和 `result`。
""",
    """# Contrat de la file de tâches

Les {{noun}} passent par le courtier (`{{pkg}}/broker.py`) pour aller aux workers (`{{pkg}}/worker.py`).
L'effet de bord d'une tâche (ajouter `{{qty}}` à un `{{target}}`) est appliqué par le {{service_title}}
(`{{pkg}}/{{service}}.py`). Une tâche peut être livrée plus d'une fois et une requête au {{service_title}}
peut être relancée : chaque partie doit donc tenir les engagements ci-dessous.

1. **Baux.** `lease` confie la plus ancienne tâche prête à un worker, avec un jeton de bail : un nouveau nombre
   à chaque livraison. Le bail dure `lease_ms`. À son expiration, la tâche redevient prête et
   peut être livrée à un autre worker (une relivraison).
2. **Battements de cœur.** Tant qu'un worker travaille sur une tâche, il prolonge le bail avec
   `extend(job, token)` à intervalles d'un tiers de `lease_ms`, de sorte qu'un worker en bonne santé ne perd jamais
   une tâche en cours. Quand le courtier répond `lease_lost`, le worker cesse de prolonger.
3. **Acquittements.** Un worker acquitte avec la tâche et son jeton de bail. Le courtier n'accepte un
   acquittement que du détenteur actuel du bail : si la tâche a été relivrée (le jeton n'est pas le jeton
   courant) ou est déjà terminée, il répond `lease_lost` et ne change rien. Un worker dont l'acquittement
   est refusé abandonne son résultat. Une tâche est terminée exactement une fois.
4. **Effets de bord idempotents.** Chaque requête `{{effect}}` porte `idempotency_key` = l'identifiant de
   la tâche. Le {{service_title}} applique une clé au plus une fois ; toute requête qui réutilise cette clé reçoit le reçu de la
   première requête, sans rien modifier.
5. **Durabilité.** Tout ce dont le {{service_title}} a besoin pour tenir l'engagement 4, y compris la
   table des clés d'idempotence déjà appliquées, est conservé dans son stockage durable (`self.disk`) :
   un plantage suivi d'un redémarrage ne lui fait rien oublier.
6. **Statistiques.** `Broker.stats(job_id)` indique `state`, `deliveries`, `completions`,
   `completed_by` et `result`.
""",
    """# Контракт очереди задач

{{noun_cap}} проходят через брокер (`{{pkg}}/broker.py`) к воркерам (`{{pkg}}/worker.py`). Побочный эффект
задачи (зачислить `{{qty}}` на баланс `{{target}}`) применяет {{service_title}} (`{{pkg}}/{{service}}.py`). Задачу
могут доставить больше одного раза, а запрос к сервису могут повторить, поэтому каждая сторона обязана
соблюдать правила ниже.

1. **Аренда.** `lease` отдаёт воркеру самую старую готовую задачу вместе с токеном аренды — числом, новым
   при каждой доставке. Аренда длится `lease_ms`. Когда она истекает, задача снова становится готовой и
   может быть доставлена другому воркеру (повторная доставка).
2. **Продление аренды.** Пока воркер работает над задачей, он продлевает аренду через `extend(job, token)` каждую
   треть `lease_ms`, так что исправный воркер никогда не теряет задачу, над которой работает. Когда брокер
   отвечает `lease_lost`, воркер перестаёт продлевать.
3. **Подтверждения.** Воркер подтверждает задачу вместе с её токеном аренды. Брокер принимает
   подтверждение только от текущего держателя аренды: если задачу доставили повторно (токен не текущий)
   или она уже выполнена, брокер отвечает `lease_lost` и ничего не меняет. Воркер, чьё подтверждение
   отклонено, выбрасывает свой результат. Задача выполняется ровно один раз.
4. **Идемпотентные побочные эффекты.** Каждый запрос `{{effect}}` несёт `idempotency_key` = id задачи.
   Сервис устраняет дубли по ключу идемпотентности: при повторном запросе с тем же ключом он возвращает
   квитанцию первого запроса и ничего не меняет.
5. **Долговечность.** Всё, что нужно сервису для соблюдения правила 4, включая таблицу уже применённых
   ключей идемпотентности, хранится в его постоянном хранилище (`self.disk`), так что падение и
   перезапуск не заставляют его ничего забыть.
6. **Статистика.** `Broker.stats(job_id)` сообщает `state`, `deliveries`, `completions`, `completed_by` и
   `result`.
""",
    """# عقد طابور المهام

تمرّ {{noun}} عبر الوسيط (`{{pkg}}/broker.py`) إلى العمّال (`{{pkg}}/worker.py`). أما الأثر الجانبي للمهمة (إضافة `{{qty}}` إلى `{{target}}`) فتطبّقه {{service_title}} (`{{pkg}}/{{service}}.py`). قد تُسلَّم المهمة أكثر من مرة، وقد يُعاد طلب موجّه إلى {{service_title}}، لذا على كل طرف أن يفي بالالتزامات التالية.

1. **الحجوزات.** تسلّم `lease` أقدم مهمة جاهزة إلى عامل مع رمز حجز، وهو رقم جديد في كل تسليم. يدوم الحجز `lease_ms`. وعندما ينتهي تعود المهمة جاهزة ويمكن تسليمها إلى عامل آخر (إعادة تسليم).
2. **نبضات القلب.** ما دام العامل يعمل على مهمة فإنه يمدّد الحجز بـ `extend(job, token)` كل ثلث من `lease_ms`، حتى لا يفقد العامل السليم أبدًا مهمة يعمل عليها. وعندما يردّ الوسيط بـ `lease_lost` يتوقف العامل عن التمديد.
3. **التأكيدات.** يؤكد العامل إتمام المهمة باستخدام رمز حجزها. ولا يقبل الوسيط التأكيد إلا من صاحب الحجز الحالي: إذا أُعيد تسليم المهمة (فالرمز ليس الرمز الحالي) أو انتهت مدة حجزها، ردّ بـ `lease_lost` ولم يغيّر شيئًا. والعامل الذي يُرفض تأكيده يتخلى عن نتيجته. تكتمل المهمة مرة واحدة بالضبط.
4. **آثار جانبية لا تتكرر.** يحمل كل طلب `{{effect}}` المفتاح `idempotency_key` وقيمته معرّف المهمة. تستخدم {{service_title}} المفتاح لمنع تكرار الأثر الجانبي، فلا تطبّقه أكثر من مرة واحدة لكل مفتاح. وإذا تكرر المفتاح، أعادت الخدمة إيصال الطلب الأول من دون أن تغيّر شيئًا.
5. **الديمومة.** كل ما تحتاجه {{service_title}} للوفاء بالالتزام 4، بما في ذلك جدول مفاتيح عدم التكرار التي طبّقتها، محفوظ في تخزينها الدائم (`self.disk`)، فلا ينسيها التعطل ثم إعادة التشغيل شيئًا.
6. **الإحصاءات.** يعرض `Broker.stats(job_id)` القيم `state` و `deliveries` و `completions` و `completed_by` و `result`.
""",
    """# ジョブキューの約束事

{{noun}}はブローカー（`{{pkg}}/broker.py`）を通ってワーカー（`{{pkg}}/worker.py`）に渡る。ジョブの副作用（`{{target}}` に `{{qty}}` を加える）は{{service_title}}（`{{pkg}}/{{service}}.py`）が適用する。同じジョブが2回以上配信されることがあり、{{service_title}}へのリクエストも再送されうるので、各当事者は次の約束を守る。

1. **リース。** `lease` は最も古い準備済みジョブを、リーストークン（配信のたびに新しくなる番号）とともにワーカーに渡す。リースは `lease_ms` 続く。期限が切れるとジョブは再び準備済みになり、別のワーカーに配信されうる（再配信）。
2. **ハートビート。** ワーカーはジョブを処理している間、`lease_ms` の3分の1ごとに `extend(job, token)` でリースを延長する。これにより、正常なワーカーが処理中のジョブを失うことはない。ブローカーが `lease_lost` を返したら、ワーカーは延長をやめる。
3. **ack。** ワーカーはジョブとそのリーストークンを付けて ack する。ブローカーが受け付けるのは現在のリース保持者からの ack だけである。ジョブが再配信されている（トークンが現在のものではない）か、すでに完了している場合は `lease_lost` を返し、何も変更しない。ack を拒否されたワーカーは自分の結果を捨てる。ジョブはちょうど1回だけ完了する。
4. **冪等な副作用。** すべての `{{effect}}` リクエストは `idempotency_key` = ジョブ ID を持つ。{{service_title}}は同じキーを高々1回しか適用せず、繰り返されたキーには最初のリクエストの受領番号を返して何も変更しない。
5. **永続性。** {{service_title}}が約束4を守るのに必要なものは、適用済みの冪等キーの表も含めてすべて永続ストレージ（`self.disk`）に保持する。クラッシュして再起動しても忘れない。
6. **統計。** `Broker.stats(job_id)` は `state`、`deliveries`、`completions`、`completed_by`、`result` を返す。
""",
    """# 작업 큐 계약

{{noun}}의 작업은 브로커(`{{pkg}}/broker.py`)를 거쳐 워커(`{{pkg}}/worker.py`)로 전달된다. 작업의 부수 효과(`{{target}}`에 `{{qty}}`를 더하는 것)는 {{service_title}}(`{{pkg}}/{{service}}.py`)가 적용한다. 같은 작업이 두 번 이상 전달될 수 있고 {{service_title}}로 가는 요청도 재시도될 수 있으므로, 모든 당사자는 아래 약속을 지켜야 한다.

1. **리스.** `lease`는 가장 오래된 준비 상태의 작업을 리스 토큰과 함께 워커에게 준다. 토큰은 전달할 때마다 새로 발급되는 번호다. 리스는 `lease_ms` 동안 유지된다. 리스가 끝나면 작업은 다시 준비 상태가 되어 다른 워커에게 전달될 수 있다(재전달).
2. **하트비트.** 워커는 작업을 처리하는 동안 `lease_ms`의 3분의 1마다 `extend(job, token)`로 리스를 연장한다. 그래서 정상적인 워커는 처리 중인 작업을 절대 잃지 않는다. 브로커가 `lease_lost`를 응답하면 워커는 연장을 멈춘다.
3. **ack.** 워커는 작업과 그 리스 토큰을 담아 ack 한다. 브로커는 현재 리스를 가진 워커의 ack만 받아들인다. 작업이 재전달되었거나(토큰이 현재 토큰이 아님) 이미 완료되었다면 `lease_lost`를 응답하고 아무것도 바꾸지 않는다. ack가 거절된 워커는 자기 결과를 버린다. 작업은 정확히 한 번만 완료된다.
4. **멱등 부수 효과.** 모든 `{{effect}}` 요청에는 `idempotency_key` = 작업 id가 들어간다. {{service_title}}는 같은 키를 최대 한 번만 적용하며, 반복된 키에는 첫 요청의 영수증을 돌려주고 아무것도 바꾸지 않는다.
5. **영속성.** {{service_title}}가 약속 4를 지키는 데 필요한 모든 것은, 이미 적용한 멱등 키 표까지 포함해 영구 저장소(`self.disk`)에 보관한다. 그래서 장애 뒤 재시작해도 아무것도 잊지 않는다.
6. **통계.** `Broker.stats(job_id)`는 `state`, `deliveries`, `completions`, `completed_by`, `result`를 알려 준다.
""")

RETRY_POLICY = T(
    """# Retry policy: calls to {{api}}

{{use_cap}} calls {{api}} through `{{pkg}}.client.{{Client}}`. Every call made with
`{{Client}}.call` (and so every `{{op}}`) follows these rules.

1. **What is retried.** These failures are retried: {{retryable_text}}. `timeout` means that no
   answer came within the per-attempt timeout (`timeout_ms`, {{timeout}} ms). Every other error
   ({{non_retryable_text}}) is raised at once, without a retry.
2. **How many attempts.** At most {{max_attempts}} attempts in total, counting the first one. When the
   last allowed attempt fails, raise the error of that attempt.
3. **Backoff.** Before retry number k (k = 1 for the first retry), the delay is
   `min({{cap}}, {{base}} × {{mult}}^(k − 1))` milliseconds.
4. **Jitter.** {{jitter_text}}
5. **Retry-After.** A `throttled` error can carry `retry_after_ms`. {{retry_after_text}}
6. **Deadline.** A call must be over within {{deadline}} ms of the moment it started. Before waiting
   for a retry, if the wait would end later than that, stop and raise the error of the last attempt.
7. **One request id.** All attempts of one call send the same `request_id`, so that the service can
   recognise a repeated request.

Errors are raised as `ServiceError(code)`; a missing answer has the code `timeout`.
""",
    """# 重试策略：调用{{api}}

{{use}}通过 `{{pkg}}.client.{{Client}}` 调用{{api}}。凡是经由 `{{Client}}.call` 发出的调用（因此包括每一次 `{{op}}`），都遵守以下规则。

1. **哪些失败要重试。** 以下失败要重试：{{retryable_text}}。`timeout` 指在单次尝试的超时时间（`timeout_ms`，{{timeout}} 毫秒）内没有收到回复。其他错误（{{non_retryable_text}}）立即抛出，不重试。
2. **尝试几次。** 包括第一次在内，最多尝试 {{max_attempts}} 次。最后一次允许的尝试失败时，抛出这次尝试的错误。
3. **退避。** 第 k 次重试之前（第一次重试 k = 1）的延迟为 `min({{cap}}, {{base}} × {{mult}}^(k − 1))` 毫秒。
4. **抖动。** {{jitter_text}}
5. **Retry-After。** `throttled` 错误可能带有 `retry_after_ms`。{{retry_after_text}}
6. **截止时间。** 一次调用必须在开始后 {{deadline}} 毫秒内结束。在为重试等待之前，如果等待结束的时刻会晚于这个期限，就停止并抛出最后一次尝试的错误。
7. **同一个请求 id。** 一次调用的所有尝试都发送同一个 `request_id`，以便服务识别重复的请求。

错误以 `ServiceError(code)` 抛出；没有回复时代码为 `timeout`。
""",
    """# Politique de nouvelles tentatives : appels à {{api}}

{{use_cap}} appelle {{api}} via `{{pkg}}.client.{{Client}}`. Chaque appel fait avec `{{Client}}.call`
(donc chaque `{{op}}`) suit ces règles.

1. **Erreurs donnant lieu à une nouvelle tentative.** Réessayer la requête après l'une des erreurs suivantes : {{retryable_text}}. `timeout` signifie
   qu'aucune réponse n'est arrivée dans le délai par tentative (`timeout_ms`, {{timeout}} ms). Toute
   autre erreur ({{non_retryable_text}}) est levée immédiatement, sans nouvelle tentative.
2. **Nombre de tentatives.** Au plus {{max_attempts}} tentatives au total, la première comprise. Quand
   la dernière tentative autorisée échoue, lever l'erreur de cette tentative.
3. **Backoff.** Avant la nouvelle tentative numéro k (k = 1 pour la première), le délai est de
   `min({{cap}}, {{base}} × {{mult}}^(k − 1))` millisecondes.
4. **Jitter.** {{jitter_text}}
5. **Retry-After.** Une erreur `throttled` peut porter `retry_after_ms`. {{retry_after_text}}
6. **Échéance.** Un appel doit être terminé dans les {{deadline}} ms qui suivent son début. Avant
   d'attendre une nouvelle tentative, si l'attente se terminait plus tard, arrêter et lever l'erreur de
   la dernière tentative.
7. **Un seul identifiant de requête.** Toutes les tentatives d'un même appel envoient le même
   `request_id`, pour que le service reconnaisse une requête répétée.

Les erreurs sont levées sous la forme `ServiceError(code)` ; une absence de réponse a le code `timeout`.
""",
    """# Политика повторов: вызовы {{api}}

{{use_cap}} обращается к {{api}} через `{{pkg}}.client.{{Client}}`. Каждый вызов через `{{Client}}.call`
(а значит, каждый `{{op}}`) подчиняется этим правилам.

1. **Условия повтора.** Вызов повторяется при следующих ошибках: {{retryable_text}}. `timeout` означает, что ответ не
   пришёл за время ожидания одной попытки (`timeout_ms`, {{timeout}} мс). Любая другая ошибка
   ({{non_retryable_text}}) выбрасывается сразу, без повтора.
2. **Сколько попыток.** Не больше {{max_attempts}} попыток всего, считая первую. Когда последняя
   разрешённая попытка не удалась, выбросить ошибку этой попытки.
3. **Отсрочка.** Перед повтором номер k (k = 1 для первого повтора) задержка равна
   `min({{cap}}, {{base}} × {{mult}}^(k − 1))` миллисекунд.
4. **Джиттер.** {{jitter_text}}
5. **Retry-After.** Ошибка `throttled` может содержать `retry_after_ms`. {{retry_after_text}}
6. **Крайний срок.** Вызов должен закончиться в течение {{deadline}} мс с момента начала. Перед
   ожиданием повтора, если ожидание закончилось бы позже, остановиться и выбросить ошибку последней
   попытки.
7. **Один id запроса.** Все попытки одного вызова отправляют один и тот же `request_id`, чтобы сервис мог
   распознать повторный запрос.

Ошибки выбрасываются как `ServiceError(code)`; отсутствие ответа имеет код `timeout`.
""",
    """# سياسة إعادة المحاولة: استدعاءات {{api}}

تُستدعى {{api}} من {{use}} عبر `{{pkg}}.client.{{Client}}`. وكل استدعاء يتم بـ `{{Client}}.call` (وبالتالي كل `{{op}}`) يتبع القواعد التالية.

1. **متى يُعاد الاستدعاء.** تُعاد محاولة الاستدعاء عند حدوث أحد الأخطاء التالية: {{retryable_text}}. ويعني `timeout` أن الرد لم يصل خلال مهلة المحاولة الواحدة (`timeout_ms`، أي {{timeout}} مللي ثانية). أما أي خطأ آخر ({{non_retryable_text}}) فيُثار استثناء به فورًا دون إعادة المحاولة.
2. **عدد المحاولات.** {{max_attempts}} محاولات على الأكثر إجمالًا، بما فيها الأولى. وعندما تفشل آخر محاولة مسموح بها، يُثار استثناء يحمل خطأ تلك المحاولة.
3. **التأخير المتزايد.** قبل إعادة المحاولة رقم k (حيث k = 1 لأول إعادة) يكون التأخير `min({{cap}}, {{base}} × {{mult}}^(k − 1))` مللي ثانية.
4. **التذبذب (jitter).** {{jitter_text}}
5. **Retry-After.** قد يحمل الخطأ `throttled` القيمة `retry_after_ms`. {{retry_after_text}}
6. **المهلة الكلية.** يجب أن ينتهي الاستدعاء خلال {{deadline}} مللي ثانية من بدايته. وقبل الانتظار لإعادة المحاولة، إذا كان الانتظار سينتهي بعد ذلك، فتوقّف وأثِر استثناءً يحمل خطأ آخر محاولة.
7. **معرّف طلب واحد.** ترسل كل محاولات الاستدعاء الواحد قيمة `request_id` نفسها، حتى تتعرّف الخدمة على الطلب المكرر.

تُبلَّغ الأخطاء بإثارة استثناء من صيغة `ServiceError(code)`، ورمز غياب الرد هو `timeout`.
""",
    """# リトライポリシー: {{api}} の呼び出し

{{use}}は `{{pkg}}.client.{{Client}}` を通じて {{api}} を呼び出す。`{{Client}}.call` による呼び出し（したがってすべての `{{op}}`）は、次のルールに従う。

1. **何をリトライするか。** 次の失敗はリトライする: {{retryable_text}}。`timeout` は、1回の試行のタイムアウト（`timeout_ms`、{{timeout}} ミリ秒）以内に応答が来なかったことを指す。それ以外のエラー（{{non_retryable_text}}）はリトライせず、すぐに送出する。
2. **試行回数。** 最初の試行を含めて最大 {{max_attempts}} 回。許された最後の試行が失敗したら、その試行のエラーを送出する。
3. **バックオフ。** k 回目のリトライ（最初のリトライが k = 1）の前の遅延は `min({{cap}}, {{base}} × {{mult}}^(k − 1))` ミリ秒とする。
4. **ジッター。** {{jitter_text}}
5. **Retry-After。** `throttled` エラーには `retry_after_ms` が付くことがある。{{retry_after_text}}
6. **期限。** 1回の呼び出しは開始から {{deadline}} ミリ秒以内に終わらなければならない。リトライのために待つ前に、待ち終わりがそれより後になるなら、待たずに最後の試行のエラーを送出する。
7. **リクエスト ID は1つ。** 1回の呼び出しのすべての試行は同じ `request_id` を送り、サービスが重複したリクエストを見分けられるようにする。

エラーは `ServiceError(code)` として送出する。応答がない場合のコードは `timeout`。
""",
    """# 재시도 정책: {{api}} 호출

{{use}}는 `{{pkg}}.client.{{Client}}`를 통해 {{api}}를 호출한다. `{{Client}}.call`로 하는 모든 호출(따라서 모든 `{{op}}`)은 다음 규칙을 따른다.

1. **무엇을 재시도하나.** 다음 실패는 재시도한다: {{retryable_text}}. `timeout`은 시도 한 번의 타임아웃(`timeout_ms`, {{timeout}}밀리초) 안에 응답이 오지 않았다는 뜻이다. 그 밖의 오류({{non_retryable_text}})는 재시도하지 않고 바로 던진다.
2. **시도 횟수.** 첫 시도를 포함해 최대 {{max_attempts}}번. 허용된 마지막 시도가 실패하면 그 시도의 오류를 던진다.
3. **백오프.** k번째 재시도(첫 재시도가 k = 1) 전의 지연은 `min({{cap}}, {{base}} × {{mult}}^(k − 1))`밀리초다.
4. **지터.** {{jitter_text}}
5. **Retry-After.** `throttled` 오류에는 `retry_after_ms`가 붙을 수 있다. {{retry_after_text}}
6. **기한.** 한 번의 호출은 시작 후 {{deadline}}밀리초 안에 끝나야 한다. 재시도를 위해 기다리기 전에, 기다림이 그보다 늦게 끝난다면 멈추고 마지막 시도의 오류를 던진다.
7. **요청 id는 하나.** 한 호출의 모든 시도는 같은 `request_id`를 보내서, 서비스가 반복된 요청을 알아볼 수 있게 한다.

오류는 `ServiceError(code)`로 던진다. 응답이 없을 때의 코드는 `timeout`이다.
""")

# 第 4 条：有抖动时写明怎样从客户端的 rng 抽数；没有抖动时不抽
JITTER_TEXT = {
    'none': T(
        "No jitter: wait exactly the computed delay. The client's `rng` is not used.",
        '不加抖动：等待的时间就是算出来的延迟，不使用客户端的 `rng`。',
        "Pas de jitter : attendre exactement le délai calculé. Le `rng` du client n'est pas utilisé.",
        'Без джиттера: ждать ровно вычисленную задержку. `rng` клиента не используется.',
        'بلا تذبذب: انتظر التأخير المحسوب بالضبط، ولا يُستخدم `rng` الخاص بالعميل.',
        'ジッターなし。計算した遅延だけちょうど待ち、クライアントの `rng` は使わない。',
        '지터 없음: 계산한 지연만큼 정확히 기다리고, 클라이언트의 `rng`는 쓰지 않는다.'),
    'full': T(
        "Full jitter: wait a random time drawn as `rng.uniform(0, delay)`. `rng` is the client's own `rng` attribute, a seeded `random.Random`. Draw exactly one number from it per retry that rule 4 applies to, in order, and use it for nothing else.",
        '完全抖动：等待一个随机时间，取 `rng.uniform(0, delay)`。`rng` 是客户端自己的 `rng` 属性，一个带种子的 `random.Random`。第 4 条适用的每次重试恰好从中抽取一个数，按顺序抽取，且不得挪作他用。',
        "Jitter complet : attendre une durée aléatoire tirée par `rng.uniform(0, delay)`. `rng` est l'attribut `rng` du client, un `random.Random` initialisé par graine. Tirer exactement un nombre par nouvelle tentative concernée par la règle 4, dans l'ordre, et ne s'en servir pour rien d'autre.",
        'Полный джиттер: ждать случайное время `rng.uniform(0, delay)`. `rng` — собственный атрибут `rng` клиента, содержащий экземпляр `random.Random`, инициализированный заданным начальным значением. Извлекать из него ровно одно число на каждый повтор, к которому относится правило 4, по порядку, и ни для чего другого его не использовать.',
        'تذبذب كامل: انتظر زمنًا عشوائيًا يُسحب بـ `rng.uniform(0, delay)`. `rng` هي الخاصية `rng` التابعة للعميل، وهي كائن `random.Random` ذو بذرة. اسحب منها رقمًا واحدًا بالضبط لكل إعادة تنطبق عليها القاعدة 4، بالترتيب، ولا تستخدمها لأي غرض آخر.',
        'フルジッター。`rng.uniform(0, delay)` で引いたランダムな時間だけ待つ。`rng` はクライアント自身の `rng` 属性で、シード付きの `random.Random` である。ルール4が適用されるリトライごとにちょうど1つの数を順番に引き、ほかの用途には使わない。',
        '풀 지터: `rng.uniform(0, delay)`로 뽑은 무작위 시간만큼 기다린다. `rng`는 클라이언트 자신의 `rng` 속성으로, 시드가 있는 `random.Random`이다. 규칙 4가 적용되는 재시도마다 정확히 한 개의 수를 순서대로 뽑고, 다른 용도로는 쓰지 않는다.'),
    'equal': T(
        "Equal jitter: wait `delay / 2 + rng.uniform(0, delay / 2)`. `rng` is the client's own `rng` attribute, a seeded `random.Random`. Draw exactly one number from it per retry that rule 4 applies to, in order, and use it for nothing else.",
        '等分抖动：等待 `delay / 2 + rng.uniform(0, delay / 2)`。`rng` 是客户端自己的 `rng` 属性，一个带种子的 `random.Random`。第 4 条适用的每次重试恰好从中抽取一个数，按顺序抽取，且不得挪作他用。',
        "Jitter égal : attendre `delay / 2 + rng.uniform(0, delay / 2)`. `rng` est l'attribut `rng` du client, un `random.Random` initialisé par graine. Tirer exactement un nombre par nouvelle tentative concernée par la règle 4, dans l'ordre, et ne s'en servir pour rien d'autre.",
        'Равный джиттер: ждать `delay / 2 + rng.uniform(0, delay / 2)`. `rng` — собственный атрибут `rng` клиента, содержащий экземпляр `random.Random`, инициализированный заданным начальным значением. Извлекать из него ровно одно число на каждый повтор, к которому относится правило 4, по порядку, и ни для чего другого его не использовать.',
        'تذبذب متساوٍ: انتظر `delay / 2 + rng.uniform(0, delay / 2)`. `rng` هي الخاصية `rng` التابعة للعميل، وهي كائن `random.Random` ذو بذرة. اسحب منها رقمًا واحدًا بالضبط لكل إعادة تنطبق عليها القاعدة 4، بالترتيب، ولا تستخدمها لأي غرض آخر.',
        'イコールジッター。`delay / 2 + rng.uniform(0, delay / 2)` だけ待つ。`rng` はクライアント自身の `rng` 属性で、シード付きの `random.Random` である。ルール4が適用されるリトライごとにちょうど1つの数を順番に引き、ほかの用途には使わない。',
        '이퀄 지터: `delay / 2 + rng.uniform(0, delay / 2)`만큼 기다린다. `rng`는 클라이언트 자신의 `rng` 속성으로, 시드가 있는 `random.Random`이다. 규칙 4가 적용되는 재시도마다 정확히 한 개의 수를 순서대로 뽑고, 다른 용도로는 쓰지 않는다.'),
}
# 第 5 条：键是重试后等待的规则；没有抖动时用 *-no-jitter，不提随机数
RETRY_AFTER_TEXT = {
    'max': T(
        'If the error carries `retry_after_ms`, wait the larger of `retry_after_ms` and the delay from rules 3 and 4 (the random number of rule 4 is still drawn).',
        '如果错误带有 `retry_after_ms`，等待 `retry_after_ms` 与第 3、4 条算出的延迟中较大的那个（第 4 条的随机数照常抽取）。',
        "Si l'erreur porte `retry_after_ms`, attendre pendant la plus longue des durées suivantes : `retry_after_ms` ou le délai calculé selon les règles 3 et 4 (le nombre aléatoire de la règle 4 est quand même tiré).",
        'Если ошибка содержит `retry_after_ms`, взять большее из двух значений — `retry_after_ms` и задержки по правилам 3 и 4 — и выждать это время (случайное число по правилу 4 всё равно извлекается).',
        'إذا حمل الخطأ `retry_after_ms` فانتظر الأكبر بين `retry_after_ms` والتأخير المحسوب بالقاعدتين 3 و 4 (ويُسحب الرقم العشوائي للقاعدة 4 كالمعتاد).',
        'エラーに `retry_after_ms` があれば、`retry_after_ms` とルール3・4の遅延のうち大きいほうだけ待つ（ルール4の乱数はそれでも引く）。',
        '오류에 `retry_after_ms`가 있으면 `retry_after_ms`와 규칙 3·4의 지연 중 큰 쪽만큼 기다린다(규칙 4의 난수는 그래도 뽑는다).'),
    'exact': T(
        'If the error carries `retry_after_ms`, wait exactly `retry_after_ms` instead of the delay from rules 3 and 4, and draw no random number for that retry. Later retries still use their own retry number in rule 3.',
        '如果错误带有 `retry_after_ms`，就恰好等待 `retry_after_ms`，不用第 3、4 条的延迟，这次重试也不抽随机数。之后的重试在第 3 条里仍按自己的重试序号计算。',
        "Si l'erreur porte `retry_after_ms`, attendre exactement `retry_after_ms` au lieu du délai des règles 3 et 4, sans tirer de nombre aléatoire pour cette tentative. Les tentatives suivantes gardent leur propre numéro dans la règle 3.",
        'Если ошибка содержит `retry_after_ms`, ждать ровно `retry_after_ms` вместо задержки по правилам 3 и 4 и не извлекать случайное число для этого повтора. Следующие повторы по-прежнему используют в правиле 3 свой номер.',
        'إذا حمل الخطأ `retry_after_ms` فانتظر `retry_after_ms` بالضبط بدلًا من التأخير المحسوب بالقاعدتين 3 و 4، ولا تسحب رقمًا عشوائيًا لتلك الإعادة. أما الإعادات التالية فتستخدم رقمها الخاص في القاعدة 3.',
        'エラーに `retry_after_ms` があれば、ルール3・4の遅延の代わりにちょうど `retry_after_ms` だけ待ち、そのリトライでは乱数を引かない。以降のリトライは、ルール3で自分のリトライ番号をそのまま使う。',
        '오류에 `retry_after_ms`가 있으면 규칙 3·4의 지연 대신 정확히 `retry_after_ms`만큼 기다리고, 그 재시도에서는 난수를 뽑지 않는다. 이후 재시도는 규칙 3에서 자기 재시도 번호를 그대로 쓴다.'),
    'max-no-jitter': T(
        'If the error carries `retry_after_ms`, wait the larger of `retry_after_ms` and the delay from rule 3.',
        '如果错误带有 `retry_after_ms`，等待 `retry_after_ms` 与第 3 条算出的延迟中较大的那个。',
        "Si l'erreur porte `retry_after_ms`, attendre pendant la plus longue des durées suivantes : `retry_after_ms` ou le délai calculé selon la règle 3.",
        'Если ошибка содержит `retry_after_ms`, взять большее из двух значений — `retry_after_ms` и задержки по правилу 3 — и выждать это время.',
        'إذا حمل الخطأ `retry_after_ms` فانتظر الأكبر بين `retry_after_ms` والتأخير المحسوب بالقاعدة 3.',
        'エラーに `retry_after_ms` があれば、`retry_after_ms` とルール3の遅延のうち大きいほうだけ待つ。',
        '오류에 `retry_after_ms`가 있으면 `retry_after_ms`와 규칙 3의 지연 중 큰 쪽만큼 기다린다.'),
    'exact-no-jitter': T(
        'If the error carries `retry_after_ms`, wait exactly `retry_after_ms` instead of the delay from rule 3. Later retries still use their own retry number in rule 3.',
        '如果错误带有 `retry_after_ms`，就恰好等待 `retry_after_ms`，不用第 3 条的延迟。之后的重试在第 3 条里仍按自己的重试序号计算。',
        "Si l'erreur porte `retry_after_ms`, attendre exactement `retry_after_ms` au lieu du délai de la règle 3. Les tentatives suivantes gardent leur propre numéro dans la règle 3.",
        'Если ошибка содержит `retry_after_ms`, ждать ровно `retry_after_ms` вместо задержки по правилу 3. Следующие повторы по-прежнему используют в правиле 3 свой номер.',
        'إذا حمل الخطأ `retry_after_ms` فانتظر `retry_after_ms` بالضبط بدلًا من التأخير المحسوب بالقاعدة 3. أما الإعادات التالية فتستخدم رقمها الخاص في القاعدة 3.',
        'エラーに `retry_after_ms` があれば、ルール3の遅延の代わりにちょうど `retry_after_ms` だけ待つ。以降のリトライは、ルール3で自分のリトライ番号をそのまま使う。',
        '오류에 `retry_after_ms`가 있으면 규칙 3의 지연 대신 정확히 `retry_after_ms`만큼 기다린다. 이후 재시도는 규칙 3에서 자기 재시도 번호를 그대로 쓴다.'),
}
NON_RETRYABLE_TAIL = T(", and any code not listed here", "，以及这里没有列出的任何代码", ", ainsi que tout code non listé ici",
                       ", а также любой код, не перечисленный здесь", "، وأي رمز غير مذكور هنا",
                       "、およびここに挙げていないすべてのコード", ", 그리고 여기 나오지 않은 모든 코드")
