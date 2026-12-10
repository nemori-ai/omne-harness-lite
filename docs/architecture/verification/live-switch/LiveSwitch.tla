----------------------------- MODULE LiveSwitch -----------------------------
(* 一个会话在文字与通话之间来回换：换的是它选的环。
   anchor 是人眼里唯一的会话。按通话：环改选成 live，同一次提交受理一条接听。
   live 环那一轮是前台，只转手：开通话；从 anchor 此刻分叉派出一个后台会话；
   把委托、人打的字、通话输入来源的原件交给它；把它的来话交回通话；通话收场时把环改选回去。
   后台会话是 anchor 的子会话，整通通话只有一个，挂断之后留着，它的来话照常是 anchor 的输入。
   一通调用自身的事件交付与命令去重不在这里：Model 的 LiveCall 与前台作消费者的规则各有模型。
   Bugs 里的每个名字破坏一条规则，用来证明对应的性质会红。 *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxTyped, MaxCalls, MaxDeleg, MaxIntake, MaxCrash, MaxCancel, Bugs

VARIABLES
  sel, prev, pend, log,                                        \* Session：选的环、上一次改选之前的选择、待取的输入、anchor 的日志
  run, call, callNo, opened, hung, mem,                        \* Agent：这一轮的环、通话、这一轮的两个标记、前台活体的内存
  up, wire,                                                    \* 上游与路上的事件
  backs, backLoop, backPrefix, backGot, backDone, withdrawn,   \* 后台会话，按通话编号
  told,                                                        \* 交回通话的话
  held, intakeAlone,                                           \* 前台留着、等下一次交出的条目；后台有没有因一条条目单独收到东西
  dropped,                                                     \* 通话收场时前台清掉的条目
  nT, nD, nI, pressed, crashes, cancels,
  selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed,
  unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun   \* 只为检查用

vars == <<sel, prev, pend, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

Bug(b) == b \in Bugs
C == 1..MaxCalls
Rec(k, id, c) == [k |-> k, id |-> id, c |-> c]
HasLeg(q) == \E i \in DOMAIN q : q[i].k = "leg"
Drop(q, i) == SubSeq(q, 1, i - 1) \o SubSeq(q, i + 1, Len(q))
TextIdx == {i \in DOMAIN pend : Bug("leg-into-text") \/ pend[i].k # "leg"}
LegIdx == {i \in DOMAIN pend : pend[i].k = "leg"}
LegAt == CHOOSE i \in LegIdx : \A j \in LegIdx : i <= j
LegFirst == Bug("typed-before-open") \/ ~(HasLeg(pend) /\ call = "none")
TextAt == CHOOSE i \in TextIdx : \A j \in TextIdx : i <= j
CallInLog == \E i \in DOMAIN log : log[i].k \in {"open", "deleg", "back", "intake", "urge", "ended"}
Current(e) == call = "open" /\ e.c = callNo
InCallRun == opened /\ callNo \in backs

Init ==
  /\ sel \in {"A", "B"} /\ prev = sel /\ pend = <<>> /\ log = <<>>
  /\ run = "none" /\ call = "none" /\ callNo = 0 /\ opened = FALSE /\ hung = FALSE /\ mem = FALSE
  /\ up = "none" /\ wire = <<>>
  /\ backs = {} /\ backLoop = [c \in C |-> "none"] /\ backPrefix = [c \in C |-> 0]
  /\ backGot = [c \in C |-> {}] /\ backDone = {} /\ withdrawn = {} /\ told = {} /\ held = {} /\ intakeAlone = FALSE /\ dropped = {}
  /\ nT = 1 /\ nD = 1 /\ nI = 1 /\ pressed = 0 /\ crashes = 0 /\ cancels = 0
  /\ selAtPress = [c \in C |-> "none"] /\ lenAtOpen = [c \in C |-> 0] /\ spawns = [c \in C |-> 0]
  /\ hands = [d \in 1..MaxDeleg |-> 0] /\ residue = FALSE /\ splitPending = FALSE /\ legByText = FALSE
  /\ saidClosed = FALSE /\ intakeClosed = FALSE /\ unanswered = {} /\ returned = {} /\ replied = {}
  /\ sawCallInText = FALSE /\ backSeenByText = FALSE /\ fellBack = FALSE /\ openedCalls = {} /\ twoInRun = FALSE

(* 人打字。 *)
TypeText ==
  /\ nT <= MaxTyped
  /\ pend' = (Append(pend, Rec("typed", nT, 0)))
  /\ nT' = (nT + 1)
  /\ UNCHANGED <<sel, prev, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 人按通话：环改选成 live 与接听这条输入的受理是同一次提交。改坏 split-press：分成两次。 *)
PressCall ==
  /\ ~Bug("split-press")
  /\ sel # "live"
  /\ call = "none"
  /\ ~HasLeg(pend)
  /\ pressed < MaxCalls
  /\ ~splitPending
  /\ prev' = (sel)
  /\ sel' = ("live")
  /\ pend' = (Append(pend, Rec("leg", pressed + 1, 0)))
  /\ pressed' = (pressed + 1)
  /\ selAtPress' = ([selAtPress EXCEPT ![pressed + 1] = sel])
  /\ UNCHANGED <<log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, crashes, cancels, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

PressSelect ==
  /\ Bug("split-press")
  /\ sel # "live"
  /\ call = "none"
  /\ ~HasLeg(pend)
  /\ pressed < MaxCalls
  /\ ~splitPending
  /\ prev' = (sel)
  /\ sel' = ("live")
  /\ splitPending' = (TRUE)
  /\ selAtPress' = ([selAtPress EXCEPT ![pressed + 1] = sel])
  /\ UNCHANGED <<pend, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, lenAtOpen, spawns, hands, residue, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

PressLeg ==
  /\ splitPending
  /\ pend' = (Append(pend, Rec("leg", pressed + 1, 0)))
  /\ pressed' = (pressed + 1)
  /\ splitPending' = (FALSE)
  /\ UNCHANGED <<sel, prev, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 开一轮：用哪个环在这一刻定下，就是会话此刻选的。只有人的输入与后台会话的来话能叫醒。 *)
