---- MODULE DrbReleaseSeam ----
(* The release seam across two owners. The DRB store owns the life and emits
   member changes only while open. The notification store owns subscriptions
   and deliveries. They talk through two asynchronous channels from the DRB:
   change events and one release obligation. A subscription is admitted by
   reading the DRB's life, then written in the notification store; the write
   checks the notification store's own record of closed sources. *)
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS Sessions, MaxChanges,
          AdmissionCheck,  \* admitting a subscription reads that the DRB is open
          PostWriteCheck   \* writing a subscription checks the source is not closed here

VARIABLES life, changes, events, obligation, closed, admitted, subs, queue,
          notices, owed, bad

vars == <<life, changes, events, obligation, closed, admitted, subs, queue,
          notices, owed, bad>>

Notice == 0                  \* change ids are 1..MaxChanges; 0 is the release notice

Init ==
  /\ life = "open" /\ changes = 0
  /\ events = {} /\ obligation = FALSE /\ closed = FALSE
  /\ admitted = {} /\ subs = {}
  /\ queue = [s \in Sessions |-> <<>>]
  /\ notices = [s \in Sessions |-> 0]
  /\ owed = [s \in Sessions |-> FALSE]
  /\ bad = [admittedAfterRelease |-> FALSE, afterNotice |-> FALSE,
            emittedAfterRelease |-> FALSE]

DropOrdinary(q) == SelectSeq(q, LAMBDA i : i = Notice)

(* ---- DRB store ---- *)
Change ==
  /\ life = "open" /\ changes < MaxChanges
  /\ changes' = changes + 1
  /\ events' = events \cup {changes + 1}
  /\ UNCHANGED <<life, obligation, closed, admitted, subs, queue, notices, owed, bad>>

Commit ==
  /\ life = "open"
  /\ life' = "released" /\ obligation' = TRUE
  /\ UNCHANGED <<changes, events, closed, admitted, subs, queue, notices, owed, bad>>

(* ---- Subscription: admission reads the DRB, the write is local ---- *)
Admit(s) ==
  /\ s \notin admitted /\ s \notin subs
  /\ AdmissionCheck => life = "open"
  /\ admitted' = admitted \cup {s}
  /\ bad' = [bad EXCEPT !.admittedAfterRelease = @ \/ life # "open"]
  /\ UNCHANGED <<life, changes, events, obligation, closed, subs, queue, notices, owed>>

Write(s) ==
  /\ s \in admitted
  /\ admitted' = admitted \ {s}
  /\ IF PostWriteCheck /\ closed
       THEN \* raced with the release: close it at once and owe one notice
            /\ subs' = subs
            /\ queue' = IF owed[s] THEN queue
                        ELSE [queue EXCEPT ![s] = Append(DropOrdinary(@), Notice)]
            /\ owed' = [owed EXCEPT ![s] = TRUE]
       ELSE /\ subs' = subs \cup {s}
            /\ UNCHANGED <<queue, owed>>
  /\ UNCHANGED <<life, changes, events, obligation, closed, notices, bad>>

Unsubscribe(s) ==
  /\ s \in subs
  /\ subs' = subs \ {s}
  /\ queue' = [queue EXCEPT ![s] = DropOrdinary(@)]
  /\ UNCHANGED <<life, changes, events, obligation, closed, admitted, notices, owed, bad>>

(* ---- Notification store ---- *)
Arrive(c) ==
  /\ c \in events
  /\ events' = events \ {c}
  /\ queue' = [s \in Sessions |-> IF s \in subs THEN Append(queue[s], c) ELSE queue[s]]
  /\ UNCHANGED <<life, changes, obligation, closed, admitted, subs, notices, owed, bad>>

Close ==
  /\ obligation
  /\ obligation' = FALSE /\ closed' = TRUE
  /\ queue' = [s \in Sessions |->
                 IF s \in subs /\ ~owed[s] THEN Append(DropOrdinary(queue[s]), Notice)
                 ELSE queue[s]]
  /\ owed' = [s \in Sessions |-> owed[s] \/ s \in subs]
  /\ subs' = {}
  /\ UNCHANGED <<life, changes, events, admitted, notices, bad>>

Deliver(s) ==
  /\ Len(queue[s]) > 0
  /\ LET i == Head(queue[s]) IN
       /\ queue' = [queue EXCEPT ![s] = Tail(@)]
       /\ IF i = Notice
            THEN /\ notices' = [notices EXCEPT ![s] = @ + 1] /\ UNCHANGED bad
            ELSE /\ UNCHANGED notices
                 /\ bad' = [bad EXCEPT !.afterNotice = @ \/ notices[s] > 0]
  /\ UNCHANGED <<life, changes, events, obligation, closed, admitted, subs, owed>>

Next ==
  \/ Change \/ Commit \/ Close
  \/ \E c \in 1..MaxChanges : Arrive(c)
  \/ \E s \in Sessions : Admit(s) \/ Write(s) \/ Unsubscribe(s) \/ Deliver(s)

Spec == Init /\ [][Next]_vars

(* ---- Properties ---- *)
Quiescent == ~obligation /\ admitted = {} /\ events = {}
NoAdmissionAfterRelease == ~bad.admittedAfterRelease
NoticeIsLast == ~bad.afterNotice
NoticeOnce == \A s \in Sessions : notices[s] + Len(SelectSeq(queue[s], LAMBDA i : i = Notice)) <= 1
(* Every session whose subscription the release ended is owed exactly one notice,
   and nobody else gets one. *)
NoticeExactlyToOwed ==
  \A s \in Sessions :
    notices[s] + Len(SelectSeq(queue[s], LAMBDA i : i = Notice)) = IF owed[s] THEN 1 ELSE 0
(* Once the release has been processed and nothing is in flight, no subscription lingers. *)
NoLingering == (closed /\ Quiescent) => subs = {}
====
