----------------------------- MODULE LiveFront -----------------------------
(* 人正在用的会话（下面叫 line）与一通通话的前台（front）之间怎样转话。
   line 照常干活：它有自己的一轮，通话不动它。每按一次通话多出一条前台，按通话编号。
   前台逐件取它的输入：听到的一句转给 line，不叫醒；委托转给 line，叫醒；
   输入来源的条目留着，随下一件委托走；line 说的话说进通话；结局到了就收尾。
   转一件分两步：line 受理，前台记下。两步之间前台可能丢掉活体，再转一次由 line 认回。
   Bugs 里的每个名字破坏一条规则，用来证明对应的性质会红。 *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxCalls, MaxWords, MaxDeleg, MaxIntake, MaxTyped, MaxCrash, MaxCancel, MaxSays, Bugs

VARIABLES
  sel, pend, handed, log, run,               \* line：选的环；等着的输入；其中已交入这一轮的；取走过的；这一轮
  got,                                       \* line 受理过的操作身份
  call, inbox, hand, held, open,             \* 每条前台：通话在哪一步；它的输入；手上这一件；留着的条目；还没答的委托
  nCall, nW, nD, nI, nT, nS, crashes, cancels,
  chatWoke, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, before, by, misanswered,
  heardAnswered, midRun, twoCalls, amended   \* 只为检查用

line == <<sel, pend, handed, log, run, got>>
front == <<call, inbox, hand, held, open>>
count == <<nCall, nW, nD, nI, nT, nS, crashes, cancels>>
ghost == <<chatWoke, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, before, by, misanswered>>
seen == <<heardAnswered, midRun, twoCalls, amended>>
vars == <<line, front, count, ghost, seen>>

Bug(b) == b \in Bugs
C == 1..MaxCalls
None == [k |-> "none", id |-> 0, ans |-> {}, done |-> FALSE]
(* 前台的一件输入。ans：line 的一条答复之前，它取走了哪几件委托。 *)
Reply(id, ans) == [k |-> "reply", id |-> id, ans |-> ans]
In(k, id) == [k |-> k, id |-> id, ans |-> {}]
(* line 的一条输入。w：叫不叫醒。with：委托带的条目。 *)
Rec(k, id, c, w, with) == [k |-> k, id |-> id, c |-> c, w |-> w, with |-> with]
Rides(r) == r.k = "word" /\ ~r.w /\ ~Bug("heard-holds")
Wakes == \E i \in DOMAIN pend : pend[i].w \/ (Bug("heard-wakes") /\ pend[i].k = "word")
Kinds(q) == {q[i].k : i \in DOMAIN q}
OpenCalls == {c \in C : call[c] = "open"}
Live == {c \in C : call[c] \in {"ringing", "open"}}
All == log \o pend
At(k, id) == {i \in DOMAIN All : All[i].k = k /\ All[i].id = id}

Init ==
  /\ sel = "own" /\ pend = <<>> /\ handed = 0 /\ log = <<>> /\ run = "none" /\ got = {}
  /\ call = [c \in C |-> "none"] /\ inbox = [c \in C |-> <<>>] /\ hand = [c \in C |-> None]
  /\ held = [c \in C |-> {}] /\ open = [c \in C |-> 0]
  /\ nCall = 0 /\ nW = 0 /\ nD = 0 /\ nI = 0 /\ nT = 0 /\ nS = 0 /\ crashes = 0 /\ cancels = 0
  /\ chatWoke = FALSE /\ chatHeld = FALSE /\ saidClosed = FALSE /\ intakeClosed = FALSE
  /\ urgeLate = FALSE /\ lost = FALSE /\ dropped = {}
  /\ before = [d \in 1..MaxDeleg |-> 0] /\ misanswered = FALSE /\ by = [w \in 1..MaxWords |-> 0]
  /\ heardAnswered = FALSE /\ midRun = FALSE /\ twoCalls = FALSE /\ amended = FALSE

(* 人打字：直接是 line 的输入。通话开着时跟读把它送进前台。 *)
Type ==
  /\ nT < MaxTyped /\ nT' = nT + 1
  /\ pend' = Append(pend, Rec("typed", nT + 1, 0, TRUE, {}))
  /\ inbox' = [c \in C |-> IF c \in OpenCalls THEN Append(inbox[c], In("aside", nT + 1)) ELSE inbox[c]]
  /\ UNCHANGED <<sel, handed, log, run, got, call, hand, held, open, nCall, nW, nD, nI, nS, crashes, cancels, ghost, seen>>

(* 按下通话：建一条前台。line 在不在跑都一样。改坏 swap-loop：把 line 选的环换掉。 *)
Press ==
  /\ nCall < MaxCalls /\ Live = {}
  /\ nCall' = nCall + 1
  /\ call' = [call EXCEPT ![nCall + 1] = "ringing"]
  /\ sel' = (IF Bug("swap-loop") THEN "live" ELSE sel)
  /\ midRun' = (midRun \/ run # "none")
  /\ UNCHANGED <<pend, handed, log, run, got, inbox, hand, held, open, nW, nD, nI, nT, nS, crashes, cancels, ghost, heardAnswered, twoCalls, amended>>

Connect ==
  /\ \E c \in C : call[c] = "ringing" /\ call' = [call EXCEPT ![c] = "open"] /\ twoCalls' = (twoCalls \/ c > 1)
  /\ UNCHANGED <<line, inbox, hand, held, open, count, ghost, heardAnswered, midRun, amended>>

Refused ==
  /\ \E c \in C : call[c] = "ringing" /\ call' = [call EXCEPT ![c] = "gone"]
  /\ UNCHANGED <<line, inbox, hand, held, open, count, ghost, seen>>

(* 上游的事件与输入来源的条目，按到达次序进前台。 *)
Say ==
  /\ nW < MaxWords /\ nW' = nW + 1
  /\ \E c \in OpenCalls : inbox' = [inbox EXCEPT ![c] = Append(@, In("word", nW + 1))] /\ by' = [by EXCEPT ![nW + 1] = c]
  /\ UNCHANGED <<line, call, hand, held, open, nCall, nD, nI, nT, nS, crashes, cancels, chatWoke, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, before, misanswered, seen>>

Delegate ==
  /\ nD < MaxDeleg /\ nW > 0 /\ nD' = nD + 1
  /\ before' = [before EXCEPT ![nD + 1] = nW]
  /\ \E c \in OpenCalls : inbox' = [inbox EXCEPT ![c] = Append(@, In("deleg", nD + 1))]
  /\ UNCHANGED <<line, call, hand, held, open, nCall, nW, nI, nT, nS, crashes, cancels, chatWoke, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, by, misanswered, seen>>

Intake ==
  /\ nI < MaxIntake
  /\ \E k \in {"intake", "urge"}, c \in C :
       /\ call[c] = "open" \/ (Bug("intake-after-call") /\ call[c] = "ended")
       /\ inbox' = [inbox EXCEPT ![c] = Append(@, In(k, nI + 1))]
       /\ intakeClosed' = (intakeClosed \/ call[c] # "open")
  /\ nI' = nI + 1
  /\ UNCHANGED <<line, call, hand, held, open, nCall, nW, nD, nT, nS, crashes, cancels, chatWoke, chatHeld, saidClosed, urgeLate, lost, dropped, before, by, misanswered, seen>>

(* 通话收场：接听当场结束，结局排在前台输入的最后。 *)
End ==
  /\ \E c \in OpenCalls :
       /\ call' = [call EXCEPT ![c] = "ended"]
       /\ inbox' = [inbox EXCEPT ![c] = Append(@, In("end", c))]
  /\ UNCHANGED <<line, hand, held, open, count, ghost, seen>>

(* 前台取一件。改坏 errand-first：委托先处理，不管前面还有没有没转的话。改坏 latest-first：后来的先取。 *)
Pick(c) ==
  LET q == inbox[c]
      d == {i \in DOMAIN q : q[i].k = "deleg"}
      i == IF Bug("errand-first") /\ d # {} THEN CHOOSE x \in d : TRUE ELSE IF Bug("latest-first") THEN Len(q) ELSE 1
  IN /\ hand[c].k = "none" /\ q # <<>>
     /\ hand' = [hand EXCEPT ![c] = [k |-> q[i].k, id |-> q[i].id, ans |-> q[i].ans, done |-> FALSE]]
     /\ inbox' = [inbox EXCEPT ![c] = SubSeq(q, 1, i - 1) \o SubSeq(q, i + 1, Len(q))]
     /\ UNCHANGED <<line, call, held, open, count, ghost, seen>>

(* line 受理前台转来的一件。身份见过就认回，不再受理。改坏 fresh-identity：每次都当新的。 *)
Accept(r) ==
  IF <<r.k, r.id>> \in got /\ ~Bug("fresh-identity")
  THEN UNCHANGED <<pend, got>>
  ELSE pend' = Append(pend, r) /\ got' = got \cup {<<r.k, r.id>>}

Relay(c) ==
  LET h == hand[c]
      wake == open[c] # 0
      r == IF h.k = "word" THEN Rec("word", h.id, c, wake, {})
           ELSE Rec(h.k, h.id, c, TRUE, held[c] \cup (IF h.k = "urge" THEN {h.id} ELSE {}))
  IN /\ h.k \in {"word", "deleg"} \/ (h.k = "urge" /\ ~Bug("urge-held")) \/ (h.k = "intake" /\ Bug("intake-at-once"))
     /\ ~h.done
     /\ Accept(r)
     /\ hand' = [hand EXCEPT ![c].done = TRUE]
     /\ amended' = (amended \/ (h.k = "word" /\ wake))
     /\ chatWoke' = (chatWoke \/ h.k = "intake")
     /\ UNCHANGED <<sel, handed, log, run, call, inbox, held, open, count, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, before, by, misanswered, heardAnswered, midRun, twoCalls>>

(* 前台记下：转到了，或这一件不用转。 *)
Fed(c) ==
  LET h == hand[c]
  IN /\ h.k # "none"
     /\ h.done \/ h.k \in {"intake", "aside", "reply", "end"} \/ (h.k = "urge" /\ Bug("urge-held"))
     /\ hand' = [hand EXCEPT ![c] = None]
     /\ held' = [held EXCEPT ![c] =
          IF h.k = "intake" \/ (h.k = "urge" /\ Bug("urge-held")) THEN @ \cup {h.id}
          ELSE IF h.k \in {"deleg", "urge"} THEN (IF Bug("held-kept") THEN @ ELSE {})
          ELSE IF h.k = "end" /\ ~Bug("held-over-end") THEN {} ELSE @]
     /\ dropped' = (IF h.k = "end" THEN dropped \cup held[c] ELSE dropped)
     /\ open' = [open EXCEPT ![c] = IF h.k = "deleg" THEN h.id
                                       ELSE IF h.k = "end" \/ (h.k = "reply" /\ (@ \in h.ans \/ Bug("any-reply-answers"))) THEN 0 ELSE @]
     /\ misanswered' = (misanswered \/ (h.k = "reply" /\ h.id # 0 /\ open[c] # 0 /\ open'[c] = 0 /\ ~\E i \in DOMAIN log : log[i].k = "deleg" /\ log[i].id = open[c]))
     /\ urgeLate' = (urgeLate \/ (h.k = "urge" /\ ~h.done))
     /\ LET says == h.k \in {"reply", "aside"} /\ (call[c] = "open" \/ Bug("say-after-close"))
        IN saidClosed' = (saidClosed \/ (says /\ call[c] # "open"))
     /\ call' = [call EXCEPT ![c] = IF h.k = "end" THEN "gone" ELSE @]
     /\ UNCHANGED <<sel, pend, handed, log, run, got, inbox, count, chatWoke, chatHeld, intakeClosed, lost, before, by, seen>>