StartRun ==
  /\ run = "none"
  /\ \E i \in DOMAIN pend : pend[i].k \in {"typed", "leg", "back"}
  /\ run' = (IF sel = "live" THEN "live" ELSE "text")
  /\ opened' = (FALSE)
  /\ hung' = (FALSE)
  /\ UNCHANGED <<sel, prev, pend, log, call, callNo, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 别的环的那一轮：照常取输入、问模型。接听不交给它。改坏 leg-into-text：它也取接听。 *)
TextStep ==
  /\ run = "text"
  /\ TextIdx # {}
  /\ pend' = (Drop(pend, TextAt))
  /\ log' = (Append(log, pend[TextAt]))
  /\ replied' = (IF pend[TextAt].k = "typed" THEN replied \cup {pend[TextAt].id} ELSE replied)
  /\ sawCallInText' = (sawCallInText \/ (pend[TextAt].k = "typed" /\ CallInLog))
  /\ backSeenByText' = (backSeenByText \/ pend[TextAt].k = "back")
  /\ legByText' = (legByText \/ pend[TextAt].k = "leg")
  /\ UNCHANGED <<sel, prev, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, saidClosed, intakeClosed, unanswered, returned, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

TextFinish ==
  /\ run = "text"
  /\ TextIdx = {}
  /\ run' = ("none")
  /\ UNCHANGED <<sel, prev, pend, log, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* live 环取到的一批里有接听：先开通话，再处理这一批里别的输入。改坏 typed-before-open：照到达次序处理。 *)
LiveOpen ==
  /\ run = "live"
  /\ HasLeg(pend)
  /\ call = "none"
  /\ pend' = (Drop(pend, LegAt))
  /\ log' = (Append(log, Rec("open", pend[LegAt].id, pend[LegAt].id)))
  /\ call' = ("open")
  /\ callNo' = (pend[LegAt].id)
  /\ up' = ("live")
  /\ opened' = (TRUE)
  /\ hung' = (FALSE)
  /\ mem' = (FALSE)
  /\ lenAtOpen' = ([lenAtOpen EXCEPT ![pend[LegAt].id] = Len(log)])
  /\ openedCalls' = (openedCalls \cup {pend[LegAt].id})
  /\ twoInRun' = (twoInRun \/ opened)
  /\ UNCHANGED <<sel, prev, run, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, held, intakeAlone, dropped>>

