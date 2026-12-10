---------------------------- MODULE RefreshAcross ----------------------------
(***************************************************************************)
(* One OAuth grant used by several processes over one store. Each process  *)
(* keeps its own "one refresh on its way", so two processes may send the   *)
(* same refresh token at one moment. The authorization server replaces the *)
(* refresh token at every successful refresh and refuses the one it has    *)
(* replaced. The steps of one refresh are the reads and writes of          *)
(* `mcp-authorization/src/use.ts`, one store access each: the facts, the   *)
(* refresh material, the request, then either keeping the tokens and       *)
(* writing the facts, or looking at the material again and asking for a    *)
(* new connection.                                                         *)
(*                                                                         *)
(* The access token is left out: the properties are about the grant asking *)
(* for a new connection and about the refresh material it holds.           *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Procs,      \* the processes that use the grant
  MaxRounds,  \* refreshes one process may begin
  Bugs        \* deliberate faults of a negative control; {} is the design

BugNames == {"reconnect-unchecked", "no-take-back", "take-back-any-ask"}
ASSUME Bugs \subseteq BugNames

VARIABLES
  asRefresh,   \* the refresh token the authorization server accepts now (a counter)
  revoked,     \* TRUE: the authorization server refuses this grant from now on
  lost,        \* TRUE once a refresh had no answer
  heldRefresh, \* the refresh token the store holds
  state,       \* the facts: "valid" | "reconnect"
  rev,         \* the facts: their revision; a write names the revision it read
  wanted,      \* the facts: the scopes a new connection is asked for with (a counter)
  asked,       \* TRUE once a new connection was asked for with more scopes
  unchecked,   \* TRUE once a new connection was asked for after material that had been replaced was refused
  pc,          \* per process: where its refresh is
  base,        \* per process: the revision of the facts it read
  baseWanted,  \* per process: the scopes those facts wanted
  sent,        \* per process: the refresh token it sent
  got,         \* per process: the refresh token it was issued
  seen,        \* per process: the revision it saw after its write of the facts lost
  rounds       \* per process: refreshes begun

vars == <<asRefresh, revoked, lost, heldRefresh, state, rev, wanted, asked, unchecked,
          pc, base, baseWanted, sent, got, seen, rounds>>

Steps == {"idle", "facts", "sent", "keep", "write", "look", "settle", "refused", "ask"}

Init ==
  /\ asRefresh = 1 /\ revoked = FALSE /\ lost = FALSE
  /\ heldRefresh = 1 /\ state = "valid" /\ rev = 1 /\ wanted = 0
  /\ asked = FALSE /\ unchecked = FALSE
  /\ pc = [p \in Procs |-> "idle"] /\ base = [p \in Procs |-> 0]
  /\ baseWanted = [p \in Procs |-> 0] /\ sent = [p \in Procs |-> 0]
  /\ got = [p \in Procs |-> 0] /\ seen = [p \in Procs |-> 0]
  /\ rounds = [p \in Procs |-> 0]

Server == <<asRefresh, revoked, lost>>
Store == <<heldRefresh, state, rev, wanted>>
History == <<asked, unchecked>>
Locals == <<base, baseWanted, sent, got, seen, rounds>>

Go(p, step) == pc' = [pc EXCEPT ![p] = step]

\* A refresh begins by reading the facts; a grant that waits for a new connection is not refreshed.
ReadFacts(p) ==
  /\ pc[p] = "idle" /\ rounds[p] < MaxRounds /\ state = "valid"
  /\ base' = [base EXCEPT ![p] = rev] /\ baseWanted' = [baseWanted EXCEPT ![p] = wanted]
  /\ rounds' = [rounds EXCEPT ![p] = @ + 1] /\ Go(p, "facts")
  /\ UNCHANGED <<Server, Store, History, sent, got, seen>>

ReadMaterial(p) ==
  /\ pc[p] = "facts" /\ sent' = [sent EXCEPT ![p] = heldRefresh] /\ Go(p, "sent")
  /\ UNCHANGED <<Server, Store, History, base, baseWanted, got, seen, rounds>>

Accepted(p) == ~revoked /\ sent[p] = asRefresh

\* The authorization server accepts the token it expects and replaces it.
Issue(p) ==
  /\ pc[p] = "sent" /\ Accepted(p)
  /\ asRefresh' = asRefresh + 1 /\ got' = [got EXCEPT ![p] = asRefresh + 1] /\ Go(p, "keep")
  /\ UNCHANGED <<revoked, lost, Store, History, base, baseWanted, sent, seen, rounds>>

Refuse(p) ==
  /\ pc[p] = "sent" /\ ~Accepted(p) /\ Go(p, "refused")
  /\ UNCHANGED <<Server, Store, History, Locals>>

\* No answer: the process learns nothing, not even whether the token was replaced.
Lose(p) ==
  /\ pc[p] = "sent" /\ lost' = TRUE /\ Go(p, "idle")
  /\ asRefresh' \in (IF Accepted(p) THEN {asRefresh, asRefresh + 1} ELSE {asRefresh})
  /\ UNCHANGED <<revoked, Store, History, Locals>>

\* Issued: the refresh material is kept first, the facts are written last.
Keep(p) ==
  /\ pc[p] = "keep" /\ heldRefresh' = got[p] /\ Go(p, "write")
  /\ UNCHANGED <<Server, state, rev, wanted, History, Locals>>

WriteFacts(p) ==
  /\ pc[p] = "write"
  /\ IF rev = base[p]
     THEN rev' = rev + 1 /\ Go(p, "idle")
     ELSE UNCHANGED rev /\ Go(p, IF "no-take-back" \in Bugs THEN "idle" ELSE "look")
  /\ UNCHANGED <<Server, heldRefresh, state, wanted, History, Locals>>

\* The write lost: the facts moved since this process read them. Its tokens are kept already, so it
\* writes its facts over the ones that stand now, until that write lands. Nobody else could send the
\* token it was issued before it was kept, so a new connection asked for meanwhile is the refusal of
\* an older token and is taken back; one asked for with other scopes stays.
Look(p) ==
  /\ pc[p] = "look"
  /\ LET same == wanted = baseWanted[p] \/ "take-back-any-ask" \in Bugs
     IN IF state = "valid" \/ same
        THEN seen' = [seen EXCEPT ![p] = rev] /\ Go(p, "settle")
        ELSE UNCHANGED seen /\ Go(p, "idle")
  /\ UNCHANGED <<Server, Store, History, base, baseWanted, sent, got, rounds>>

Settle(p) ==
  /\ pc[p] = "settle"
  /\ IF rev = seen[p]
     THEN state' = "valid" /\ rev' = rev + 1 /\ Go(p, "idle")
     ELSE UNCHANGED <<state, rev>> /\ Go(p, "look")
  /\ UNCHANGED <<Server, heldRefresh, wanted, History, Locals>>

\* Refused: material that was replaced since it was read says nothing of the grant.
CheckMaterial(p) ==
  /\ pc[p] = "refused"
  /\ IF heldRefresh = sent[p] \/ "reconnect-unchecked" \in Bugs
     THEN Go(p, "ask") /\ unchecked' = (unchecked \/ heldRefresh # sent[p])
     ELSE Go(p, "idle") /\ UNCHANGED unchecked
  /\ UNCHANGED <<Server, Store, asked, Locals>>

AskAgain(p) ==
  /\ pc[p] = "ask" /\ Go(p, "idle")
  /\ IF rev = base[p]
     THEN state' = "reconnect" /\ rev' = rev + 1
     ELSE UNCHANGED <<state, rev>>
  /\ UNCHANGED <<Server, heldRefresh, wanted, History, Locals>>

Revoke ==
  /\ ~revoked /\ revoked' = TRUE
  /\ UNCHANGED <<asRefresh, lost, Store, History, pc, Locals>>

\* The resource wants more scopes than the token has: a new connection is asked for with them.
AskScopes ==
  /\ state = "valid" /\ ~asked
  /\ state' = "reconnect" /\ wanted' = wanted + 1 /\ rev' = rev + 1 /\ asked' = TRUE
  /\ UNCHANGED <<Server, heldRefresh, unchecked, pc, Locals>>

Next ==
  \/ \E p \in Procs :
       ReadFacts(p) \/ ReadMaterial(p) \/ Issue(p) \/ Refuse(p) \/ Lose(p) \/ Keep(p)
       \/ WriteFacts(p) \/ Look(p) \/ Settle(p) \/ CheckMaterial(p) \/ AskAgain(p)
  \/ Revoke \/ AskScopes

Spec == Init /\ [][Next]_vars

TypeOK == state \in {"valid", "reconnect"} /\ pc \in [Procs -> Steps]

Quiet == \A p \in Procs : pc[p] = "idle"

\* Once every refresh has ended, a grant asks for a new connection only when it cannot be refreshed:
\* the authorization server revoked it, more scopes were asked for, or the material held is not the
\* one the server accepts.
P_NoFalseReconnect ==
  (Quiet /\ state = "reconnect") => (revoked \/ asked \/ heldRefresh # asRefresh)
\* While every refresh got its answer, a valid grant at rest holds the material the server accepts.
P_ValidHoldsCurrent == (Quiet /\ state = "valid" /\ ~lost) => heldRefresh = asRefresh
\* A new connection is asked for only after the material was seen to be the one that was sent.
P_RefusalChecked == ~unchecked
\* A new connection asked for with more scopes stays asked for.
P_AskKept == (Quiet /\ asked) => (state = "reconnect" /\ wanted = 1)
=============================================================================
