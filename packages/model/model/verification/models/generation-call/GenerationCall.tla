--------------------------- MODULE GenerationCall ---------------------------
(* 一次生成调用的生命周期。
   接口有两种成帧：job 是提交一次、拿到作业句柄、之后凭句柄续收；sync 是同一个应答里交出产出。
   Model 的耐久事实：发送状态、作业句柄、已封口的产出块、控制意图、结局。
   活体可以随时丢；丢了之后由下一个活体按耐久事实接手。
   上游在提交之后照跑，不随活体丢。上游答不答、什么时候完成、产出地址什么时候过期，都不由 Model 定。
   媒体是另一个寿命：存进去的同时被持有，存下就不丢。它可能暂时存不下：作业型接口放下这一次的产出，下次续收重下重存；
   同步接口的产出只在一次应答里，以失败收场。期限过了还存不下的，以期限失败收场，交给迟到结算接着存。
   请求可以带输入图（Inputs）：它们只以引用记在请求里，物化时才读字节，读在记下「可能已发出」之前；
   读到的字节在活体里，活体丢了就作废；此刻读不读得到由媒体定，随时可能变。
   时间有两条线：发出前等待的上限从准备起走，过了就不再发出；上游作业的期限从发送点起走，发出之前它不走。
   期限收场不丢句柄：收场之后宿主仍凭句柄跟上游，上游做完了就把产出存进媒体并持有，结局不改（迟到结算）。
   Bugs 里的每个名字破坏一条规则，用来证明对应的性质真的会红。 *)
EXTENDS Naturals, FiniteSets

CONSTANTS Products, Inputs, Uploads, Framings, CancelModes, MaxCrashes, Bugs

VARIABLES
  send, job, sealed, cancel, outcome, late, stale,         \* Model 的耐久事实；late 是上游作业的期限已过，stale 是请求里最晚发出的时刻已过
  body, own, collecting, reply,                            \* 活体，会丢；reply 是提交应答在线上
  framing, cancellable, up, upDone, subs, atUp,            \* 上游；atUp 是已经到了上游存放的媒体
  held, readable,                                          \* 媒体：已存下并被持有的产出；此刻读得到的输入图
  read,                                                    \* 活体，会丢：这次物化读到的输入图
  sentWith, crashes, dropped, sentStale, gaveUp, unkept            \* 只为检查：提交时请求里的输入图；活体丢过几次；dropped 是没问上游就以期限收场、而上游其实已完成；sentStale 是记下发出时已过最晚发出的时刻；gaveUp 是迟到结算跟到头、不再跟了；unkept 是有过一次暂时存不下

durable == <<send, job, sealed, cancel, outcome, late, stale>>
volatile == <<body, own, collecting, reply>>
upstream == <<framing, cancellable, up, upDone, subs, atUp>>
inputs == <<readable, read, sentWith>>
vars == <<durable, volatile, upstream, held, inputs, crashes, dropped, sentStale, gaveUp, unkept>>

Bug(b) == b \in Bugs
Open == outcome = "none"
Fetchable == up = "done"

Init ==
  /\ send = "not-sent" /\ job = FALSE /\ sealed = {} /\ cancel = FALSE /\ outcome = "none" /\ late = FALSE
  /\ stale = FALSE
  /\ body = TRUE /\ own = FALSE /\ collecting = FALSE /\ reply = "none"
  /\ framing \in Framings /\ cancellable \in CancelModes /\ up = "none" /\ upDone = FALSE /\ subs = 0
  /\ atUp = {}
  /\ held = {} /\ readable \in SUBSET Inputs /\ read = {} /\ sentWith = {}
  /\ crashes = 0 /\ dropped = FALSE /\ sentStale = FALSE
  /\ gaveUp = FALSE /\ unkept = FALSE

Settle(o) == /\ outcome' = o /\ collecting' = FALSE