(* 没接通，或拨通前被否决：照挂断的路改选回去。 *)
LiveOpenFail ==
  /\ run = "live"
  /\ HasLeg(pend)
  /\ call = "none"
  /\ pend' = (Drop(pend, LegAt))
  /\ log' = (Append(log, Rec("failed", pend[LegAt].id, pend[LegAt].id)))
  /\ opened' = (TRUE)
  /\ hung' = (TRUE)
  /\ UNCHANGED <<sel, prev, run, call, callNo, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 接通之后派出后台会话：分叉（前情是此刻的日志），环是换成通话之前选的。有没有派过看执行记录，不看活体的内存。 *)
Spawn ==
  /\ run = "live"
  /\ call = "open"
  /\ IF Bug("volatile-back") THEN ~mem ELSE callNo \notin backs
  /\ spawns[callNo] < 2
  /\ backs' = (backs \cup {callNo})
  /\ mem' = (TRUE)
  /\ spawns' = ([spawns EXCEPT ![callNo] = @ + 1])
  /\ backLoop' = ([backLoop EXCEPT ![callNo] = IF Bug("back-runs-live") THEN sel ELSE prev])
  /\ backPrefix' = ([backPrefix EXCEPT ![callNo] = IF Bug("delegate-not-fork") THEN 0 ELSE Len(log)])
  /\ UNCHANGED <<sel, prev, pend, log, run, call, callNo, opened, hung, up, wire, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 委托：交给这通通话唯一的后台会话。改坏 back-per-deleg：每件委托派一个。 *)
LiveDeleg ==
  /\ run = "live"
  /\ pend # <<>>
  /\ LegFirst
  /\ call = "open" => callNo \in backs
  /\ Head(pend).k = "deleg"
  /\ pend' = (Tail(pend))
  /\ log' = (Append(log, Head(pend)))
  /\ backGot' = (IF Current(Head(pend)) THEN [backGot EXCEPT ![callNo] = @ \cup {<<"deleg", Head(pend).id>>} \cup {<<"intake", h[1]>> : h \in {x \in held : x[2] = callNo}}] ELSE backGot)
  /\ hands' = (IF Current(Head(pend)) THEN [hands EXCEPT ![Head(pend).id] = @ + 1] ELSE hands)
  /\ spawns' = (IF Current(Head(pend)) /\ Bug("back-per-deleg") THEN [spawns EXCEPT ![callNo] = @ + 1] ELSE spawns)
  /\ UNCHANGED <<sel, prev, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, intakeAlone, dropped>>
  /\ held' = (IF Current(Head(pend)) /\ ~Bug("held-kept") THEN {x \in held : x[2] # callNo} ELSE held)

(* 人在通话中打的字：原文交给后台会话，并让通话知道。没有后台会话时前台不取它。 *)
LiveTyped ==
  /\ run = "live"
  /\ pend # <<>>
  /\ LegFirst
  /\ call = "open" => callNo \in backs
  /\ Head(pend).k = "typed"
  /\ InCallRun \/ Bug("typed-before-open")
  /\ pend' = (Tail(pend))
  /\ log' = (Append(log, Head(pend)))
  /\ backGot' = (IF InCallRun THEN [backGot EXCEPT ![callNo] = @ \cup {<<"typed", Head(pend).id>>} \cup {<<"intake", h[1]>> : h \in {x \in held : x[2] = callNo}}] ELSE backGot)
  /\ told' = (IF call = "open" THEN told \cup {<<"typed", Head(pend).id>>} ELSE told)
  /\ unanswered' = (IF InCallRun THEN unanswered ELSE unanswered \cup {Head(pend).id})
  /\ UNCHANGED <<sel, prev, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backDone, withdrawn, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, intakeAlone, dropped>>
  /\ held' = (IF InCallRun /\ ~Bug("held-kept") THEN {x \in held : x[2] # callNo} ELSE held)

