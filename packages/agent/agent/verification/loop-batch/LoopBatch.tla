------------------------------ MODULE LoopBatch ------------------------------
(* 新机制上补齐的几样：一批动作、卡片、压缩、插队，在丢活体与取消之下。
   决定者是一段固定的脚本，每次从头算，只读执行记录：
     model()                       答「要压缩」(nc) 或「有提议」(prop)；「装不下」(cf) 时引擎以失败收尾，模型里记成收尾
     compact()                     只在上一个 model() 答 nc 之后；答 ok 或 cf
     model()                       压缩之后用 resume 准备：不再答 nc
     act({a, b})                   一批：各自的「调用之前」、准入、卡片；屏障；先后；槽位
     finish()                      脚本也可以不等一批的答复就收尾
   a 有效果、排在前；b 排在后、与 a 不能同时进行：b 要等 a 的槽位。
   活体随时可以丢；人随时可以答卡；卡片的提供者可以作废卡；紧急输入可以到；会话可以取消。
   With* 开关按特性收窄状态空间：每份配置只开它要检查的几样。
   Bad* 开关各破坏一条规则，用来证明对应的性质真的会红。 *)
EXTENDS Naturals, Sequences

CONSTANTS MaxCrash, WithCompaction, WithUrgent, WithCancel, WithCards, FullJudging, BadNoBarrier, BadEager, BadPresentInMem, BadReaskOverrides, BadCompactAgain,
          BadReleaseInMem, BadFinishOpen, BadEarlyAllow

VARIABLES rec, mem, effects, presents, tasks, releases, crashes, urgent

vars == <<rec, mem, effects, presents, tasks, releases, crashes, urgent>>

Acts == {"a", "b"}

E(t, p, v) == [t |-> t, p |-> p, v |-> v]

Has(s, t, p) == \E i \in 1..Len(s) : s[i].t = t /\ s[i].p = p
HasT(s, t) == \E i \in 1..Len(s) : s[i].t = t
ValOf(s, t, p) == LET i == CHOOSE j \in 1..Len(s) : s[j].t = t /\ s[j].p = p IN s[i].v
Count(s, t) == Len(SelectSeq(s, LAMBDA e : e.t = t))
LastIdx(s, t) == IF HasT(s, t) THEN CHOOSE i \in 1..Len(s) : s[i].t = t /\ \A j \in (i + 1)..Len(s) : s[j].t # t
                 ELSE 0

Known == rec \o mem

Ended(s) == HasT(s, "terminal")
Cancelled(s) == HasT(s, "cancelled")

\* ---- 决定者 -------------------------------------------------------------
LastReply(s) == s[LastIdx(s, "reply")].v
ModelPending(s) == Count(s, "asked-model") > Count(s, "reply")
CompactAfterReply(s) == LastIdx(s, "compact-asked") > LastIdx(s, "reply")
CompactPending(s) == Count(s, "compact-asked") > Count(s, "compact-fed")
LastCompact(s) == s[LastIdx(s, "compact-fed")].v

Want(s) ==
  IF Count(s, "asked-model") = 0 THEN [k |-> "model"]
  ELSE IF ModelPending(s) THEN [k |-> "wait"]
  ELSE IF LastReply(s) = "cf" THEN [k |-> "finish"]
  ELSE IF LastReply(s) = "nc" THEN
         IF ~CompactAfterReply(s) THEN [k |-> "compact"]
         ELSE IF CompactPending(s) THEN [k |-> "wait"]
         ELSE IF LastCompact(s) = "cf" THEN [k |-> "finish"]
         ELSE [k |-> "model"]
  ELSE IF ~HasT(s, "act-asked") THEN [k |-> "act"]
  ELSE IF ~HasT(s, "act-fed") THEN [k |-> "wait"]
  ELSE [k |-> "finish"]

\* ---- 一批里一个动作的事实 ------------------------------------------------
Judged(s, x)   == Has(s, "judged", x)
Allowed(s, x)  == Judged(s, x) /\ ValOf(s, "judged", x) = "allow"
Denied(s, x)   == Judged(s, x) /\ ValOf(s, "judged", x) = "deny"
CardOpen(s, x) == Has(s, "card-open", x) /\ ~Has(s, "card-answered", x) /\ ~Has(s, "card-closed", x)
Presented(s, x) == Has(s, "card-presented", x)
Sent(s, x)     == Has(s, "sent", x)
Slotted(s, x)  == Has(s, "slot", x)
Held(s, x)     == Has(s, "custody", x)

