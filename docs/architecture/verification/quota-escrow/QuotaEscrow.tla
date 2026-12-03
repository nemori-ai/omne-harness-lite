----------------------------- MODULE QuotaEscrow -----------------------------
(***************************************************************************)
(* A tenant's call quota split across execution slots. The tenant domain  *)
(* holds each slot's allocation; a slot's call domain holds the names in   *)
(* use and the names it has promised to give back. A slot admits a call    *)
(* only against its own allocation, so admission never leaves the slot.    *)
(* Growing and shrinking an allocation is a handoff between two domains:   *)
(* the slot asks or gives by a numbered request, the tenant domain applies *)
(* each number once, and a lost request is sent again under its number.   *)
(* A slot that gives a name back commits the promise in its own domain     *)
(* first, so it stops admitting against that name before the tenant domain *)
(* hands it to another slot.                                               *)
(*                                                                         *)
(*   NoReserve  negative: the slot sends the give without committing the    *)
(*              promise and keeps admitting against the name                *)
(*   NoNumber   negative: the tenant domain applies every give it receives *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Slots, Limit, MaxAdmits, MaxAsks, MaxGives, MaxLosses, MaxCrashes,
          NoReserve, NoNumber

RECURSIVE SumOver(_, _)
SumOver(f, S) ==
  IF S = {} THEN 0 ELSE LET x == CHOOSE x \in S : TRUE IN f[x] + SumOver(f, S \ {x})

VARIABLES
  alloc,      \* tenant domain: names allocated to each slot
  asked,      \* tenant domain: ask numbers applied per slot
  taken,      \* tenant domain: give numbers applied per slot
  used,       \* call domain: names held by calls in flight
  promised,   \* call domain: gives committed by the slot
  asks,       \* call domain: asks committed by the slot
  sent,       \* slot memory, NoReserve only: gives sent without a promise
  msgs, admits, losses, crashes, up

vars == <<alloc, asked, taken, used, promised, asks, sent, msgs, admits, losses, crashes, up>>

Zero == [s \in Slots |-> 0]

Init ==
  /\ alloc = Zero /\ asked = Zero /\ taken = Zero
  /\ used = Zero /\ promised = Zero /\ asks = Zero /\ sent = Zero
  /\ msgs = {} /\ admits = 0 /\ losses = 0 /\ crashes = 0
  /\ up = [s \in Slots |-> TRUE]

Pending(s) == promised[s] - taken[s]
Free(s) ==
  IF NoReserve THEN alloc[s] - used[s]
  ELSE alloc[s] - Pending(s) - used[s]

Admit(s) ==
  /\ up[s] /\ admits < MaxAdmits /\ Free(s) > 0
  /\ used' = [used EXCEPT ![s] = @ + 1]
  /\ admits' = admits + 1
  /\ UNCHANGED <<alloc, asked, taken, promised, asks, sent, msgs, losses, crashes, up>>

Finish(s) ==
  /\ up[s] /\ used[s] > 0
  /\ used' = [used EXCEPT ![s] = @ - 1]
  /\ UNCHANGED <<alloc, asked, taken, promised, asks, sent, msgs, admits, losses, crashes, up>>

Ask(s) ==
  /\ up[s] /\ asks[s] < MaxAsks
  /\ asks' = [asks EXCEPT ![s] = @ + 1]
  /\ msgs' = msgs \cup {[t |-> "ask", s |-> s, n |-> asks[s] + 1]}
  /\ UNCHANGED <<alloc, asked, taken, used, promised, sent, admits, losses, crashes, up>>

Give(s) ==
  /\ up[s] /\ Free(s) > 0
  /\ IF NoReserve
       THEN /\ sent[s] < MaxGives
            /\ sent' = [sent EXCEPT ![s] = @ + 1]
            /\ msgs' = msgs \cup {[t |-> "give", s |-> s, n |-> sent[s] + 1]}
            /\ UNCHANGED promised
       ELSE /\ promised[s] < MaxGives
            /\ promised' = [promised EXCEPT ![s] = @ + 1]
            /\ msgs' = msgs \cup {[t |-> "give", s |-> s, n |-> promised[s] + 1]}
            /\ UNCHANGED sent
  /\ UNCHANGED <<alloc, asked, taken, used, asks, admits, losses, crashes, up>>

(* The slot sends again every request the tenant domain has not applied.   *)
Resend(s) ==
  /\ up[s]
  /\ msgs' = msgs
       \cup {[t |-> "ask", s |-> s, n |-> n] : n \in (asked[s] + 1)..asks[s]}
       \cup {[t |-> "give", s |-> s, n |-> n] : n \in (taken[s] + 1)..promised[s]}
  /\ msgs' # msgs
  /\ UNCHANGED <<alloc, asked, taken, used, promised, asks, sent, admits, losses, crashes, up>>

(* Delivery is at least once: a message may stay and arrive again.         *)
ApplyAsk(m) ==
  /\ m \in msgs /\ m.t = "ask"
  /\ msgs' \in {msgs \ {m}, msgs}
  /\ IF m.n = asked[m.s] + 1
       THEN /\ asked' = [asked EXCEPT ![m.s] = @ + 1]
            /\ alloc' = IF SumOver(alloc, Slots) < Limit
                          THEN [alloc EXCEPT ![m.s] = @ + 1] ELSE alloc
       ELSE UNCHANGED <<asked, alloc>>
  /\ UNCHANGED <<taken, used, promised, asks, sent, admits, losses, crashes, up>>

ApplyGive(m) ==
  /\ m \in msgs /\ m.t = "give"
  /\ msgs' \in {msgs \ {m}, msgs}
  /\ IF (NoNumber \/ m.n = taken[m.s] + 1) /\ alloc[m.s] > 0
       THEN /\ taken' = [taken EXCEPT ![m.s] = @ + 1]
            /\ alloc' = [alloc EXCEPT ![m.s] = @ - 1]
       ELSE UNCHANGED <<taken, alloc>>
  /\ UNCHANGED <<asked, used, promised, asks, sent, admits, losses, crashes, up>>

Lose(m) ==
  /\ m \in msgs /\ losses < MaxLosses
  /\ msgs' = msgs \ {m}
  /\ losses' = losses + 1
  /\ UNCHANGED <<alloc, asked, taken, used, promised, asks, sent, admits, crashes, up>>

(* A slot's worker dies; the next holder of the slot closes the calls in   *)
(* flight as unknown, which frees their names in the call domain.          *)
Crash(s) ==
  /\ up[s] /\ crashes < MaxCrashes
  /\ up' = [up EXCEPT ![s] = FALSE]
  /\ msgs' = {m \in msgs : m.s # s}
  /\ crashes' = crashes + 1
  /\ UNCHANGED <<alloc, asked, taken, used, promised, asks, sent, admits, losses>>

Rehold(s) ==
  /\ ~up[s]
  /\ up' = [up EXCEPT ![s] = TRUE]
  /\ used' = [used EXCEPT ![s] = 0]
  /\ UNCHANGED <<alloc, asked, taken, promised, asks, sent, msgs, admits, losses, crashes>>

Next ==
  \/ \E s \in Slots : Admit(s) \/ Finish(s) \/ Ask(s) \/ Give(s) \/ Resend(s)
                      \/ Crash(s) \/ Rehold(s)
  \/ \E m \in msgs : ApplyAsk(m) \/ ApplyGive(m) \/ Lose(m)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ alloc \in [Slots -> 0..Limit]
  /\ used \in [Slots -> Nat] /\ promised \in [Slots -> Nat] /\ taken \in [Slots -> Nat]

(* The tenant's calls in flight never exceed its limit.                    *)
TenantBound == SumOver(used, Slots) <= Limit

(* Allocations never exceed the limit.                                     *)
AllocBound == SumOver(alloc, Slots) <= Limit

(* The tenant domain never takes back more than the slot promised.         *)
TakenIsPromised == NoReserve \/ \A s \in Slots : taken[s] <= promised[s]

W_NoMove == ~\E s \in Slots : taken[s] > 0 /\ \E r \in Slots \ {s} : alloc[r] > 0
W_Full == SumOver(used, Slots) < Limit
=============================================================================
