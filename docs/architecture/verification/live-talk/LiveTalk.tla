----------------------------- MODULE LiveTalk -----------------------------
(* 一个会话里文字与通话怎样接续。
   两个持有上下文的：会话日志（真相，大脑每次都读它）与语音模型（工作副本，只在通话里活着）。
   日志 -> 语音：接通时的开场视图（日志的尾巴），通话中的说法命令。
   语音 -> 日志：转写帧，可以迟到、重投、丢；丢了必须留缺口。
   通话是一轮的形态，不是会话的形态：一轮用哪个环在它开始时定下，看是什么引起了它。
   接听引起的是通话轮，打的字引起的是文字轮。接听只交给通话轮；文字轮在跑时它等这一轮结束。
   一通电话是一轮里的义务：电话开着这一轮就不收尾；人按停止，轮与电话一起停。
   电话开着时说的话不叫醒环：它们受理了就在，等委托、打的字或电话的结局把它们一起带进大脑的视图。
   挂断不是取消：挂断时大脑手上的事照做完，答复写成文字。
   事实用自然数编号。委托另编号。Bugs 里的每个名字破坏一条规则，用来证明对应的性质会红。 *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxFacts, MaxDeleg, MaxCalls, K, MaxDrop, MaxRedeliver, MaxStop, Bugs

VARIABLES
  log, pend, accepted,                          \* Session：日志、已受理而没取走的输入、认回用的身份
  run, kind, brain, work, call, callNo, stopped, \* Agent：这一轮、它用的环、大脑忙不忙、手上的事、电话
  up, voice, lag, wire, held,                   \* 上游：语音模型知道什么；还没转写的；路上的帧；等问话的委托
  nextId, nextD, lastCaller,
  emitted, typedTaken, delegTaken, replied, answers, cancelledT, cancelledD, timedOut,
  basis, how, tailAtOpen, turns, drops, redeliveries, stops   \* 只为检查用

session == <<log, pend, accepted>>
agent == <<run, kind, brain, work, call, callNo, stopped>>
upstream == <<up, voice, lag, wire, held>>
counters == <<nextId, nextD, lastCaller>>
ghost == <<emitted, typedTaken, delegTaken, replied, answers, cancelledT, cancelledD, timedOut,
           basis, how, tailAtOpen, turns, drops, redeliveries, stops>>
vars == <<session, agent, upstream, counters, ghost>>

Bug(b) == b \in Bugs
D == 1..MaxDeleg
Conv == {"typed", "caller", "voice", "wrote"}
Speech == {"caller", "voice"}
Rec(k, id, s, c) == [k |-> k, id |-> id, s |-> s, c |-> c]
Key(e) == <<e.k, e.id, e.c>>
Idx(q, P(_)) == {i \in DOMAIN q : P(q[i])}
ConvIds(q) == {q[i].id : i \in Idx(q, LAMBDA e : e.k \in Conv)}
GapIdsOf(q) == UNION {q[i].s : i \in Idx(q, LAMBDA e : e.k = "gap")}
(* 开场视图：日志里对话的最后 K 条。 *)
TailIds(q) ==
  LET c == SelectSeq(q, LAMBDA e : e.k \in Conv)
  IN {c[i].id : i \in {j \in DOMAIN c : j + K > Len(c)}}
NoWork == [d |-> {}, t |-> {}]

Init ==
  /\ log = <<>> /\ pend = <<>> /\ accepted = {}
  /\ run = "none" /\ kind = "none" /\ brain = "idle" /\ work = NoWork /\ call = "none" /\ callNo = 0 /\ stopped = {}
  /\ up = "none" /\ voice = {} /\ lag = <<>> /\ wire = <<>> /\ held = <<>>
  /\ nextId = 1 /\ nextD = 1 /\ lastCaller = 0
  /\ emitted = {} /\ typedTaken = {} /\ delegTaken = {} /\ replied = {}
  /\ answers = [d \in D |-> 0] /\ cancelledT = {} /\ cancelledD = {} /\ timedOut = {}
  /\ basis = [d \in D |-> {}] /\ how = [d \in D |-> "none"] /\ tailAtOpen = {} /\ turns = {}
  /\ drops = 0 /\ redeliveries = 0 /\ stops = 0

(* ---- 人 ---- *)
TypeText ==
  /\ nextId <= MaxFacts
  /\ pend' = Append(pend, Rec("typed", nextId, {}, 0)) /\ nextId' = nextId + 1
  /\ UNCHANGED <<log, accepted, agent, upstream, nextD, lastCaller, ghost>>

(* 按通话：设备交来一条接听。有电话开着、或已有一条等着时不再交（那两格是拒绝与幂等返回）。 *)
OfferLeg ==
  /\ call = "none" /\ callNo < MaxCalls /\ Idx(pend, LAMBDA e : e.k = "leg") = {}
  /\ pend' = Append(pend, Rec("leg", 0, {}, 0))
  /\ UNCHANGED <<log, accepted, agent, upstream, counters, ghost>>

(* 按停止：轮与电话一起停。手上的事作废。这通电话之后才到的委托不再算数。 *)
Stop ==
  /\ run = "active" /\ stops < MaxStop
  /\ run' = "none" /\ kind' = "none" /\ brain' = "idle" /\ work' = NoWork /\ call' = "none"
  /\ stopped' = IF call = "open" THEN stopped \cup {callNo} ELSE stopped
  /\ cancelledD' = cancelledD \cup work.d /\ cancelledT' = cancelledT \cup work.t
  /\ IF up = "live"
       THEN /\ up' = "closed" /\ lag' = <<>> /\ wire' = Append(wire, Rec("ended", 0, {}, callNo))
       ELSE UNCHANGED <<up, lag, wire>>
  /\ stops' = stops + 1
  /\ UNCHANGED <<session, callNo, voice, held, counters, emitted, typedTaken, delegTaken, replied,
                 answers, timedOut, basis, how, tailAtOpen, turns, drops, redeliveries>>

(* ---- Session 与 Agent ---- *)
(* 只有人的输入能叫醒；通话的输入只在有开着的轮时才被取走。
   这一轮用哪个环，看最先到的那条能叫醒的输入：是接听就是通话的环，是打的字就是会话自己的环。 *)
Wakers == Idx(pend, LAMBDA e : e.k \in {"typed", "leg"})
StartRun ==
  /\ run = "none" /\ Wakers # {}
  /\ run' = "active"
  /\ kind' = IF pend[CHOOSE i \in Wakers : \A j \in Wakers : i <= j].k = "leg" THEN "call" ELSE "text"
  /\ UNCHANGED <<session, brain, work, call, callNo, stopped, upstream, counters, ghost>>

Body(q) == SelectSeq(q, LAMBDA e : e.k # "leg")
DelegsIn(q) == {q[i].id : i \in Idx(q, LAMBDA e : e.k = "deleg" /\ e.c \notin stopped)}
TypedIn(q) == {q[i].id : i \in Idx(q, LAMBDA e : e.k = "typed")}
EndedIn(q) == call = "open" /\ Idx(q, LAMBDA e : e.k = "ended" /\ e.c = callNo) # {}

(* 大脑闲着时取输入：全部按到达次序记进日志，再看要做什么。
   通话轮里有接听且没有电话：接通，语音模型的开场视图取日志的尾巴。改坏 seed-empty：什么也不给。
   文字轮不取接听，它留着等这一轮结束。改坏 leg-into-text-run：文字轮也接。
   电话开着时只有说的话就不取：等的是委托、打的字、缺口或结局。电话不开着时有什么取什么。
   有委托或打的字：大脑起一回合，依据就是此刻的日志。只有说的话：记下，不问大脑。
   改坏 typed-swallowed-in-call：通话中打的字不交给大脑。 *)
Take ==
  /\ run = "active" /\ brain = "idle"
  /\ LET opening == /\ kind = "call" \/ Bug("leg-into-text-run")
                    /\ call = "none" /\ Idx(pend, LAMBDA e : e.k = "leg") # {}
         body == Body(pend)
         wakes == call # "open" \/ Idx(body, LAMBDA e : e.k \notin Speech) # {}
         log1 == IF opening THEN Append(log \o body, Rec("open", 0, {}, callNo + 1)) ELSE log \o body
         ds == DelegsIn(body)
         ts == TypedIn(body)
         ts1 == IF Bug("typed-swallowed-in-call") /\ call = "open" THEN {} ELSE ts
     IN /\ opening \/ (body # <<>> /\ wakes)
        /\ log' = log1 /\ pend' = IF opening THEN <<>> ELSE SelectSeq(pend, LAMBDA e : e.k = "leg")
        /\ call' = IF opening THEN "open" ELSE IF EndedIn(body) THEN "none" ELSE call
        /\ callNo' = IF opening THEN callNo + 1 ELSE callNo
        /\ up' = IF opening THEN "live" ELSE up
        /\ lastCaller' = IF opening THEN 0 ELSE lastCaller
        /\ voice' = IF opening THEN (IF Bug("seed-empty") THEN {} ELSE TailIds(log \o body)) ELSE voice
        /\ tailAtOpen' = IF opening THEN TailIds(log \o body) ELSE tailAtOpen
        /\ typedTaken' = typedTaken \cup ts /\ delegTaken' = delegTaken \cup ds
        /\ work' = [d |-> ds, t |-> ts1]
        /\ brain' = IF ds \cup ts1 # {} THEN "busy" ELSE "idle"
        /\ basis' = [d \in D |-> IF d \in ds THEN ConvIds(log1) \cup GapIdsOf(log1) ELSE basis[d]]
  /\ UNCHANGED <<accepted, run, kind, stopped, lag, wire, held, nextId, nextD, emitted, replied, answers,
                 cancelledT, cancelledD, timedOut, how, turns, drops, redeliveries, stops>>

(* 大脑忙着时，步与步之间照样取输入：记进日志，新的委托与打的字并进手上的这一回合。
   接听留着，等大脑闲下来再接。 *)
FoldIn ==
  /\ run = "active" /\ brain = "busy" /\ Body(pend) # <<>>
  /\ LET body == Body(pend)
         ds == DelegsIn(body)
         ts == TypedIn(body)
         ts1 == IF Bug("typed-swallowed-in-call") /\ call = "open" THEN {} ELSE ts
     IN /\ log' = log \o body /\ pend' = SelectSeq(pend, LAMBDA e : e.k = "leg")
        /\ call' = IF EndedIn(body) THEN "none" ELSE call
        /\ typedTaken' = typedTaken \cup ts /\ delegTaken' = delegTaken \cup ds
        /\ work' = [d |-> work.d \cup ds, t |-> work.t \cup ts1]
        /\ basis' = [d \in D |-> IF d \in ds THEN ConvIds(log \o body) \cup GapIdsOf(log \o body) ELSE basis[d]]
  /\ UNCHANGED <<accepted, run, kind, brain, callNo, stopped, upstream, counters, emitted, replied, answers,
                 cancelledT, cancelledD, timedOut, how, tailAtOpen, turns, drops, redeliveries, stops>>

(* 大脑答完：答复总是写进日志（屏幕上看得到）。电话还开着就再交给语音模型：
   委托的答复让它说出来，打的字与它的答复让它知道。电话不在了，答复就只是文字。
   改坏 drop-answer-on-hangup：电话没了就把委托的答复丢掉。 *)
BrainDone ==
  /\ run = "active" /\ brain = "busy"
  /\ LET inCall == call = "open"
         lost == Bug("drop-answer-on-hangup") /\ ~inCall /\ work.d # {}
         id == 100 + Len(log)
     IN /\ log' = IF lost THEN log ELSE Append(log, Rec("wrote", id, {}, callNo))
        /\ answers' = [d \in D |-> IF d \in work.d /\ ~lost THEN answers[d] + 1 ELSE answers[d]]
        /\ replied' = IF lost THEN replied ELSE replied \cup work.t
        /\ how' = [d \in D |-> IF d \in work.d /\ ~lost THEN (IF inCall THEN "spoken" ELSE "text") ELSE how[d]]
        /\ voice' = IF inCall THEN voice \cup {id} \cup work.t ELSE voice
        /\ turns' = turns \cup {[mode |-> IF inCall THEN "call" ELSE "text", kind |-> kind, typed |-> work.t # {},
                                 sawCall |-> ConvIds(log) \cap emitted # {}]}
  /\ brain' = "idle" /\ work' = NoWork
  /\ UNCHANGED <<pend, accepted, run, kind, call, callNo, stopped, up, lag, wire, held, counters, emitted,
                 typedTaken, delegTaken, cancelledT, cancelledD, timedOut, basis, tailAtOpen, drops,
                 redeliveries, stops>>

(* 收尾：没有要取的，大脑闲着，电话不开着。文字轮收尾时可以有接听等着：它引起下一轮。
   改坏 call-outlives-run：电话开着也收尾。 *)
Finish ==
  /\ run = "active" /\ brain = "idle"
  /\ pend = <<>> \/ (kind = "text" /\ Body(pend) = <<>>) \/ (Bug("call-outlives-run") /\ call = "open")
  /\ call # "open" \/ Bug("call-outlives-run")
  /\ run' = "none" /\ kind' = "none"
  /\ UNCHANGED <<session, brain, work, call, callNo, stopped, upstream, counters, ghost>>

(* ---- 上游 ---- *)
(* 对方说了一段：语音模型当场听到，转写要晚一步才出来。 *)
CallerSpeaks ==
  /\ up = "live" /\ nextId <= MaxFacts
  /\ lag' = Append(lag, Rec("caller", nextId, {}, callNo)) /\ voice' = voice \cup {nextId}
  /\ lastCaller' = nextId /\ nextId' = nextId + 1
  /\ UNCHANGED <<session, agent, up, wire, held, nextD, ghost>>

Transcribe ==
  /\ up = "live" /\ lag # <<>>
  /\ wire' = Append(wire, Head(lag)) /\ lag' = Tail(lag) /\ emitted' = emitted \cup {Head(lag).id}
  /\ UNCHANGED <<session, agent, up, voice, held, counters, typedTaken, delegTaken, replied, answers,
                 cancelledT, cancelledD, timedOut, basis, how, tailAtOpen, turns, drops, redeliveries, stops>>

VoiceSpeaks ==
  /\ up = "live" /\ nextId <= MaxFacts
  /\ wire' = Append(wire, Rec("voice", nextId, {}, callNo)) /\ voice' = voice \cup {nextId}
  /\ emitted' = emitted \cup {nextId} /\ nextId' = nextId + 1
  /\ UNCHANGED <<session, agent, up, lag, held, nextD, lastCaller, typedTaken, delegTaken, replied,
                 answers, cancelledT, cancelledD, timedOut, basis, how, tailAtOpen, turns, drops,
                 redeliveries, stops>>

(* 语音模型把一件事交出来。帧里没有问话，只有时刻；s 记的是它问的那一段，替时刻站位。
   这条帧可以比那一段的转写先到。 *)
Delegate ==
  /\ up = "live" /\ nextD <= MaxDeleg /\ lastCaller # 0
  /\ wire' = Append(wire, Rec("deleg", nextD, {lastCaller}, callNo)) /\ nextD' = nextD + 1
  /\ UNCHANGED <<session, agent, up, voice, lag, held, nextId, lastCaller, ghost>>

(* 人挂断、到期、接听没了：上游关了。没转写出来的不会再来。 *)
Hangup ==
  /\ up = "live"
  /\ up' = "closed" /\ lag' = <<>> /\ wire' = Append(wire, Rec("ended", 0, {}, callNo))
  /\ UNCHANGED <<session, agent, voice, held, counters, ghost>>

(* ---- 路上 ---- *)
(* 受理按帧的身份认回。改坏 no-dedupe：重投的再受理一次。 *)
Fresh(q) == SelectSeq(q, LAMBDA e : Bug("no-dedupe") \/ Key(e) \notin accepted)
Heard(e) == \A q \in e.s : <<"caller", q, e.c>> \in accepted \/ <<"gap", q, e.c>> \in accepted
Direct(e) == e.k # "deleg" \/ Bug("ask-before-heard") \/ Heard(e)

(* 交付队头。委托要等它问的那一段先到（或被缺口盖住）才交；改坏 ask-before-heard：不等。
   电话的结局把还等着的委托一并放行。 *)
Deliver ==
  /\ wire # <<>>
  /\ LET e == Head(wire)
         out == IF e.k = "ended" THEN held \o <<e>> ELSE <<e>>
     IN IF Direct(e)
          THEN /\ pend' = pend \o Fresh(out) /\ accepted' = accepted \cup {Key(out[i]) : i \in DOMAIN out}
               /\ held' = IF e.k = "ended" THEN <<>> ELSE held
               /\ timedOut' = IF e.k = "ended" THEN timedOut \cup {held[i].id : i \in DOMAIN held} ELSE timedOut
          ELSE /\ held' = Append(held, e) /\ UNCHANGED <<pend, accepted, timedOut>>
  /\ wire' = Tail(wire)
  /\ UNCHANGED <<log, agent, up, voice, lag, counters, emitted, typedTaken, delegTaken, replied, answers,
                 cancelledT, cancelledD, basis, how, tailAtOpen, turns, drops, redeliveries, stops>>

(* 交了而没得到「已保存」：同一帧还会再来一次。 *)
DeliverNoAck ==
  /\ wire # <<>> /\ redeliveries < MaxRedeliver /\ Head(wire).k \in {"caller", "voice", "deleg"} /\ Direct(Head(wire))
  /\ pend' = pend \o Fresh(<<Head(wire)>>) /\ accepted' = accepted \cup {Key(Head(wire))}
  /\ redeliveries' = redeliveries + 1
  /\ UNCHANGED <<log, agent, upstream, counters, emitted, typedTaken, delegTaken, replied, answers,
                 cancelledT, cancelledD, timedOut, basis, how, tailAtOpen, turns, drops, stops>>

Release ==
  /\ held # <<>> /\ Heard(Head(held))
  /\ pend' = pend \o Fresh(<<Head(held)>>) /\ accepted' = accepted \cup {Key(Head(held))} /\ held' = Tail(held)
  /\ UNCHANGED <<log, agent, up, voice, lag, wire, counters, ghost>>

(* 等够了还没等到问话：放行，记下是等不到才放的。 *)
TimeoutRelease ==
  /\ held # <<>>
  /\ pend' = pend \o Fresh(<<Head(held)>>) /\ accepted' = accepted \cup {Key(Head(held))} /\ held' = Tail(held)
  /\ timedOut' = timedOut \cup {Head(held).id}
  /\ UNCHANGED <<log, agent, up, voice, lag, wire, counters, emitted, typedTaken, delegTaken, replied,
                 answers, cancelledT, cancelledD, basis, how, tailAtOpen, turns, drops, redeliveries, stops>>

(* 缓冲满了放掉一段说的话：原地留一条缺口。改坏 silent-drop：不留。 *)
Drop ==
  /\ wire # <<>> /\ drops < MaxDrop /\ Head(wire).k \in {"caller", "voice"}
  /\ wire' = IF Bug("silent-drop") THEN Tail(wire)
             ELSE <<Rec("gap", Head(wire).id, {Head(wire).id}, Head(wire).c)>> \o Tail(wire)
  /\ drops' = drops + 1
  /\ UNCHANGED <<session, agent, up, voice, lag, held, counters, emitted, typedTaken, delegTaken, replied,
                 answers, cancelledT, cancelledD, timedOut, basis, how, tailAtOpen, turns, redeliveries, stops>>

Next ==
  \/ TypeText \/ OfferLeg \/ Stop \/ StartRun \/ Take \/ FoldIn \/ BrainDone \/ Finish
  \/ CallerSpeaks \/ Transcribe \/ VoiceSpeaks \/ Delegate \/ Hangup
  \/ Deliver \/ DeliverNoAck \/ Release \/ TimeoutRelease \/ Drop

Spec == Init /\ [][Next]_vars

(* ---- 性质 ---- *)
OnTheWay == ConvIds(pend) \cup GapIdsOf(pend) \cup ConvIds(wire) \cup GapIdsOf(wire)

(* 电话开着，这一轮就在。 *)
CallNeedsRun == call = "open" => run = "active"
(* 电话只开在通话轮里：用别的环的轮不会拿到一条接听。 *)
CallOnlyInCallRun == call = "open" => kind = "call"
(* 接通时语音模型拿到日志的尾巴：文字聊到哪里，电话从哪里接。 *)
SeedIsTail == call = "open" => tailAtOpen \subseteq voice
(* 上游给过转写的每一段话：在日志里，或还在路上，或被一条缺口盖着。 *)
NothingSaidIsLost == emitted \subseteq ConvIds(log) \cup GapIdsOf(log) \cup OnTheWay
(* 同一段话、同一件委托不进日志两次；一件委托至多答一次。 *)
NoDuplicate ==
  /\ \A i, j \in DOMAIN log : (i # j /\ log[i].k \in Conv \cup {"deleg"}) => Key(log[i]) # Key(log[j])
  /\ \A d \in D : answers[d] <= 1
(* 大脑接下的委托：答了，或正在办，或被人停了。挂断不让它消失。 *)
AnswerNotLost == \A d \in delegTaken : answers[d] > 0 \/ d \in work.d \/ d \in cancelledD
(* 打的字不论有没有电话，都有大脑的一回合。 *)
TypedAnswered == \A t \in typedTaken : t \in replied \/ t \in work.t \/ t \in cancelledT
(* 大脑答一件委托时，它问的那一段已经在依据里，除非是等不到才放行的。 *)
HeardBeforeAsked ==
  \A i \in DOMAIN log : (log[i].k = "deleg" /\ log[i].id \in delegTaken /\ log[i].id \notin timedOut)
                          => log[i].s \subseteq basis[log[i].id]
(* 说出来的答复只进它自己那通电话。 *)
SpokenOnlyInOwnCall == \A d \in D : how[d] = "spoken" => d \in delegTaken

(* ---- 可达性：每一条都应当被打破 ---- *)
NeverSeededCall == ~(call = "open" /\ tailAtOpen # {})
NeverTextTurnSeesCall == ~\E t \in turns : t.mode = "text" /\ t.typed /\ t.sawCall
NeverTextRunSeesCall == ~\E t \in turns : t.kind = "text" /\ t.typed /\ t.sawCall
NeverCallAfterTextRun == ~(call = "open" /\ tailAtOpen # {} /\ \E t \in turns : t.kind = "text")
NeverLegWaits == ~(kind = "text" /\ Idx(pend, LAMBDA e : e.k = "leg") # {})
NeverAnswerAsText == \A d \in D : how[d] # "text"
NeverSpokenAnswer == \A d \in D : how[d] # "spoken"
NeverSecondCallSeesFirst == ~(callNo = 2 /\ call = "open" /\ tailAtOpen \cap emitted # {})
NeverTypedInCall == ~\E t \in turns : t.mode = "call" /\ t.typed
NeverGapInLog == GapIdsOf(log) = {}
NeverTimedOut == timedOut = {}
=============================================================================
