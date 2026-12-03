---- MODULE DrbMemberSubscriptions ----
(* The subscriptions to a member of one DRB that DRB writes for the sessions
   that asked to follow it. The DRB store owns the life and the intents. The
   notification store owns the subscriptions to the member's own source. One
   worker of the tenant hands DRB's work to the notification store in the order
   it was committed: a reconcile reads the DRB's state and then writes what
   should stand; a release hands "unsubscribe the members" before "the source
   is closed". The member lives on and reports its changes whatever the life
   of the DRB is. *)
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS Sessions, MaxEvents, MaxOps,
          UnsubOnRelease,  \* a release owes "unsubscribe the members" before the closing
          SleepDrops,      \* a reconcile writes no member subscription for a sleeping DRB
          Serial           \* the worker does one item at a time: nothing overtakes a reconcile's write

VARIABLES life, intent, work, held, snap, subs, events, emitted, owed, noticed, ops, bad

vars == <<life, intent, work, held, snap, subs, events, emitted, owed, noticed, ops, bad>>

Init ==
  /\ life = "awake" /\ intent = [s \in Sessions |-> FALSE]
  /\ work = <<>> /\ held = FALSE /\ snap = {} /\ subs = {}
  /\ events = {} /\ emitted = 0
  /\ owed = {} /\ noticed = {} /\ ops = 0
  /\ bad = FALSE

Following == {s \in Sessions : intent[s]}
(* What should stand in the notification store for the DRB as it is now. *)
Desired == IF life = "released" \/ (SleepDrops /\ life = "asleep") THEN {} ELSE Following

(* ---- DRB store: every commit owes the work that follows from it ---- *)
Subscribe(s) ==
  /\ ops < MaxOps /\ life # "released" /\ ~intent[s]
  /\ intent' = [intent EXCEPT ![s] = TRUE]
  /\ work' = Append(work, "reconcile") /\ ops' = ops + 1
  /\ UNCHANGED <<life, held, snap, subs, events, emitted, owed, noticed, bad>>

Unsubscribe(s) ==
  /\ ops < MaxOps /\ intent[s]
  /\ intent' = [intent EXCEPT ![s] = FALSE]
  /\ work' = Append(work, "reconcile") /\ ops' = ops + 1
  /\ UNCHANGED <<life, held, snap, subs, events, emitted, owed, noticed, bad>>

Turn(from, to) ==
  /\ ops < MaxOps /\ life = from
  /\ life' = to
  /\ work' = Append(work, "reconcile") /\ ops' = ops + 1
  /\ UNCHANGED <<intent, held, snap, subs, events, emitted, owed, noticed, bad>>

Release ==
  /\ life # "released"
  /\ life' = "released"
  /\ owed' = Following
  /\ intent' = [s \in Sessions |-> FALSE]
  /\ work' = IF UnsubOnRelease THEN work \o <<"unsub", "closed">>
                               ELSE work \o <<"closed", "reconcile">>
  /\ UNCHANGED <<held, snap, subs, events, emitted, noticed, ops, bad>>

(* ---- The worker ---- *)
Free == Serial => ~held

Read ==
  /\ work # <<>> /\ Head(work) = "reconcile" /\ ~held
  /\ held' = TRUE /\ snap' = Desired /\ work' = Tail(work)
  /\ UNCHANGED <<life, intent, subs, events, emitted, owed, noticed, ops, bad>>

Apply ==
  /\ held
  /\ subs' = snap /\ held' = FALSE /\ snap' = {}
  /\ UNCHANGED <<life, intent, work, events, emitted, owed, noticed, ops, bad>>

Unsub ==
  /\ work # <<>> /\ Head(work) = "unsub" /\ Free
  /\ subs' = {} /\ work' = Tail(work)
  /\ UNCHANGED <<life, intent, held, snap, events, emitted, owed, noticed, ops, bad>>

Closed ==
  /\ work # <<>> /\ Head(work) = "closed" /\ Free
  /\ noticed' = noticed \cup owed /\ work' = Tail(work)
  /\ UNCHANGED <<life, intent, held, snap, subs, events, emitted, owed, ops, bad>>

(* ---- The member's own source ---- *)
Emit ==
  /\ emitted < MaxEvents
  /\ emitted' = emitted + 1 /\ events' = events \cup {emitted + 1}
  /\ UNCHANGED <<life, intent, work, held, snap, subs, owed, noticed, ops, bad>>

Arrive(e) ==
  /\ e \in events
  /\ events' = events \ {e}
  /\ bad' = (bad \/ (subs \cap noticed # {}))
  /\ UNCHANGED <<life, intent, work, held, snap, subs, emitted, owed, noticed, ops>>

Next ==
  \/ Release \/ Read \/ Apply \/ Unsub \/ Closed \/ Emit
  \/ Turn("awake", "asleep") \/ Turn("asleep", "awake")
  \/ \E s \in Sessions : Subscribe(s) \/ Unsubscribe(s)
  \/ \E e \in 1..MaxEvents : Arrive(e)
  \/ ((life = "released" \/ ops = MaxOps) /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

(* ---- Properties ---- *)
Quiet == work = <<>> /\ ~held
(* DRB-19: with nothing in flight, what stands is the function of the intents and the life. *)
MaterialIsIntent == Quiet => subs = Desired
(* A sleeping or released DRB keeps no member subscription once its work is handed over. *)
NoneWhileAway == (Quiet /\ life # "awake") => subs = {}
(* After a session was told the DRB is released, no change of a member reaches it through the DRB. *)
NothingAfterNotice == ~bad
====
