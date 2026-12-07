---- MODULE DrbRelease ----
(* One DRB, a few sessions. Use, subscription, change delivery, calls made
   through the DRB, and a release that must be confirmed against the impact
   the person saw. Delete is release plus removal and is checked the same way.
   Switches select deliberately broken variants. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Sessions, MaxChanges, MaxCalls,
          BasisCheck,      \* commit re-checks the impact the person confirmed
          NoticeTo,        \* "subs": notice subscribers at commit; "uses": notice users
          ClearOnRelease,  \* commit drops undelivered ordinary deliveries
          ArchiveCancels,  \* archiving a session ends its use and subscriptions
          SubOpenGuard,    \* subscribing needs an open DRB
          SubUseGuard,     \* subscribing needs current use
          CallGuard        \* calls through the DRB need an open DRB

VARIABLES life, uses, subs, archived, queue, notices, inflight, changes, calls,
          confirm, subsAtCommit, bad

vars == <<life, uses, subs, archived, queue, notices, inflight, changes, calls,
          confirm, subsAtCommit, bad>>

Release == [kind |-> "release", n |-> 0]
Ordinary == [kind : {"change"}, n : 1..MaxChanges]
Items == Ordinary \cup {Release}
Impact == [uses |-> uses, subs |-> subs, inflight |-> inflight]

Init ==
  /\ life = "open"
  /\ uses = {} /\ subs = {} /\ archived = {}
  /\ queue = [s \in Sessions |-> {}]
  /\ notices = [s \in Sessions |-> 0]
  /\ inflight = 0 /\ changes = 0 /\ calls = 0
  /\ confirm = [state |-> "none", basis |-> Impact]
  /\ subsAtCommit = {}
  /\ bad = [ordinaryAfterRelease |-> FALSE, callAfterRelease |-> FALSE,
            staleBasis |-> FALSE, toArchived |-> FALSE]

DropOrdinary(q) == {i \in q : i = Release}

Use(s) ==
  /\ life = "open" /\ s \notin archived /\ s \notin uses
  /\ uses' = uses \cup {s}
  /\ UNCHANGED <<life, subs, archived, queue, notices, inflight, changes, calls,
                 confirm, subsAtCommit, bad>>

StopUse(s) ==
  /\ s \in uses
  /\ uses' = uses \ {s}
  /\ subs' = subs \ {s}
  /\ queue' = [queue EXCEPT ![s] = DropOrdinary(@)]
  /\ UNCHANGED <<life, archived, notices, inflight, changes, calls, confirm,
                 subsAtCommit, bad>>

Subscribe(s) ==
  /\ s \notin subs /\ s \notin archived
  /\ SubOpenGuard => life = "open"
  /\ SubUseGuard => s \in uses
  /\ subs' = subs \cup {s}
  /\ UNCHANGED <<life, uses, archived, queue, notices, inflight, changes, calls,
                 confirm, subsAtCommit, bad>>

Unsubscribe(s) ==
  /\ s \in subs
  /\ subs' = subs \ {s}
  /\ queue' = [queue EXCEPT ![s] = DropOrdinary(@)]
  /\ UNCHANGED <<life, uses, archived, notices, inflight, changes, calls, confirm,
                 subsAtCommit, bad>>

Archive(s) ==
  /\ s \notin archived
  /\ archived' = archived \cup {s}
  /\ IF ArchiveCancels
       THEN /\ uses' = uses \ {s} /\ subs' = subs \ {s}
            /\ queue' = [queue EXCEPT ![s] = DropOrdinary(@)]
       ELSE UNCHANGED <<uses, subs, queue>>
  /\ UNCHANGED <<life, notices, inflight, changes, calls, confirm, subsAtCommit, bad>>

(* A member's change is sensed and handed to every current subscriber. *)
Change ==
  /\ life = "open" /\ changes < MaxChanges
  /\ changes' = changes + 1
  /\ queue' = [s \in Sessions |->
                 IF s \in subs THEN queue[s] \cup {[kind |-> "change", n |-> changes + 1]}
                 ELSE queue[s]]
  /\ UNCHANGED <<life, uses, subs, archived, notices, inflight, calls, confirm,
                 subsAtCommit, bad>>

Deliver(s) ==
  /\ \E i \in queue[s] :
       /\ queue' = [queue EXCEPT ![s] = @ \ {i}]
       /\ IF i = Release
            THEN notices' = [notices EXCEPT ![s] = @ + 1] /\ UNCHANGED bad
            ELSE /\ UNCHANGED notices
                 /\ bad' = [bad EXCEPT !.ordinaryAfterRelease = @ \/ life # "open",
                                       !.toArchived = @ \/ s \in archived]
  /\ UNCHANGED <<life, uses, subs, archived, inflight, changes, calls, confirm,
                 subsAtCommit>>