---------------------------------------------------------------------------
\* 物化：活体按引用读一张输入图，只在没发出时读；此刻读不到的读不成。
ReadInput(i) ==
  /\ body /\ Open /\ send = "not-sent" /\ ~cancel /\ i \in Inputs \ read /\ i \in readable
  /\ read' = read \cup {i}
  /\ UNCHANGED <<durable, volatile, upstream, held, readable, sentWith, crashes, dropped, sentStale, gaveUp>>

\* 物化读不到一张输入图：没有发出，以 material 失败收场。
InputUnavailable ==
  /\ body /\ Open /\ send = "not-sent" /\ \E i \in Inputs \ read : i \notin readable
  /\ Settle("failed:material")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, inputs, crashes, dropped, sentStale, gaveUp>>

\* 改坏 read-after-send：已经提交了，还去读输入图，读不到就当没发出、以 material 失败收场。
InputUnavailableLate ==
  /\ Bug("read-after-send")
  /\ body /\ Open /\ send = "maybe-sent" /\ up # "none" /\ \E i \in Inputs : i \notin readable
  /\ Settle("failed:material")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, inputs, crashes, dropped, sentStale, gaveUp>>

\* 发出：全部输入图都读到之后，在发送点读到还没过最晚发出的时刻，先耐久地记「可能已发出」，记下它的这个活体才可以启动。
\* 改坏 send-unread：没读完就记发出。改坏 send-stale：过了最晚发出的时刻照样发出。
RecordSend ==
  /\ body /\ Open /\ send = "not-sent" /\ ~cancel
  /\ (read = Inputs \/ Bug("send-unread"))
  /\ (~stale \/ Bug("send-stale"))
  /\ send' = "maybe-sent" /\ own' = TRUE /\ sentStale' = stale
  /\ UNCHANGED <<job, sealed, cancel, outcome, late, stale, body, collecting, reply, upstream, held, crashes, dropped, inputs, gaveUp>>

\* 发送点读到已过最晚发出的时刻：不记发出、不启动，以没有发出收场。
\* 改坏 unsent-after-send：已经发出了，还以没有发出收场。
StaleBeforeSend ==
  /\ body /\ Open /\ stale
  /\ (send = "not-sent" \/ Bug("unsent-after-send"))
  /\ Settle("failed:unsent")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 发送点之前取消：没有发出，以被中断收场。
CancelBeforeSend ==
  /\ body /\ Open /\ send = "not-sent" /\ cancel
  /\ Settle("interrupted")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 要上传的媒体先到上游的存放：一份一份传，可以重传；传不成的照失败收场，不提交。
Upload(u) ==
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ reply = "none" /\ up = "none" /\ ~cancel
  /\ u \in Uploads \ atUp
  /\ atUp' = atUp \cup {u}
  /\ UNCHANGED <<durable, volatile, framing, cancellable, up, upDone, subs, held, inputs, crashes, dropped, sentStale, gaveUp>>

\* 上传不成：没有提交，以失败收场。
UploadFail ==
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ reply = "none" /\ up = "none" /\ ~cancel
  /\ Uploads \ atUp # {}
  /\ Settle("failed:upstream")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 传完之后读到期限：请上游取消（尽力），以失败收场，不提交。
DeadlineDuringUpload ==
  /\ ~Bug("no-deadline")
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ reply = "none" /\ up = "none" /\ late
  /\ Settle("failed:deadline")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 围栏内同步启动：上游收下一次提交，请求里是这个活体读到的输入图。只有记下发送的那个活体能启动，而且只启动一次；
\* 要上传的都传到了才启动。改坏 submit-before-upload：没传完就启动。
Start ==
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ reply = "none" /\ up = "none" /\ ~cancel
  /\ (atUp = Uploads \/ Bug("submit-before-upload"))
  /\ subs' = subs + 1 /\ up' = "queued" /\ reply' = "inflight" /\ sentWith' = read
  /\ UNCHANGED <<durable, body, own, collecting, framing, cancellable, atUp, upDone, held, readable, read, crashes, dropped, sentStale, gaveUp>>