Barrier(s) == /\ \A x \in Acts : Judged(s, x)
              /\ \A x \in Acts : ~CardOpen(s, x)
              /\ \E x \in Acts : Allowed(s, x)
AllDenied(s) == \A x \in Acts : Denied(s, x)
\* 先后：b 发出之前，a 要么被拒，要么已有槽位。
InTurn(s, x) == x = "a" \/ Denied(s, "a") \/ Slotted(s, "a")

Live == ~Ended(rec) /\ ~Cancelled(rec)

Init ==
  /\ rec = <<>> /\ mem = <<>>
  /\ effects = [x \in Acts |-> 0] /\ presents = [x \in Acts |-> 0] /\ tasks = 0
  /\ releases = [x \in Acts |-> 0] /\ crashes = 0 /\ urgent = FALSE

Keep == UNCHANGED <<effects, presents, tasks, releases, crashes, urgent>>

\* ---- 模型调用 -------------------------------------------------------------
AskModel ==
  /\ Live /\ Want(Known).k = "model"
  /\ rec' = Append(rec, E("asked-model", "-", "")) /\ UNCHANGED mem
  /\ Keep

\* 压缩之后的那一次用 resume 准备：类型上不会再答 nc（坏的实现会）。
AfterCompact(s) == HasT(s, "compact-fed") /\ LastIdx(s, "compact-fed") > LastIdx(s, "reply")
AnswerModel ==
  /\ ModelPending(rec) /\ ~Ended(rec)
  /\ \E v \in (IF ~WithCompaction THEN {"prop"}
              ELSE IF AfterCompact(rec) /\ ~BadCompactAgain THEN {"prop", "cf"} ELSE {"nc", "prop"}) :
       rec' = Append(rec, E("reply", "-", v))
  /\ UNCHANGED mem /\ Keep

\* ---- 压缩 -----------------------------------------------------------------
AskCompact ==
  /\ Live /\ Want(Known).k = "compact"
  /\ rec' = Append(rec, E("compact-asked", "-", "")) /\ UNCHANGED mem
  /\ tasks' = tasks + 1
  /\ UNCHANGED <<effects, presents, releases, crashes, urgent>>

FeedCompact ==
  /\ CompactPending(rec) /\ ~Ended(rec)
  /\ \E v \in {"ok", "cf"} : rec' = Append(rec, E("compact-fed", "-", v))
  /\ UNCHANGED mem /\ Keep

\* ---- 一批动作 -------------------------------------------------------------
AskAct ==
  /\ Live /\ Want(Known).k = "act"
  /\ rec' = Append(rec, E("act-asked", "-", "")) /\ UNCHANGED mem
  /\ Keep

Before(x) ==
  /\ Live /\ HasT(rec, "act-asked") /\ ~Has(rec, "before", x)
  /\ \E v \in (IF FullJudging THEN {"go", "veto"} ELSE {"go"}) : rec' = Append(rec, E("before", x, v))
  /\ UNCHANGED mem /\ Keep

Vetoed(x) ==
  /\ Live /\ Has(rec, "before", x) /\ ValOf(rec, "before", x) = "veto" /\ ~Judged(rec, x)
  /\ rec' = Append(rec, E("judged", x, "deny"))
  /\ UNCHANGED mem /\ Keep

\* 「判不了」整批：开着的卡关掉、没判的都拒。两个动作，次序固定。
SetToSeqClose(s) ==
  (IF CardOpen(s, "a") THEN <<E("card-closed", "a", "refused")>> ELSE <<>>)
  \o (IF CardOpen(s, "b") THEN <<E("card-closed", "b", "refused")>> ELSE <<>>)
SetToSeqDeny(s) ==
  (IF ~Judged(s, "a") THEN <<E("judged", "a", "deny")>> ELSE <<>>)
  \o (IF ~Judged(s, "b") THEN <<E("judged", "b", "deny")>> ELSE <<>>)

\* 放行只在这一遍之后本批没有待判的动作时落盘：判不了让整批被拒，存早了的允许会被发出。
\* 坏的实现一个动作获准就存。
AllowNow(s, x) == BadEarlyAllow \/ \A y \in Acts \ {x} : Judged(s, y)

\* 准入：放行、拒绝、要人定（开卡），或判不了（整批没判的都拒，开着的卡关掉）。
Admit(x) ==
  /\ Live /\ Has(rec, "before", x) /\ ValOf(rec, "before", x) = "go"
  /\ ~Judged(rec, x) /\ ~Has(rec, "card-open", x)
  /\ \/ AllowNow(rec, x) /\ rec' = Append(rec, E("judged", x, "allow"))
     \/ rec' = Append(rec, E("judged", x, "deny"))
     \/ WithCards /\ rec' = Append(rec, E("card-open", x, ""))
     \/ FullJudging /\ rec' = rec \o <<E("undecidable", x, "")>> \o SetToSeqClose(rec) \o SetToSeqDeny(rec)
  /\ UNCHANGED mem /\ Keep