(* 后台会话的来话：进日志；它那通通话还开着就交回通话。 *)
LiveBack ==
  /\ run = "live"
  /\ pend # <<>>
  /\ LegFirst
  /\ Head(pend).k = "back"
  /\ pend' = (Tail(pend))
  /\ log' = (Append(log, Head(pend)))
  /\ told' = (IF Current(Head(pend)) THEN told \cup {<<"back", Head(pend).id>>} ELSE told)
  /\ saidClosed' = (saidClosed \/ (~Current(Head(pend)) /\ Bug("say-after-close")))
  /\ UNCHANGED <<sel, prev, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 通话输入来源的条目：文字当场给通话；整条由前台留着，随下一次交出给后台会话。
   写了 wake 的条目（urge）不留：当场连同留着的一起交给后台会话，这是一次交出。 *)
LiveIntake ==
  /\ run = "live"
  /\ pend # <<>>
  /\ LegFirst
  /\ call = "open" => callNo \in backs
  /\ Head(pend).k \in {"intake", "urge"}
  /\ pend' = (Tail(pend))
  /\ log' = (Append(log, Head(pend)))
  /\ told' = (IF Current(Head(pend)) THEN told \cup {<<Head(pend).k, Head(pend).id>>} ELSE told)
  /\ held' = (IF ~Current(Head(pend)) THEN held
              ELSE IF Head(pend).k = "urge" /\ ~Bug("urge-held") THEN (IF Bug("held-kept") THEN held ELSE {x \in held : x[2] # callNo})
              ELSE IF Bug("intake-front-only") \/ Bug("intake-at-once") THEN held
              ELSE held \cup {<<Head(pend).id, callNo>>})
  /\ backGot' = (IF ~Current(Head(pend)) THEN backGot
                 ELSE IF Head(pend).k = "urge" /\ ~Bug("urge-held") THEN [backGot EXCEPT ![callNo] = @ \cup {<<"urge", Head(pend).id>>} \cup {<<"intake", h[1]>> : h \in {x \in held : x[2] = callNo}}]
                 ELSE IF Bug("intake-at-once") THEN [backGot EXCEPT ![callNo] = @ \cup {<<"intake", Head(pend).id>>}]
                 ELSE backGot)
  /\ intakeAlone' = (intakeAlone \/ (Current(Head(pend)) /\ Head(pend).k = "intake" /\ Bug("intake-at-once")))
  /\ UNCHANGED <<sel, prev, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backDone, withdrawn, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, dropped>>

(* 通话的结局：后台会话不撤回。 *)
LiveEnded ==
  /\ run = "live"
  /\ pend # <<>>
  /\ LegFirst
  /\ Head(pend).k = "ended"
  /\ pend' = (Tail(pend))
  /\ log' = (Append(log, Head(pend)))
  /\ call' = (IF Current(Head(pend)) THEN "none" ELSE call)
  /\ hung' = (hung \/ Current(Head(pend)))
  /\ withdrawn' = (IF Current(Head(pend)) /\ Bug("withdraw-on-hangup") THEN withdrawn \cup {callNo} ELSE withdrawn)
  /\ UNCHANGED <<sel, prev, run, callNo, opened, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, intakeAlone>>
  /\ held' = (IF Current(Head(pend)) /\ ~Bug("held-over-hangup") THEN {x \in held : x[2] # callNo} ELSE held)
  /\ dropped' = (IF Current(Head(pend)) /\ ~Bug("held-over-hangup") THEN dropped \cup {x[1] : x \in {y \in held : y[2] = callNo}} ELSE dropped)

(* 挂断或没接通：前台把环改选回去，一通只改一次。 *)
Restore ==
  /\ run = "live"
  /\ hung
  /\ call = "none"
  /\ sel = "live"
  /\ ~Bug("no-restore")
  /\ sel' = (prev)
  /\ prev' = ("live")
  /\ residue' = (FALSE)
  /\ hung' = (FALSE)
  /\ UNCHANGED <<pend, log, run, call, callNo, opened, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 这一轮没有接听可开（上一轮被取消而没有改回）：改选回去。 *)
Fallback ==
  /\ run = "live"
  /\ ~opened
  /\ call = "none"
  /\ ~HasLeg(pend)
  /\ sel = "live"
  /\ sel' = (prev)
  /\ prev' = ("live")
  /\ residue' = (FALSE)
  /\ fellBack' = (TRUE)
  /\ UNCHANGED <<pend, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, openedCalls, twoInRun, held, intakeAlone, dropped>>