\* 围栏里读到控制（上传之前或两次上传之间）：不启动、不再上传，这次发出确认未提交，以被中断收场；已传的不收回。
CancelAtFence ==
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ reply = "none" /\ up = "none" /\ cancel
  /\ send' = "not-sent"
  /\ Settle("interrupted")
  /\ UNCHANGED <<job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

---------------------------------------------------------------------------
\* 上游：排着的作业完成、失败或被取消（取消只在上游能取消、而且请求过时）。产出地址会过期。
UpDone ==
  /\ up = "queued" /\ up' = "done" /\ upDone' = TRUE
  /\ UNCHANGED <<durable, volatile, framing, cancellable, atUp, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>
UpFail ==
  /\ up = "queued" /\ up' = "failed"
  /\ UNCHANGED <<durable, volatile, framing, cancellable, atUp, upDone, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>
UpCancelled ==
  /\ up = "queued" /\ cancellable /\ cancel /\ framing = "job" /\ job /\ body /\ up' = "cancelled"
  /\ UNCHANGED <<durable, volatile, framing, cancellable, atUp, upDone, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>
UpExpire ==
  /\ up = "done" /\ up' = "expired"
  /\ UNCHANGED <<durable, volatile, framing, cancellable, atUp, upDone, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 作业型接口：提交应答带句柄到达，与这一批的其余事实同一次提交写进发出记录。
RecvSubmitted ==
  /\ body /\ own /\ Open /\ framing = "job" /\ reply = "inflight"
  /\ job' = TRUE /\ reply' = "none"
  /\ UNCHANGED <<send, sealed, cancel, outcome, late, stale, body, own, collecting, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 同步接口：应答就是产出；上游做完了，这个活体开始收。
RecvSync ==
  /\ body /\ own /\ Open /\ framing = "sync" /\ reply = "inflight" /\ up \in {"done", "expired"}
  /\ collecting' = TRUE /\ reply' = "none"
  /\ UNCHANGED <<durable, body, own, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 同步接口的失败或停流：上游失败，或取消让传输停下。
RecvSyncEnd ==
  /\ body /\ own /\ Open /\ framing = "sync" /\ reply = "inflight" /\ up \in {"failed", "cancelled"}
  /\ reply' = "none"
  /\ Settle(IF up = "cancelled" THEN "interrupted" ELSE "failed:upstream")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 同步接口进行中取消：传输停流，上游的这次请求物理停下。
SyncStop ==
  /\ body /\ own /\ Open /\ framing = "sync" /\ reply = "inflight" /\ cancel /\ up = "queued"
  /\ up' = "cancelled"
  /\ UNCHANGED <<durable, volatile, framing, cancellable, atUp, upDone, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 同步接口的期限：请求还没答完而期限过了，传输停下等待，以失败收场；上游可能照样跑完。
SyncDeadline ==
  /\ ~Bug("no-deadline")
  /\ body /\ own /\ Open /\ framing = "sync" /\ reply = "inflight" /\ late /\ up = "queued"
  /\ reply' = "none"
  /\ Settle("failed:deadline")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

---------------------------------------------------------------------------
\* 续收：只读，凭句柄问上游。期限过了也照问：上游已有终局的照常取回，不丢掉。
Follow ==
  /\ body /\ Open /\ job /\ ~collecting
  /\ up \in {"done", "failed", "cancelled", "expired"}
  /\ CASE up = "done" -> collecting' = TRUE /\ UNCHANGED outcome
       [] up = "failed" -> Settle("failed:upstream")
       [] up = "cancelled" -> Settle("interrupted")
       [] up = "expired" -> Settle("failed:output")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 期限过了而上游还在跑：请上游取消（尽力），以失败收场。改坏 deadline-discards 回到不看上游就收场。
Deadline ==
  /\ ~Bug("no-deadline")
  /\ body /\ Open /\ job /\ ~collecting /\ late
  /\ (up = "queued" \/ Bug("deadline-discards"))
  /\ dropped' = (up = "done")
  /\ Settle("failed:deadline")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, sentStale, inputs, gaveUp>>