\* 呈现：按轮次去重；已呈现的（记录里有）不再呈现。坏的实现只把「已呈现」记在内存里。
Present(x) ==
  /\ Live /\ CardOpen(rec, x) /\ ~Presented(Known, x)
  /\ presents' = [presents EXCEPT ![x] = @ + 1]
  /\ IF BadPresentInMem
       THEN /\ mem' = Append(mem, E("card-presented", x, "")) /\ UNCHANGED rec
       ELSE /\ rec' = Append(rec, E("card-presented", x, "")) /\ UNCHANGED mem
  /\ UNCHANGED <<effects, tasks, releases, crashes, urgent>>

\* 人答卡（环境）：只答已经呈现、还开着的卡。
PersonAnswers(x) ==
  /\ ~Ended(rec) /\ Presented(Known, x) /\ CardOpen(rec, x)
  /\ \E v \in {"allow", "deny"} : rec' = Append(rec, E("card-answered", x, v))
  /\ UNCHANGED mem /\ Keep

\* 带人的答复交回准入：按人的答复判。
HandBack(x) ==
  /\ Live /\ Has(rec, "card-answered", x) /\ ~Judged(rec, x)
  /\ ValOf(rec, "card-answered", x) = "deny" \/ AllowNow(rec, x)
  /\ rec' = Append(rec, E("judged", x, ValOf(rec, "card-answered", x)))
  /\ UNCHANGED mem /\ Keep

\* 同批另一个动作有了结论：对还在等人的动作重问一次准入。不再要人定就关卡、按新结论；
\* 人已经答了的不重问（坏的实现会重问并覆盖人的答复）。
Reask(x) ==
  /\ Live /\ Has(rec, "card-open", x) /\ ~Judged(rec, x) /\ ~Has(rec, "reasked", x)
  /\ \E y \in Acts \ {x} : Judged(rec, y)
  /\ \/ /\ CardOpen(rec, x)
        /\ \/ AllowNow(rec, x) /\ rec' = rec \o <<E("reasked", x, ""), E("card-closed", x, "superseded"), E("judged", x, "allow")>>
           \/ rec' = rec \o <<E("reasked", x, ""), E("card-closed", x, "superseded"), E("judged", x, "deny")>>
           \/ rec' = Append(rec, E("reasked", x, ""))
     \/ /\ BadReaskOverrides /\ Has(rec, "card-answered", x)
        /\ \E v \in {"allow", "deny"} : rec' = rec \o <<E("reasked", x, ""), E("judged", x, v)>>
  /\ UNCHANGED mem /\ Keep

\* 一遍判完一批：每个还没结论的动作都能判了（「调用之前」已放行且没有卡，或卡已答），一次提交
\* 写下全部结论；答过卡的按人的答复。
Ready(s, x) == \/ Has(s, "before", x) /\ ValOf(s, "before", x) = "go" /\ ~Has(s, "card-open", x)
               \/ Has(s, "card-answered", x)
Verdicts(U, v) == (IF "a" \in U THEN <<E("judged", "a", v["a"])>> ELSE <<>>)
                  \o (IF "b" \in U THEN <<E("judged", "b", v["b"])>> ELSE <<>>)
JudgeAll ==
  /\ Live /\ HasT(rec, "act-asked")
  /\ LET U == {x \in Acts : ~Judged(rec, x)} IN
       /\ U # {} /\ \A x \in U : Ready(rec, x)
       /\ \E v \in [U -> {"allow", "deny"}] :
            /\ \A x \in U : Has(rec, "card-answered", x) => v[x] = ValOf(rec, "card-answered", x)
            /\ rec' = rec \o Verdicts(U, v)
  /\ UNCHANGED mem /\ Keep

\* 卡片的提供者作废一张没等到答复的卡：按拒绝，不算人的拒答。
Invalidate(x) ==
  /\ ~Ended(rec) /\ Presented(rec, x) /\ CardOpen(rec, x)
  /\ rec' = rec \o <<E("card-closed", x, "invalidated")>> \o (IF Judged(rec, x) THEN <<>> ELSE <<E("judged", x, "deny")>>)
  /\ UNCHANGED mem /\ Keep