LiveFinish ==
  /\ run = "live"
  /\ pend = <<>>
  /\ call = "none"
  /\ sel # "live" \/ Bug("no-restore")
  /\ run' = ("none")
  /\ UNCHANGED <<sel, prev, pend, log, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 没有通话、也没有后台会话，而这一轮还有人打的字：改选回去之后以失败收尾，这些字照失败的规则归还，由原来的环处理。 *)
FailEnd ==
  /\ run = "live"
  /\ call = "none"
  /\ sel # "live"
  /\ pend # <<>>
  /\ ~InCallRun
  /\ \A i \in DOMAIN pend : pend[i].k = "typed"
  /\ run' = ("none")
  /\ returned' = (returned \cup {pend[i].id : i \in DOMAIN pend})
  /\ UNCHANGED <<sel, prev, pend, log, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 取消这一轮：通话随之中断。图不再走，所以环不会由它改回；图的变量随这次执行一起没了，留着的条目也在其中。 *)
Cancel ==
  /\ run # "none"
  /\ cancels < MaxCancel
  /\ run' = ("none")
  /\ call' = ("none")
  /\ up' = (IF call = "open" THEN "closed" ELSE up)
  /\ wire' = (IF call = "open" THEN Append(wire, Rec("ended", callNo, callNo)) ELSE wire)
  /\ residue' = (residue \/ (run = "live" /\ sel = "live"))
  /\ mem' = (FALSE)
  /\ opened' = (FALSE)
  /\ hung' = (FALSE)
  /\ cancels' = (cancels + 1)
  /\ UNCHANGED <<sel, prev, pend, log, callNo, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, selAtPress, lenAtOpen, spawns, hands, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, intakeAlone>>
  /\ held' = ({})
  /\ dropped' = (dropped \cup {x[1] : x \in held})

(* 上游：live 模型交出一件事；人挂断。 *)
Delegate ==
  /\ up = "live"
  /\ nD <= MaxDeleg
  /\ wire' = (Append(wire, Rec("deleg", nD, callNo)))
  /\ nD' = (nD + 1)
  /\ UNCHANGED <<sel, prev, pend, log, run, call, callNo, opened, hung, mem, up, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

Hangup ==
  /\ up = "live"
  /\ up' = ("closed")
  /\ wire' = (Append(wire, Rec("ended", callNo, callNo)))
  /\ UNCHANGED <<sel, prev, pend, log, run, call, callNo, opened, hung, mem, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

Deliver ==
  /\ wire # <<>>
  /\ pend' = (Append(pend, Head(wire)))
  /\ wire' = (Tail(wire))
  /\ UNCHANGED <<sel, prev, log, run, call, callNo, opened, hung, mem, up, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 通话输入来源交一条：只在这个会话有开着的通话时受理。 *)
IntakeEmit ==
  /\ nI <= MaxIntake
  /\ callNo > 0
  /\ call = "open" \/ Bug("intake-after-call")
  /\ \E k \in {"intake", "urge"} : pend' = (Append(pend, Rec(k, nI, callNo)))
  /\ nI' = (nI + 1)
  /\ intakeClosed' = (intakeClosed \/ call # "open")
  /\ UNCHANGED <<sel, prev, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 前台的活体丢了：只丢内存。 *)
FrontCrash ==
  /\ run = "live"
  /\ crashes < MaxCrash
  /\ mem' = (FALSE)
  /\ crashes' = (crashes + 1)
  /\ UNCHANGED <<sel, prev, pend, log, run, call, callNo, opened, hung, up, wire, backs, backLoop, backPrefix, backGot, backDone, withdrawn, told, nT, nD, nI, pressed, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

(* 后台会话办完一件事，把结果交回 anchor：它是 anchor 的一条输入，通话在不在都一样。 *)
BackAnswer ==
  \E c \in backs \ withdrawn : \E d \in 1..MaxDeleg :
    /\ <<"deleg", d>> \in backGot[c] /\ d \notin backDone
    /\ pend' = Append(pend, Rec("back", d, c)) /\ backDone' = backDone \cup {d}
    /\ UNCHANGED <<sel, prev, log, run, call, callNo, opened, hung, mem, up, wire, backs, backLoop, backPrefix, backGot, withdrawn, told, nT, nD, nI, pressed, crashes, cancels, selAtPress, lenAtOpen, spawns, hands, residue, splitPending, legByText, saidClosed, intakeClosed, unanswered, returned, replied, sawCallInText, backSeenByText, fellBack, openedCalls, twoInRun, held, intakeAlone, dropped>>