(* A call through one of the DRB's operations is accepted, and later settles
   at Tool. Its result goes to the session that made it, not through the DRB. *)
CallStart ==
  /\ calls < MaxCalls
  /\ calls' = calls + 1
  /\ inflight' = inflight + 1
  /\ bad' = [bad EXCEPT !.callAfterRelease = @ \/ life # "open"]
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, changes, confirm,
                 subsAtCommit>>
CallStartGuarded == life = "open" /\ CallStart

CallEnd ==
  /\ inflight > 0
  /\ inflight' = inflight - 1
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, changes, calls, confirm,
                 subsAtCommit, bad>>

(* Someone asks to release: the impact is shown; a person confirms what was shown. *)
Ask ==
  /\ life = "open" /\ confirm.state = "none"
  /\ confirm' = [state |-> "asked", basis |-> Impact]
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, inflight, changes, calls,
                 subsAtCommit, bad>>

Answer ==
  /\ confirm.state = "asked"
  /\ \E yes \in BOOLEAN :
       confirm' = IF yes THEN [confirm EXCEPT !.state = "confirmed"]
                  ELSE [state |-> "none", basis |-> confirm.basis]
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, inflight, changes, calls,
                 subsAtCommit, bad>>

(* The impact changed after the person looked: the request is declined. *)
Decline ==
  /\ BasisCheck /\ life = "open"
  /\ confirm.state = "confirmed" /\ confirm.basis # Impact
  /\ confirm' = [state |-> "none", basis |-> confirm.basis]
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, inflight, changes, calls,
                 subsAtCommit, bad>>

Targets == IF NoticeTo = "subs" THEN subs ELSE uses

Commit(next) ==
  /\ life = "open" /\ confirm.state = "confirmed"
  /\ BasisCheck => confirm.basis = Impact
  /\ life' = next
  /\ subsAtCommit' = subs
  /\ queue' = [s \in Sessions |->
                 (IF ClearOnRelease THEN {} ELSE queue[s])
                 \cup (IF s \in Targets THEN {Release} ELSE {})]
  /\ subs' = {}
  /\ confirm' = [state |-> "none", basis |-> confirm.basis]
  /\ bad' = [bad EXCEPT !.staleBasis = @ \/ confirm.basis # Impact]
  /\ UNCHANGED <<uses, archived, notices, inflight, changes, calls>>

DeleteReleased ==
  /\ life = "released" /\ confirm.state = "confirmed"
  /\ BasisCheck => confirm.basis = Impact
  /\ life' = "deleted"
  /\ confirm' = [state |-> "none", basis |-> confirm.basis]
  /\ bad' = [bad EXCEPT !.staleBasis = @ \/ confirm.basis # Impact]
  /\ UNCHANGED <<uses, subs, archived, queue, notices, inflight, changes, calls,
                 subsAtCommit>>

AskReleased ==
  /\ life = "released" /\ confirm.state = "none"
  /\ confirm' = [state |-> "asked", basis |-> Impact]
  /\ UNCHANGED <<life, uses, subs, archived, queue, notices, inflight, changes, calls,
                 subsAtCommit, bad>>

Next ==
  \/ \E s \in Sessions : Use(s) \/ StopUse(s) \/ Subscribe(s) \/ Unsubscribe(s)
                         \/ Archive(s) \/ Deliver(s)
  \/ Change \/ (IF CallGuard THEN CallStartGuarded ELSE CallStart) \/ CallEnd
  \/ Ask \/ AskReleased \/ Answer \/ Decline
  \/ Commit("released") \/ Commit("deleted") \/ DeleteReleased

Spec == Init /\ [][Next]_vars

(* ---- Properties ---- *)
TypeOK ==
  /\ life \in {"open", "released", "deleted"}
  /\ uses \subseteq Sessions /\ subs \subseteq Sessions /\ archived \subseteq Sessions
  /\ \A s \in Sessions : queue[s] \subseteq Items /\ notices[s] \in 0..1

NoOrdinaryAfterRelease == ~bad.ordinaryAfterRelease
NoCallAfterRelease == ~bad.callAfterRelease
ConfirmedImpactHolds == ~bad.staleBasis
NoDeliveryToArchived == ~bad.toArchived
NoSubscriptionsAfterRelease == life # "open" => subs = {}
SubscriptionNeedsUse == subs \subseteq uses
NoticeOnce == \A s \in Sessions : notices[s] <= 1
(* Exactly the sessions subscribed at the moment of release get one notice. *)
NoticeToSubscribersAtCommit ==
  \A s \in Sessions :
    notices[s] + (IF Release \in queue[s] THEN 1 ELSE 0)
      = IF life # "open" /\ s \in subsAtCommit THEN 1 ELSE 0
====