\* 屏障打开才发；先后：b 等 a 的槽位。发出与效果同一次提交。
Send(x) ==
  /\ Live /\ Allowed(rec, x) /\ ~Sent(rec, x)
  /\ Barrier(rec) \/ BadNoBarrier
  /\ InTurn(rec, x) \/ BadEager
  /\ rec' = Append(rec, E("sent", x, "")) /\ UNCHANGED mem
  /\ effects' = [effects EXCEPT ![x] = @ + 1]
  /\ UNCHANGED <<presents, tasks, releases, crashes, urgent>>

DenySlot(x) ==
  /\ Live /\ Denied(rec, x) /\ ~Slotted(rec, x) /\ (Barrier(rec) \/ AllDenied(rec))
  /\ rec' = Append(rec, E("slot", x, "denied"))
  /\ UNCHANGED mem /\ Keep

\* 工具交来最终结果（环境）。
Result(x) ==
  /\ ~Ended(rec) /\ Sent(rec, x) /\ ~Slotted(rec, x) /\ ~Held(rec, x)
  /\ rec' = Append(rec, E("slot", x, "result"))
  /\ UNCHANGED mem /\ Keep

ActFed ==
  /\ Live /\ HasT(rec, "act-asked") /\ ~HasT(rec, "act-fed") /\ \A x \in Acts : Slotted(rec, x)
  /\ rec' = Append(rec, E("act-fed", "-", ""))
  /\ UNCHANGED mem /\ Keep

\* ---- 插队 -----------------------------------------------------------------
Urgent ==
  /\ WithUrgent /\ ~urgent /\ ~Ended(rec)
  /\ urgent' = TRUE
  /\ UNCHANGED <<rec, mem, effects, presents, tasks, releases, crashes>>

\* 对在等的前台工具施一次控制（记下）；坏的实现只记在内存里，丢活体后再施一次。
ReleaseCall(x) ==
  /\ urgent /\ Live /\ Sent(rec, x) /\ ~Slotted(rec, x) /\ ~Has(Known, "released", x)
  /\ releases' = [releases EXCEPT ![x] = @ + 1]
  /\ IF BadReleaseInMem
       THEN /\ mem' = Append(mem, E("released", x, "")) /\ UNCHANGED rec
       ELSE /\ rec' = Append(rec, E("released", x, "")) /\ UNCHANGED mem
  /\ UNCHANGED <<effects, presents, tasks, crashes, urgent>>

\* Tool 按控制交来占位（环境）。
Placeholder(x) ==
  /\ ~Ended(rec) /\ Has(Known, "released", x) /\ Sent(rec, x) /\ ~Slotted(rec, x)
  /\ rec' = Append(rec, E("slot", x, "bg"))
  /\ UNCHANGED mem /\ Keep

\* 开着的卡按主动控制关：这个动作按「卡没有答复就关闭」拒绝，不当作人的答复。
ReleaseCard(x) ==
  /\ urgent /\ Live /\ CardOpen(rec, x)
  /\ rec' = rec \o <<E("card-closed", x, "released")>> \o (IF Judged(rec, x) THEN <<>> ELSE <<E("judged", x, "deny")>>)
  /\ UNCHANGED mem /\ Keep

\* ---- 收尾与取消 -----------------------------------------------------------
Open(s) == \/ \E x \in Acts : CardOpen(s, x)
           \/ \E x \in Acts : Sent(s, x) /\ ~Slotted(s, x) /\ ~Held(s, x)
           \/ CompactPending(s)
           \/ ModelPending(s)

\* 脚本可以不等一批的答复就收尾（不 await）；引擎把收尾挡到义务交清（坏的实现不挡）。
Impatient(s) == HasT(s, "act-asked") /\ ~HasT(s, "act-fed")
Finish ==
  /\ Live /\ (Want(Known).k = "finish" \/ Impatient(Known))
  /\ ~Open(rec) \/ BadFinishOpen
  /\ rec' = Append(rec, E("terminal", "-", "ok")) /\ UNCHANGED mem
  /\ Keep

Cancel ==
  /\ WithCancel /\ ~Cancelled(rec) /\ ~Ended(rec)
  /\ rec' = Append(rec, E("cancelled", "-", ""))
  /\ UNCHANGED mem /\ Keep