(* 前台的活体在转到与记下之间丢了：手上这一件从头再来。 *)
Crash ==
  /\ crashes < MaxCrash /\ crashes' = crashes + 1
  /\ \E c \in C : hand[c].done /\ hand' = [hand EXCEPT ![c].done = FALSE]
  /\ UNCHANGED <<line, call, inbox, held, open, nCall, nW, nD, nI, nT, nS, cancels, ghost, seen>>

(* line 的一轮。只有叫醒的输入开得了一轮，开的时候等着的都交入。 *)
Start ==
  /\ run = "none" /\ Wakes
  /\ run' = "busy" /\ handed' = Len(pend)
  /\ chatWoke' = (chatWoke \/ ~\E i \in DOMAIN pend : pend[i].w)
  /\ UNCHANGED <<sel, pend, log, got, front, count, chatHeld, saidClosed, intakeClosed, urgeLate, lost, dropped, before, by, misanswered, seen>>

(* 一步：取走等着的全部。接着干，或给出答复；答复说进此刻开着的那一通。 *)
Step ==
  /\ run = "busy"
  /\ log' = log \o pend /\ pend' = <<>> /\ handed' = 0
  /\ \/ run' = "busy" /\ pend # <<>> /\ UNCHANGED <<inbox, nS>>
     \/ /\ run' = "replied" /\ nS < MaxSays /\ nS' = nS + 1
        /\ inbox' = [c \in C |-> IF c \in OpenCalls \/ (Bug("say-after-close") /\ call[c] = "ended")
                                 THEN Append(inbox[c], Reply(nS + 1, {log'[i].id : i \in {j \in DOMAIN log' : log'[j].k = "deleg"}})) ELSE inbox[c]]
  /\ heardAnswered' = (heardAnswered \/ "word" \in Kinds(pend))
  /\ UNCHANGED <<sel, got, call, hand, held, open, nCall, nW, nD, nI, nT, crashes, cancels, ghost, midRun, twoCalls, amended>>

(* 要收尾：还有要做的事等着就再走一步；只剩顺带的，照常收尾。 *)
Finish ==
  /\ run = "replied"
  /\ LET waits == {i \in DOMAIN pend : ~Rides(pend[i])}
     IN IF waits = {} THEN run' = "none" /\ handed' = 0 /\ UNCHANGED chatHeld
        ELSE run' = "busy" /\ UNCHANGED handed /\ chatHeld' = (chatHeld \/ \A i \in waits : pend[i].k = "word" /\ ~pend[i].w)
  /\ UNCHANGED <<sel, pend, log, got, front, count, chatWoke, saidClosed, intakeClosed, urgeLate, lost, dropped, before, by, misanswered, seen>>

(* 人停下这一轮：交入的要做的事随取消了结，没有人再读它；说过的话留着。改坏 cancel-drops：一起丢。
   没有答复了，所以把了结了哪几件委托送进前台。 *)
Cancel ==
  /\ run # "none" /\ cancels < MaxCancel /\ cancels' = cancels + 1
  /\ run' = "none" /\ handed' = 0
  /\ LET stays(i) == i > handed \/ (pend[i].k = "word" /\ ~pend[i].w /\ ~Bug("cancel-drops"))
         keep == {i \in DOMAIN pend : stays(i)}
     IN /\ lost' = (lost \/ \E i \in DOMAIN pend \ keep : pend[i].k = "word" /\ ~pend[i].w)
        /\ pend' = SelectSeq(pend, LAMBDA r : \E i \in keep : pend[i] = r)
        /\ inbox' = [c \in C |-> IF c \in OpenCalls /\ ~Bug("cancel-silent")
                                THEN Append(inbox[c], Reply(0, {log[i].id : i \in {j \in DOMAIN log : log[j].k = "deleg"}}
                                                             \cup {pend[i].id : i \in {j \in DOMAIN pend \ keep : pend[j].k = "deleg"}}))
                                ELSE inbox[c]]
  /\ UNCHANGED <<sel, log, got, call, hand, held, open, nCall, nW, nD, nI, nT, nS, crashes, chatWoke, chatHeld, saidClosed, intakeClosed, urgeLate, dropped, before, by, misanswered, seen>>

Next ==
  \/ Type \/ Press \/ Connect \/ Refused \/ Say \/ Delegate \/ Intake \/ End
  \/ (\E c \in C : Pick(c) \/ Relay(c) \/ Fed(c)) \/ Crash
  \/ Start \/ Step \/ Finish \/ Cancel

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
LineUntouched == sel = "own"
HeardOnce == \A w \in 1..MaxWords : Cardinality(At("word", w)) <= 1
HeardInOrder == \A i, j \in DOMAIN All : (i < j /\ All[i].k = "word" /\ All[j].k = "word" /\ All[i].c = All[j].c) => All[i].id < All[j].id
(* 一条前台不再动了，它听到的每一句都在 line 那里。 *)
HeardAll == \A c \in C : (call[c] = "gone") => ~\E i \in DOMAIN inbox[c] : inbox[c][i].k = "word"
(* 一件委托在 line 那里时，同一通里它交出来之前说的话都已经在它前面。 *)
WordsBeforeErrand ==
  \A i \in DOMAIN All : All[i].k = "deleg" =>
    \A w \in 1..before[All[i].id] : by[w] = All[i].c => \E j \in DOMAIN All : j < i /\ All[j].k = "word" /\ All[j].id = w
(* 一条答复只了结它写下之前 agent 已经看到的委托。 *)
AnswersOnlySeen == ~misanswered
(* 没有事在做、没有话在路上时，没有一件委托还挂着。 *)
Quiet(c) == run = "none" /\ inbox[c] = <<>> /\ hand[c].k = "none" /\ "deleg" \notin Kinds(pend)
NoneLeftOpen == \A c \in C : Quiet(c) => open[c] = 0
ErrandOnce == \A d \in 1..MaxDeleg : Cardinality(At("deleg", d)) <= 1
ChatNeverWakes == ~chatWoke
ChatNeverHolds == ~chatHeld
WordsKept == ~lost
SaidOnlyWhileOpen == ~saidClosed
IntakeOnlyInCall == ~intakeClosed
UrgeAtOnce == ~urgeLate
With(i) == UNION {All[j].with : j \in {x \in DOMAIN All : All[x].k \in {"deleg", "urge"} /\ x < i}}
HeldHandedOnce == \A i \in DOMAIN All : All[i].k \in {"deleg", "urge"} => All[i].with \cap With(i) = {}
HeldEndsWithCall == \A c \in C : call[c] = "gone" => held[c] = {}

(* 到得了的情形：每条断言「到不了」，应当被打破。 *)
NoHeardRead == ~heardAnswered
NoCallMidRun == ~midRun
NoSecondCall == ~twoCalls
NoAmended == ~amended
NoIntakeWithErrand == ~\E i \in DOMAIN All : All[i].k = "deleg" /\ All[i].with # {}
NoRideLeft == ~(run = "none" /\ log # <<>> /\ \E i \in DOMAIN pend : Rides(pend[i]))
NoRecognized == ~(crashes > 0 /\ \E c \in C : hand[c].done)
NoDropped == dropped = {}
=============================================================================
