------------------------------- MODULE Events -------------------------------
(***************************************************************************)
(* One event subscription of @omne-harness/mcp: what omne asks of an       *)
(* endpoint for one event type and one set of arguments. The peer has an   *)
(* ordered feed 1..upstream; it may forget its oldest events (`base`), it  *)
(* may hand an event over again, it may end the subscription. omne keeps   *)
(* the subscription, its position and the events it received durably; the  *)
(* stream and the step of a half-done write are volatile and go when the   *)
(* process is lost.                                                         *)
(*                                                                         *)
(* The tenant may withdraw the endpoint and give it back at any time. omne  *)
(* learns of it only where the gate judges the endpoint: that closes the   *)
(* connection, so the stream breaks before the end is written. An end the  *)
(* peer gives is written the same way: the storage may refuse it at first. *)
(* Several processes share the storage and one of them receives. While it   *)
(* has no stream open, another may remove the subscription and make a new   *)
(* one under the same key. The receiving process learns of a subscription   *)
(* made elsewhere only when it is touched here; a touch while the receiver  *)
(* runs starts no second one, so that receiver has to read the row again.   *)
(*                                                                         *)
(* The properties are I12, I13, I14 and I16 of the MCP SPEC. How an event  *)
(* reaches a model is not here: the consumer is a port.                    *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  MaxEvents,   \* events the peer produces
  Crashes,     \* process losses per behavior
  MaxSubs,     \* subscribers that may come
  Bugs         \* deliberate faults of a negative control; {} is the design

BugNames == {"cursor-first", "no-dedup", "silent-gap", "keep-stream", "reopen-withdrawn",
             "reopen-ended", "drop-ended", "end-any", "stop-on-gone"}
ASSUME Bugs \subseteq BugNames

VARIABLES
  upstream,    \* the peer's feed holds events 1..upstream
  base,        \* the peer can still replay events above base
  sub,         \* "none" | "receiving" | "waiting" | "terminated"
  subscribers, \* how many want this subscription
  start,       \* the position the subscription began at
  cursor,      \* durable position: every event up to it was dealt with
  copies,      \* durable: how many times each event was stored
  pending,     \* durable: stored events not yet taken by the consumer
  gaps,        \* durable: events omne recorded as skipped
  consumer,    \* what the consumer took, deduplicated by event id
  stream,      \* volatile: "closed" | "open"
  half,        \* volatile: an event whose position was written before the event (bug only)
  reported,    \* reports handed to the consumer
  crashes,
  usable,      \* the tenant holds the endpoint and it is enabled
  withdrawn,   \* volatile: the gate judged it withdrawn while this subscription was received
  owed,        \* volatile: the peer ended what is received and the storage has not taken it yet
  receiver,    \* volatile: the receiving process runs a receiver for this key
  mine,        \* volatile: the registration the receiver read last is the one that stands now
  attended,    \* ghost: what stands was made here or touched here since it was made
  ruled        \* ghost: the peer or the gate ended the registration that stands now

vars == <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps, consumer,
          stream, half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

Ids == 1..MaxEvents

Init ==
  /\ upstream = 0 /\ base = 0 /\ sub = "none" /\ subscribers = 0 /\ start = 0 /\ cursor = 0
  /\ copies = [i \in Ids |-> 0] /\ pending = {} /\ gaps = {} /\ consumer = {}
  /\ stream = "closed" /\ half = 0 /\ reported = {} /\ crashes = 0
  /\ usable = TRUE /\ withdrawn = FALSE /\ owed = FALSE
  /\ receiver = FALSE /\ mine = FALSE /\ attended = FALSE /\ ruled = FALSE

Produce ==
  /\ upstream < MaxEvents /\ upstream' = upstream + 1
  /\ UNCHANGED <<base, sub, subscribers, start, cursor, copies, pending, gaps, consumer,
                 stream, half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

\* The peer forgets its oldest events.
Forget ==
  /\ base < upstream /\ base' \in (base + 1)..upstream
  /\ UNCHANGED <<upstream, sub, subscribers, start, cursor, copies, pending, gaps, consumer,
                 stream, half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

\* A subscriber comes here. The first one makes the subscription; it starts from now, and a new
\* receiver starts with it.
Subscribe ==
  /\ subscribers < MaxSubs /\ subscribers' = subscribers + 1
  /\ IF sub = "none"
     THEN /\ sub' = "receiving" /\ start' = upstream /\ cursor' = upstream /\ ruled' = FALSE
          /\ receiver' = TRUE /\ mine' = TRUE /\ attended' = TRUE
          /\ owed' = FALSE /\ withdrawn' = FALSE
     ELSE UNCHANGED <<sub, start, cursor, ruled, receiver, mine, attended, owed, withdrawn>>
  /\ UNCHANGED <<upstream, base, copies, pending, gaps, consumer, stream, half, reported,
                 crashes, usable>>

\* A subscriber comes in another process, which receives nothing and tells nobody.
SubscribeElsewhere ==
  /\ sub = "none" /\ MaxSubs > 0 /\ subscribers' = 1
  /\ sub' = "receiving" /\ start' = upstream /\ cursor' = upstream
  /\ ruled' = FALSE /\ mine' = FALSE /\ attended' = FALSE
  /\ UNCHANGED <<upstream, base, copies, pending, gaps, consumer, stream, half, reported,
                 crashes, usable, withdrawn, owed, receiver>>

\* The last subscriber goes: the stream closes and the subscription is removed.
Unsubscribe ==
  /\ subscribers > 0 /\ subscribers' = subscribers - 1
  /\ IF subscribers = 1
     THEN /\ sub' = "none" /\ pending' = {} /\ half' = 0 /\ withdrawn' = FALSE
          /\ owed' = FALSE /\ receiver' = FALSE /\ mine' = FALSE /\ attended' = FALSE
          /\ stream' = IF "keep-stream" \in Bugs THEN stream ELSE "closed"
     ELSE UNCHANGED <<sub, pending, half, stream, withdrawn, owed, receiver, mine, attended>>
  /\ UNCHANGED <<upstream, base, start, cursor, copies, gaps, consumer, reported, crashes,
                 usable, ruled>>

\* The last subscriber goes in another process, while no stream is open here: a receiver that
\* rests, or owes an end, goes on with a registration that is gone.
UnsubscribeElsewhere ==
  /\ subscribers = 1 /\ stream = "closed" /\ half = 0
  /\ subscribers' = 0 /\ sub' = "none" /\ pending' = {} /\ mine' = FALSE /\ attended' = FALSE
  /\ UNCHANGED <<upstream, base, start, cursor, copies, gaps, consumer, stream, half, reported,
                 crashes, usable, withdrawn, owed, receiver, ruled>>

\* The subscription is looked at in the receiving process: a receiver starts if none runs.
Touch ==
  /\ sub \in {"receiving", "waiting"} /\ attended' = TRUE
  /\ IF receiver THEN UNCHANGED <<receiver, mine, withdrawn>>
     ELSE receiver' = TRUE /\ mine' = TRUE /\ withdrawn' = FALSE
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, stream, half, reported, crashes, usable, owed, ruled>>

\* The receiver reads the row again and finds another registration: it takes that one up. What
\* the gate judged of the one before is not of this one.
Reread ==
  /\ receiver /\ ~mine /\ ~owed /\ sub \in {"receiving", "waiting"}
  /\ mine' = TRUE /\ withdrawn' = FALSE
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, stream, half, reported, crashes, usable, owed, receiver, attended,
                 ruled>>

\* The receiver reads that there is nothing to receive, and stops. A touch that came since it
\* began to read makes it read once more, so the reading and the stop are one step.
Leave ==
  /\ receiver /\ ~owed /\ sub \in {"none", "terminated"}
  /\ receiver' = FALSE /\ mine' = FALSE /\ withdrawn' = FALSE
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, stream, half, reported, crashes, usable, owed, attended, ruled>>

\* The stream opens with the stored position. A position the peer cannot serve is a gap:
\* the skipped events are recorded and reported in the commit that moves the position.
Open ==
  /\ sub = "receiving" /\ stream = "closed" /\ half = 0 /\ usable /\ receiver /\ mine
  /\ "reopen-withdrawn" \in Bugs \/ ~withdrawn
  /\ "reopen-ended" \in Bugs \/ ~owed
  /\ stream' = "open"
  /\ IF cursor < base
     THEN /\ cursor' = base
          /\ IF "silent-gap" \in Bugs
             THEN UNCHANGED <<gaps, reported>>
             ELSE /\ gaps' = gaps \cup ((cursor + 1)..base)
                  /\ reported' = reported \cup {"gap"}
     ELSE UNCHANGED <<cursor, gaps, reported>>
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, copies, pending, consumer, half,
                 crashes, usable, withdrawn, owed, receiver, mine, attended, ruled>>

\* The next event arrives. Storing it and moving the position are one commit.
Receive ==
  /\ sub = "receiving" /\ stream = "open" /\ half = 0 /\ usable
  /\ cursor < upstream /\ cursor >= base
  /\ LET id == cursor + 1 IN
     IF "cursor-first" \in Bugs
     THEN /\ cursor' = id /\ half' = id /\ UNCHANGED <<copies, pending>>
     ELSE /\ cursor' = id /\ copies' = [copies EXCEPT ![id] = @ + 1]
          /\ pending' = pending \cup {id} /\ UNCHANGED half
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, gaps, consumer, stream, reported,
                 crashes, usable, withdrawn, owed, receiver, mine, attended, ruled>>

\* The second half of the faulty write.
StoreLate ==
  /\ half # 0
  /\ copies' = [copies EXCEPT ![half] = @ + 1] /\ pending' = pending \cup {half}
  /\ half' = 0
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, gaps, consumer, stream,
                 reported, crashes, usable, withdrawn, owed, receiver, mine, attended, ruled>>

\* The peer hands over an event it already handed over. It is stored once.
Again ==
  /\ sub = "receiving" /\ stream = "open" /\ half = 0
  /\ \E id \in (start + 1)..cursor :
       /\ copies[id] > 0
       /\ IF "no-dedup" \in Bugs
          THEN copies' = [copies EXCEPT ![id] = @ + 1] /\ pending' = pending \cup {id}
          ELSE UNCHANGED <<copies, pending>>
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, gaps, consumer, stream,
                 half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

\* The consumer takes a stored event; it tells events apart by their id.
Deliver ==
  /\ \E id \in pending :
       /\ consumer' = consumer \cup {id}
       /\ pending' \in {pending, pending \ {id}}   \* the mark may be lost with the process
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, gaps, stream, half,
                 reported, crashes, usable, withdrawn, owed, receiver, mine, attended, ruled>>

Break ==
  /\ stream = "open" /\ stream' = "closed"
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

ConnectionLost ==
  /\ sub = "receiving" /\ sub' = "waiting" /\ stream' = "closed"
  /\ UNCHANGED <<upstream, base, subscribers, start, cursor, copies, pending, gaps, consumer,
                 half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

ConnectionBack ==
  /\ sub = "waiting" /\ sub' = "receiving"
  /\ UNCHANGED <<upstream, base, subscribers, start, cursor, copies, pending, gaps, consumer,
                 stream, half, reported, crashes, usable, withdrawn, owed,
                 receiver, mine, attended, ruled>>

\* The peer ends the subscription. It is a ruling: omne does not subscribe again by itself.
Terminate ==
  /\ sub = "receiving" /\ receiver /\ mine /\ ~owed
  /\ stream' = "closed" /\ owed' = TRUE /\ ruled' = TRUE
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, half, reported, crashes, usable, withdrawn, receiver, mine,
                 attended>>

\* The storage takes the end the peer gave, now or after it refused it some times. It judges in
\* the same commit whether the registration the end names still stands; of one that is gone
\* nothing is written, and the receiver reads the row again. Three faults: not to write it
\* again, to end whatever stands, and to stop where the registration is gone.
EndOwed ==
  /\ "drop-ended" \notin Bugs
  /\ owed /\ owed' = FALSE
  /\ IF mine \/ ("end-any" \in Bugs /\ sub # "none")
     THEN /\ sub' = "terminated" /\ stream' = "closed" /\ withdrawn' = FALSE
          /\ receiver' = FALSE /\ mine' = FALSE /\ attended' = FALSE
          /\ reported' = reported \cup {"terminated"}
     ELSE /\ receiver' = ("stop-on-gone" \notin Bugs)
          /\ UNCHANGED <<sub, stream, withdrawn, reported, mine, attended>>
  /\ UNCHANGED <<upstream, base, subscribers, start, cursor, copies, pending, gaps, consumer,
                 half, crashes, usable, ruled>>

\* The tenant withdraws the endpoint, or gives it back. Nobody is told by that alone.
Toggle ==
  /\ usable' = ~usable
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, stream, half, reported, crashes, withdrawn, owed,
                 receiver, mine, attended, ruled>>

\* The gate judges a withdrawn endpoint: before an event is kept, before the stream opens
\* again, or for anyone who asks. The connection closes and the receiver is told why.
Judge ==
  /\ ~usable /\ sub \in {"receiving", "waiting"} /\ receiver
  /\ stream' = "closed" /\ withdrawn' = TRUE
  /\ ruled' = (ruled \/ mine)
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, half, reported, crashes, usable, owed, receiver, mine, attended>>

\* The end is written after the stream is gone. The faulty receiver asks the endpoint anew
\* instead, and ends only when it is still withdrawn.
EndWithdrawn ==
  /\ withdrawn /\ mine /\ ("reopen-withdrawn" \in Bugs => ~usable)
  /\ sub' = "terminated" /\ stream' = "closed" /\ withdrawn' = FALSE /\ owed' = FALSE
  /\ receiver' = FALSE /\ mine' = FALSE /\ attended' = FALSE
  /\ reported' = reported \cup {"terminated"}
  /\ UNCHANGED <<upstream, base, subscribers, start, cursor, copies, pending, gaps, consumer,
                 half, crashes, usable, ruled>>

Crash ==
  /\ crashes < Crashes /\ crashes' = crashes + 1
  /\ stream' = IF "keep-stream" \in Bugs THEN stream ELSE "closed"
  /\ half' = 0 /\ withdrawn' = FALSE /\ owed' = FALSE
  /\ receiver' = FALSE /\ mine' = FALSE /\ attended' = FALSE
  /\ UNCHANGED <<upstream, base, sub, subscribers, start, cursor, copies, pending, gaps,
                 consumer, reported, usable, ruled>>

Next == Produce \/ Forget \/ Subscribe \/ Unsubscribe \/ Open \/ Receive \/ StoreLate \/ Again
        \/ Deliver \/ Break \/ ConnectionLost \/ ConnectionBack \/ Terminate \/ Crash
        \/ Toggle \/ Judge \/ EndWithdrawn \/ EndOwed \/ UnsubscribeElsewhere
        \/ SubscribeElsewhere \/ Touch \/ Reread \/ Leave

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(EndWithdrawn) /\ WF_vars(EndOwed)
            /\ WF_vars(Reread \/ Leave)

TypeOK ==
  /\ sub \in {"none", "receiving", "waiting", "terminated"}
  /\ usable \in BOOLEAN /\ withdrawn \in BOOLEAN 
  /\ owed \in BOOLEAN /\ receiver \in BOOLEAN /\ mine \in BOOLEAN
  /\ attended \in BOOLEAN /\ ruled \in BOOLEAN
  /\ stream \in {"closed", "open"} /\ cursor \in 0..MaxEvents /\ subscribers \in 0..MaxSubs

\* I12 and I14: an event the position has passed is stored or recorded as a gap. A write
\* in two halves is allowed to be in between only while it is on its way.
I12_NothingLostSilently ==
  sub # "none" => \A id \in (start + 1)..cursor : copies[id] > 0 \/ id \in gaps \/ id = half
I14_GapIsReported == gaps # {} => "gap" \in reported
\* I13: one event id is stored at most once in a subscription.
I13_StoredOnce == \A id \in Ids : copies[id] <= 1
\* I16: no subscriber, no subscription and no stream.
I16_NoSubscriberNoStream == subscribers = 0 => (sub = "none" /\ stream = "closed")
P_StreamOnlyWhenReceiving == stream = "open" => sub = "receiving"
\* Judged withdrawn, a subscription takes nothing more, also when the endpoint is back by
\* then; what it goes to is terminated, unless its process or its last subscriber goes first.
P_WithdrawnTakesNoMore == withdrawn => stream = "closed"
P_WithdrawnIsTerminated ==
  [][withdrawn /\ mine /\ ~withdrawn' =>
       sub' \in {"terminated", "none"} \/ crashes' # crashes]_vars
\* Under weak fairness of the write, it does go.
P_WithdrawnEnds == withdrawn ~> ~withdrawn
\* The same for an end the peer gave: nothing more is asked of the peer, and it is recorded.
P_EndedTakesNoMore == owed => stream = "closed"
P_EndedIsTerminated ==
  [][owed /\ mine /\ ~owed' => sub' \in {"terminated", "none"} \/ crashes' # crashes]_vars
P_EndedIsRecorded == owed ~> ~owed
\* What is terminated was ended itself: an end that came late does not fall on another.
P_OnlyRuledIsTerminated == sub = "terminated" => ruled
\* What stands and was made or touched here has a receiver here, until it is terminated or gone;
\* and a receiver left with one that is gone takes up the one that stands, or stops.
P_AttendedIsReceived == attended => receiver
P_NewIsTakenUp == (receiver /\ ~mine) ~> (mine \/ ~receiver)
P_ConsumerTookStored == \A id \in consumer : copies[id] > 0
P_TerminatedIsReported == sub = "terminated" => "terminated" \in reported
\* The position only moves forward while the subscription lives.
P_PositionForward == [][sub' = sub => cursor' >= cursor]_vars
=============================================================================