\* 迟到结算：期限收场之后宿主仍凭句柄跟上游；上游做完了，把产出存进媒体并持有，挂在这次调用上，结局不改。
\* 地址过期了就存不成。改坏 late-drops-handle：收场就丢下句柄，不再跟。
LateStore(p) ==
  /\ ~Bug("late-drops-handle") /\ ~gaveUp
  /\ body /\ outcome = "failed:deadline" /\ job /\ Fetchable /\ p \notin held
  /\ held' = held \cup {p}
  /\ UNCHANGED <<durable, volatile, upstream, inputs, crashes, dropped, sentStale, gaveUp>>

\* 跟到头：上游一直没有终局，或终局里没有产出，问过这一次之后不再跟。改坏 gives-up-unasked：到时间就停，不问这一次。
GiveUp ==
  /\ outcome = "failed:deadline" /\ job /\ ~gaveUp
  /\ (up # "done" \/ Bug("gives-up-unasked"))
  /\ gaveUp' = TRUE
  /\ UNCHANGED <<durable, volatile, upstream, held, inputs, crashes, dropped, sentStale>>

\* 存一份产出：媒体存下并持有，一步完成。地址过期了就存不成。
Store(p) ==
  /\ body /\ Open /\ collecting /\ Fetchable /\ p \notin held
  /\ held' = held \cup {p}
  /\ UNCHANGED <<durable, volatile, upstream, inputs, crashes, dropped, sentStale, gaveUp>>

\* 存成之后才把它写成块；作业型接口先把这一次的产出全部存完，再写块。改坏 seal-before-store：没存也写块。
Seal(p) ==
  /\ body /\ Open /\ collecting /\ p \notin sealed
  /\ (p \in held \/ (Bug("seal-before-store") /\ Fetchable))
  /\ (framing = "job" => (Products \subseteq held \/ Bug("seal-before-store")))
  /\ sealed' = sealed \cup {p}
  /\ UNCHANGED <<send, job, cancel, outcome, late, stale, volatile, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 媒体暂时存不下（含存的结果不知道）。作业型接口期限没过就放下这一次，退回续收；期限过了以期限失败收场，句柄留着给迟到结算；
\* 不请上游取消，它已经做完。同步接口以失败收场。已存下的都留着。
\* 改坏 unkept-fails：作业型接口也以失败收场，做完的产出丢掉。改坏 unkept-outlives-deadline：期限过了还退回续收。
Unkept ==
  /\ body /\ Open /\ collecting /\ Fetchable /\ ~(Products \subseteq held)
  /\ unkept' = TRUE
  /\ CASE framing = "sync" \/ Bug("unkept-fails") -> Settle("failed:output")
       [] framing = "job" /\ late /\ ~Bug("unkept-outlives-deadline") /\ ~Bug("unkept-fails") -> Settle("failed:deadline")
       [] OTHER -> collecting' = FALSE /\ UNCHANGED outcome
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 地址过期或媒体拒收：产出取不回，以失败收场；已存的仍被持有。
OutputLost ==
  /\ body /\ Open /\ collecting /\ up = "expired" /\ sealed # Products
  /\ Settle("failed:output")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 全部产出都已写成块才以完成收场；改坏 settle-early：有一份就收场。
SettleCompleted ==
  /\ body /\ Open /\ collecting
  /\ IF Bug("settle-early") THEN sealed # {} ELSE sealed = Products
  /\ Settle("completed")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 改坏 interrupt-on-request：作业已提交，取消一请求就以被中断收场，不等上游。
InterruptOnRequest ==
  /\ Bug("interrupt-on-request")
  /\ body /\ Open /\ job /\ cancel /\ ~collecting
  /\ Settle("interrupted")
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, body, own, reply, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

---------------------------------------------------------------------------
\* 环境：媒体里的一张输入图此刻变得读不到（被删、不再许读）。
Revoke(i) ==
  /\ i \in readable /\ readable' = readable \ {i}
  /\ UNCHANGED <<durable, volatile, upstream, held, read, sentWith, crashes, dropped, sentStale, gaveUp>>

\* 环境：取消（含 `Models` 的等待失效时的取消）随时可以到；时间会过去。
\* 上游作业的期限从发送点起走：发出之前它不会过。改坏 deadline-from-prepare：从准备起走，排队也吃掉它。
RequestCancel ==
  /\ Open /\ ~cancel /\ cancel' = TRUE
  /\ UNCHANGED <<send, job, sealed, outcome, late, stale, volatile, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>
TimePasses ==
  /\ ~late /\ (send = "maybe-sent" \/ Bug("deadline-from-prepare"))
  /\ late' = TRUE
  /\ UNCHANGED <<send, job, sealed, cancel, outcome, stale, volatile, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>
\* 发出前等待的上限从准备起走，随时会过。
WaitPasses ==
  /\ ~stale /\ stale' = TRUE
  /\ UNCHANGED <<send, job, sealed, cancel, outcome, late, volatile, upstream, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 活体丢了：内存里的全丢，线上那份提交应答也丢；上游照跑，媒体与耐久事实照旧。
Crash ==
  /\ body /\ crashes < MaxCrashes
  /\ body' = FALSE /\ own' = FALSE /\ collecting' = FALSE
  /\ reply' = IF reply = "inflight" THEN "lost" ELSE reply
  /\ crashes' = crashes + 1 /\ read' = {}
  /\ UNCHANGED <<durable, upstream, held, readable, sentWith, dropped, sentStale, gaveUp>>

(* 新的活体接手，只按耐久事实：
   没发出的照常推进；有句柄的接着续收；可能已发出而没有句柄的是发送未知，以 runtime 失败收场。
   改坏 resubmit-on-takeover：没有句柄就当它没发出，重新启动。
   改坏 lost-with-job：有句柄也记 runtime。 *)
Takeover ==
  /\ ~body
  /\ body' = TRUE /\ collecting' = FALSE
  /\ reply' = "none"
  /\ IF Open /\ send = "maybe-sent" /\ (~job \/ Bug("lost-with-job"))
     THEN IF Bug("resubmit-on-takeover") /\ ~job
          THEN own' = TRUE /\ UNCHANGED outcome /\ UNCHANGED up
          ELSE outcome' = "failed:runtime" /\ own' = FALSE /\ UNCHANGED up
     ELSE own' = FALSE /\ UNCHANGED <<outcome, up>>
  /\ UNCHANGED <<send, job, sealed, cancel, late, stale, framing, cancellable, atUp, upDone, subs, held, crashes, dropped, sentStale, inputs, gaveUp>>

\* 改坏 resubmit-on-takeover 的重交要能走到上游：把上一份作业忘掉，再收一次。
Resubmit ==
  /\ Bug("resubmit-on-takeover")
  /\ body /\ own /\ Open /\ send = "maybe-sent" /\ ~job /\ reply = "none" /\ up # "none"
  /\ subs' = subs + 1 /\ up' = "queued" /\ reply' = "inflight"
  /\ UNCHANGED <<durable, body, own, collecting, framing, cancellable, atUp, upDone, held, crashes, dropped, sentStale, inputs, gaveUp>>

Others ==
  \/ \E i \in Inputs : ReadInput(i) \/ Revoke(i)
  \/ \E u \in Uploads : Upload(u)
  \/ UploadFail \/ DeadlineDuringUpload
  \/ InputUnavailable \/ InputUnavailableLate
  \/ RecordSend \/ StaleBeforeSend \/ CancelBeforeSend \/ CancelAtFence \/ Start \/ SyncDeadline
  \/ UpDone \/ UpFail \/ UpCancelled \/ UpExpire \/ SyncStop
  \/ RecvSubmitted \/ RecvSync \/ RecvSyncEnd
  \/ Follow \/ Deadline \/ OutputLost \/ SettleCompleted \/ InterruptOnRequest
  \/ \E p \in Products : Store(p) \/ Seal(p) \/ LateStore(p)
  \/ GiveUp
  \/ RequestCancel \/ TimePasses \/ WaitPasses \/ Crash \/ Takeover \/ Resubmit

Next == (Others /\ UNCHANGED unkept) \/ Unkept

(* 公平性只给 Model 自己的步骤（含收场后的迟到结算）、宿主的接手、媒体收下与时间过去。
   上游完成不完成、失败、过期，取消来不来，崩不崩，输入图读不读得到，都没有公平性。
   媒体收下有弱公平：媒体终究可用，这是本模型的前提。暂时存不下没有公平性，也没有次数上限：它可以一直发生到期限。 *)
Spec ==
  /\ Init /\ [][Next]_vars
  /\ \A i \in Inputs : WF_vars(ReadInput(i) /\ UNCHANGED unkept)
  /\ \A u \in Uploads : WF_vars(Upload(u) /\ UNCHANGED unkept)
  /\ WF_vars(DeadlineDuringUpload /\ UNCHANGED unkept)
  /\ WF_vars(InputUnavailable /\ UNCHANGED unkept)
  /\ WF_vars(RecordSend /\ UNCHANGED unkept) /\ WF_vars(StaleBeforeSend /\ UNCHANGED unkept) /\ WF_vars(CancelBeforeSend /\ UNCHANGED unkept) /\ WF_vars(CancelAtFence /\ UNCHANGED unkept) /\ WF_vars(Start /\ UNCHANGED unkept)
  /\ WF_vars(SyncDeadline /\ UNCHANGED unkept)
  /\ WF_vars(RecvSubmitted /\ UNCHANGED unkept) /\ WF_vars(RecvSync /\ UNCHANGED unkept) /\ WF_vars(RecvSyncEnd /\ UNCHANGED unkept) /\ WF_vars(SyncStop /\ UNCHANGED unkept)
  /\ WF_vars(Follow /\ UNCHANGED unkept) /\ WF_vars(Deadline /\ UNCHANGED unkept) /\ WF_vars(OutputLost /\ UNCHANGED unkept) /\ WF_vars(SettleCompleted /\ UNCHANGED unkept)
  /\ \A p \in Products : WF_vars(Store(p) /\ UNCHANGED unkept) /\ WF_vars(Seal(p) /\ UNCHANGED unkept) /\ WF_vars(LateStore(p) /\ UNCHANGED unkept)
  /\ WF_vars(TimePasses /\ UNCHANGED unkept) /\ WF_vars(WaitPasses /\ UNCHANGED unkept) /\ WF_vars(Takeover /\ UNCHANGED unkept)

---------------------------------------------------------------------------
TypeOK ==
  /\ send \in {"not-sent", "maybe-sent"}
  /\ job \in BOOLEAN /\ cancel \in BOOLEAN /\ late \in BOOLEAN /\ dropped \in BOOLEAN
  /\ stale \in BOOLEAN /\ sentStale \in BOOLEAN /\ gaveUp \in BOOLEAN /\ unkept \in BOOLEAN
  /\ sealed \subseteq Products /\ held \subseteq Products
  /\ readable \subseteq Inputs /\ read \subseteq Inputs /\ sentWith \subseteq Inputs
  /\ atUp \subseteq Uploads /\ Uploads \subseteq Inputs
  /\ outcome \in {"none", "completed", "interrupted", "failed:upstream", "failed:output",
                  "failed:deadline", "failed:runtime", "failed:material", "failed:unsent"}
  /\ reply \in {"none", "inflight", "lost"}
  /\ up \in {"none", "queued", "done", "failed", "cancelled", "expired"}

\* I-1 上游收到的提交至多一次；发送未知的调用不再提交。
OneSubmission == subs <= 1
\* I-3 写成块的产出都已存下并被持有。
SealedAreHeld == sealed \subseteq held
\* I-3 完成的调用，每份产出都已写成块。
CompletedHasStoredProducts == outcome = "completed" => (sealed = Products /\ Products \subseteq held)
\* 上游没说完成，调用不以完成收场。
CompletedOnlyIfUpstreamDone == outcome = "completed" => upDone
\* I-2 有句柄的调用不以 runtime 失败收场：它总能续收。
RuntimeLostOnlyWithoutJob == outcome = "failed:runtime" => ~job
\* 被中断只在没有发出，或上游确认停下时成立。
InterruptedHonest == outcome = "interrupted" => (send = "not-sent" \/ up = "cancelled")
\* 期限收场时上游还没完成：上游已完成的作业不被期限丢掉。
DeadlineKeepsFinished == ~dropped
\* 作业型接口的产出只因地址过期而取不回：暂时存不下不算取不回。
JobOutputLostOnlyExpired == (outcome = "failed:output" /\ framing = "job") => up = "expired"
\* 句柄只在作业型接口上有。
JobOnlyForJobs == job => framing = "job"
\* 输入图读不到的调用没有发出过。
MaterialFailedUnsent == outcome = "failed:material" => (send = "not-sent" /\ subs = 0)
\* 上游收到的提交带着全部输入图。
SentWithAllInputs == subs > 0 => sentWith = Inputs
\* 要上传的媒体都在上游存放里之后才提交。
UploadedBeforeSubmit == subs > 0 => atUp = Uploads
\* 上游作业的期限从发送点起走：调用还没收场、也没发出时，它没有过。
DeadlineFromSend == (Open /\ send = "not-sent") => ~late
\* 过了最晚发出的时刻，就不再记发出。
SentFresh == ~sentStale
\* 以没有发出收场的调用确实没有发出，上游没有收到提交。
UnsentHonest == outcome = "failed:unsent" => (send = "not-sent" /\ subs = 0)

\* 结局定了就不变。
OutcomeStable == [][outcome # "none" => outcome' = outcome]_vars
\* 已写成块的不会被抹掉；被持有的不会被放掉。
SealedStable == [][sealed \subseteq sealed' /\ held \subseteq held']_vars

\* 进展：每次调用终究收场；上游永不答复、崩溃有限次时也成立。
Settles == <>(outcome # "none")

\* 期限收场后、不再跟之前，上游做完并计费的作业，产出终究被持有，除非上游的产出地址先过期了。
LateKept == (outcome = "failed:deadline" /\ job /\ up = "done" /\ ~gaveUp) ~> (Products \subseteq held \/ up = "expired")

\* 见证：这些「永远不会」应当被打破，证明对应的状态到得了。
NeverCompleted == outcome # "completed"
NeverCompletedSync == ~(outcome = "completed" /\ framing = "sync")
NeverCompletedAfterCrash == ~(outcome = "completed" /\ crashes > 0 /\ framing = "job")
NeverCompletedAfterCancel == ~(outcome = "completed" /\ cancel /\ job)
NeverInterruptedAfterSubmit == ~(outcome = "interrupted" /\ job)
NeverFailedOutput == outcome # "failed:output"
NeverFailedDeadline == outcome # "failed:deadline"
NeverFailedRuntime == outcome # "failed:runtime"
NeverPartlyHeldOnFailure == ~(outcome = "failed:output" /\ held # {})
NeverFailedMaterial == outcome # "failed:material"
NeverFailedUnsent == outcome # "failed:unsent"
NeverCompletedWithInputs == ~(outcome = "completed" /\ sentWith # {} /\ crashes > 0)
NeverCompletedAfterUploadCrash == ~(outcome = "completed" /\ crashes > 0 /\ Uploads # {})
NeverSettledUploadedUnsubmitted == ~(outcome # "none" /\ subs = 0 /\ atUp # {})
NeverCompletedAfterUnkept == ~(outcome = "completed" /\ unkept)
NeverDeadlineAfterUnkept == ~(outcome = "failed:deadline" /\ unkept /\ Products \subseteq held)
NeverHeldAfterDeadline == ~(outcome = "failed:deadline" /\ Products \subseteq held)
===========================================================================