Next ==
  \/ TypeText
  \/ PressCall
  \/ PressSelect
  \/ PressLeg
  \/ StartRun
  \/ TextStep
  \/ TextFinish
  \/ LiveOpen
  \/ LiveOpenFail
  \/ Spawn
  \/ LiveDeleg
  \/ LiveTyped
  \/ LiveBack
  \/ LiveIntake
  \/ LiveEnded
  \/ Restore
  \/ Fallback
  \/ LiveFinish
  \/ FailEnd
  \/ Cancel
  \/ Delegate
  \/ Hangup
  \/ Deliver
  \/ IntakeEmit
  \/ FrontCrash
  \/ BackAnswer

Spec == Init /\ [][Next]_vars

(* ---- 性质 ---- *)
(* 通话只开在 live 环的那一轮里。 *)
CallOnlyUnderLive == call = "open" => run = "live"
(* 有接听待取，会话选的就是 live：接听不会落到别的环手里，也不会没有人取。 *)
LegImpliesLive == HasLeg(pend) => sel = "live"
LegNeverInTextRun == ~legByText
(* 没有轮在跑、没有接听待取时，会话选的不是 live，除非上一轮是被取消的。 *)
SelectionSettles == (run = "none" /\ ~HasLeg(pend) /\ ~residue /\ ~splitPending) => sel # "live"
(* 整通通话至多派出一个后台会话。 *)
OneBack == \A c \in C : spawns[c] <= 1
(* 后台会话的环是换成通话之前选的那个，不是 live。 *)
BackConfig == \A c \in backs : backLoop[c] = selAtPress[c] /\ backLoop[c] # "live"
(* 后台会话是分叉出去的：接通之前 anchor 日志里的每一条都在它的前情里。 *)
BackForked == \A c \in backs : backPrefix[c] > lenAtOpen[c]
(* 挂断不撤回后台会话。 *)
BackKept == withdrawn = {}
(* 一件委托至多交给后台会话一次。 *)
HandedOnce == \A d \in 1..MaxDeleg : hands[d] <= 1
(* 人打的字不会被前台吞掉：交给后台会话，或留给原来的环。 *)
TypedNeverDropped == unanswered = {}
(* 话只说进开着的那通通话。 *)
SaidOnlyWhileOpen == ~saidClosed
(* 通话输入来源的条目只在通话开着时受理；给了通话的，前台留着或已随交出给了后台会话；
   后台会话不因一条条目单独收到东西；交出之后不再留着。 *)
IntakeOnlyInCall == ~intakeClosed
IntakeKeptForBack == \A x \in told : x[1] = "intake" => (\E h \in held : h[1] = x[2]) \/ (\E c \in C : x \in backGot[c]) \/ x[2] \in dropped
IntakeOnlyWithHand == ~intakeAlone
HeldHandedOnce == \A h \in held : <<"intake", h[1]>> \notin backGot[h[2]]
UrgeAtOnce == \A x \in told : x[1] = "urge" => \E c \in C : x \in backGot[c]
HeldEndsWithCall == \A h \in held : call = "open" /\ h[2] = callNo

(* ---- 可达性：每一条都应当被打破 ---- *)
NeverTextSeesCall == ~sawCallInText
NeverBackSeenByText == ~backSeenByText
NeverLegWaits == ~(run = "text" /\ HasLeg(pend))
NeverSecondBackSeesFirst == ~(2 \in backs /\ 1 \in openedCalls)
NeverFellBack == ~fellBack
NeverReturnedAnswered == returned \cap replied = {}
NeverToldBack == \A x \in told : x[1] # "back"
NeverIntakeToBack == \A c \in C : \A x \in backGot[c] : x[1] # "intake"
NeverUrgeToBack == \A c \in C : \A x \in backGot[c] : x[1] # "urge"
NeverFailRestored == ~(\E i \in DOMAIN log : log[i].k = "failed" /\ sel # "live" /\ run = "none")
NeverTwoCallsInOneRun == ~twoInRun
NeverTypedToBack == \A c \in C : \A x \in backGot[c] : x[1] # "typed"
=============================================================================