\* 取消之后：开着的卡作废，在等的工具交保管，在途的压缩与模型调用交保管；都收了才收尾。
CancelClose ==
  /\ Cancelled(rec) /\ ~Ended(rec)
  /\ \/ \E x \in Acts : CardOpen(rec, x) /\ rec' = Append(rec, E("card-closed", x, "cancelled"))
     \/ \E x \in Acts : Sent(rec, x) /\ ~Slotted(rec, x) /\ ~Held(rec, x) /\ rec' = Append(rec, E("custody", x, ""))
     \/ CompactPending(rec) /\ rec' = Append(rec, E("compact-fed", "-", "held"))
     \/ ModelPending(rec) /\ rec' = Append(rec, E("reply", "-", "held"))
     \/ ~Open(rec) /\ rec' = Append(rec, E("terminal", "-", "cancelled"))
  /\ UNCHANGED mem /\ Keep

Crash ==
  /\ crashes < MaxCrash
  /\ mem' = <<>> /\ crashes' = crashes + 1
  /\ UNCHANGED <<rec, effects, presents, tasks, releases, urgent>>

Engine ==
  \/ AskModel \/ AskCompact \/ AskAct \/ ActFed \/ Finish \/ CancelClose \/ JudgeAll
  \/ \E x \in Acts : Before(x) \/ Vetoed(x) \/ Admit(x) \/ Present(x) \/ HandBack(x) \/ Reask(x)
                     \/ Send(x) \/ DenySlot(x) \/ ReleaseCall(x) \/ ReleaseCard(x)

World ==
  \/ AnswerModel \/ FeedCompact \/ Urgent \/ Cancel \/ Crash
  \/ \E x \in Acts : PersonAnswers(x) \/ Invalidate(x) \/ Result(x) \/ Placeholder(x)

Next == Engine \/ World

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
Before_(i) == SubSeq(rec, 1, i - 1)

\* 屏障：一批里任何动作发出之前，每个动作都有结论、没有开着的卡、至少一个获准。
BarrierBeforeDispatch ==
  \A i \in 1..Len(rec) : rec[i].t = "sent" => Barrier(Before_(i))

\* 判不了：这一批一个动作也不发，先前得到的允许也不算（SPEC「动作与工具」）。
RefusedSendsNothing == HasT(rec, "undecidable") => \A x \in Acts : ~Sent(rec, x)

\* 先后：b 发出之前，a 被拒或已有槽位。
OrderRule ==
  \A i \in 1..Len(rec) : (rec[i].t = "sent" /\ rec[i].p = "b") => InTurn(Before_(i), "b")

\* 每个效果至多一次：工具、卡片的呈现、插队的控制；压缩任务至多一个。
NoDup ==
  /\ \A x \in Acts : effects[x] <= 1 /\ presents[x] <= 1 /\ releases[x] <= 1

CompactOnce == tasks <= 1

\* 人答过的，按人的答复判：重问的结论不覆盖它（SPEC「动作与工具」）。整批判不了时全部拒绝，
\* 不放行任何动作，人的放行也不例外，所以那条路不在此列。
AnswerWins ==
  ~HasT(rec, "undecidable") =>
    \A x \in Acts : (Has(rec, "card-answered", x) /\ Judged(rec, x)) =>
                      ValOf(rec, "judged", x) = ValOf(rec, "card-answered", x)

\* 收尾只在没有开着的卡、没有在等的调用、没有在途的压缩时。
ObligationsClosed ==
  \A i \in 1..Len(rec) : rec[i].t = "terminal" => ~Open(Before_(i))

\* 取消之后不发新动作、不呈现卡、不受理压缩任务、不发模型调用。
CancelQuiet ==
  \A i, j \in 1..Len(rec) :
    (rec[i].t = "cancelled" /\ j > i) =>
      rec[j].t \notin {"sent", "card-presented", "compact-asked", "asked-model", "act-asked"}

\* 没收尾时总有一条不靠丢活体、插队与取消的进展路。
NotStuck ==
  Ended(rec) \/ ENABLED (Engine \/ AnswerModel \/ FeedCompact
                         \/ \E x \in Acts : PersonAnswers(x) \/ Invalidate(x) \/ Result(x) \/ Placeholder(x))

NeverAnswered   == ~HasT(rec, "card-answered")
NeverCompacted  == ~(\E i \in 1..Len(rec) : rec[i].t = "compact-fed" /\ rec[i].v = "ok" /\ HasT(rec, "act-fed"))
NeverBackground == ~(\E i \in 1..Len(rec) : rec[i].t = "slot" /\ rec[i].v = "bg")
NeverBothSent   == ~(Sent(rec, "a") /\ Sent(rec, "b"))
NeverSuperseded == ~(\E i \in 1..Len(rec) : rec[i].t = "card-closed" /\ rec[i].v = "superseded")
NeverDoneOk     == ~(\E i \in 1..Len(rec) : rec[i].t = "terminal" /\ rec[i].v = "ok" /\ HasT(rec, "act-fed"))
=============================================================================
