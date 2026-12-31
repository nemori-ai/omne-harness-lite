---------------------------- MODULE OutsideAnswer ----------------------------
(* A person answers a card from an account of theirs on another platform, instead of from the application.

   The person asks for a code in the application and sends it to the assistant in a private talk; the account it came
   from is theirs from then on, until they take it off in the application. A press on a card reaches us as a
   message of the platform: it may come late, twice, or from somebody else.

   Rules under test:
     CodeIsShort     a code out of its time binds nothing;
     CodeOnce        a code binds one account, once;
     OnlyInPrivate   a press or a code counts in the private talk of the account with the assistant alone;
     BoundNow        whether the account is bound is read when the press is taken, not when the card was shown;
     OnlyListed      only a card its maker lists as answerable outside is answered there;
     ForThisCard     a press names the card it was made on, and that card alone is decided;
     OneDecision     a card is decided once, wherever the answer came from. *)
EXTENDS Naturals

CONSTANTS CodeIsShort, CodeOnce, OnlyInPrivate, BoundNow, OnlyListed, ForThisCard, OneDecision, MaxCodes, MaxSwaps

Who == {"me", "other"}
Cards == {1, 2}
Listed(c) == c = 1      \* card 1 may be answered outside, card 2 only in the application
VARIABLES code,      \* "none", "open", "late", "used"
          sawCode,   \* who knows the code: it may be read over a shoulder once it is late or used
          bound, everBound, codes, swaps,
          presses,   \* on their way: who pressed, whether in private, on which card
          card,      \* "open", "void", "decided"
          renewed,   \* card 1 was replaced by a new draft
          byOther, fromLate, inPublic, unlisted, wrong, twice, after

vars == <<code, sawCode, bound, everBound, codes, swaps, presses, card, renewed, byOther, fromLate, inPublic, unlisted,
          wrong, twice, after>>
ghosts == <<byOther, fromLate, inPublic, unlisted, wrong, twice, after>>
Press == [who : Who, private : BOOLEAN, on : {"c1", "c1old", "c2"}]

Init == /\ code = "none" /\ sawCode = {} /\ bound = {} /\ everBound = {} /\ codes = 0 /\ swaps = 0 /\ presses = {}
        /\ card = [c \in Cards |-> "open"] /\ renewed = FALSE
        /\ byOther = FALSE /\ fromLate = FALSE /\ inPublic = FALSE /\ unlisted = FALSE /\ wrong = FALSE
        /\ twice = FALSE /\ after = FALSE

AsksForCode == /\ codes < MaxCodes /\ codes' = codes + 1 /\ code' = "open" /\ sawCode' = {"me"}
               /\ UNCHANGED <<bound, everBound, swaps, presses, card, renewed, ghosts>>
CodeRunsOut == /\ code = "open" /\ code' = "late" /\ sawCode' = Who
               /\ UNCHANGED <<bound, everBound, codes, swaps, presses, card, renewed, ghosts>>
SendsCode(w, private) ==
  /\ w \in sawCode
  /\ code = "open" \/ (code = "late" /\ ~CodeIsShort) \/ (code = "used" /\ ~CodeOnce)
  /\ private \/ ~OnlyInPrivate
  /\ code' = "used" /\ sawCode' = Who /\ bound' = bound \cup {w} /\ everBound' = everBound \cup {w}
  /\ byOther' = (byOther \/ w = "other") /\ fromLate' = (fromLate \/ code = "late")
  /\ inPublic' = (inPublic \/ ~private)
  /\ UNCHANGED <<codes, swaps, presses, card, renewed, unlisted, wrong, twice, after>>
TakesOff == /\ bound # {} /\ swaps < MaxSwaps /\ swaps' = swaps + 1 /\ bound' = {}
            /\ UNCHANGED <<code, sawCode, everBound, codes, presses, card, renewed, ghosts>>

(* A new draft: the card on the screen is void and there is another in its place. *)
Renews == /\ ~renewed /\ card[1] = "open" /\ renewed' = TRUE
          /\ UNCHANGED <<code, sawCode, bound, everBound, codes, swaps, presses, card, ghosts>>
Presses(p) == /\ p \notin presses /\ (p.on = "c1old" => renewed)
              /\ presses' = presses \cup {p}
              /\ UNCHANGED <<code, sawCode, bound, everBound, codes, swaps, card, renewed, ghosts>>
InTheApp(c) == /\ card[c] = "open" /\ card' = [card EXCEPT ![c] = "decided"]
               /\ UNCHANGED <<code, sawCode, bound, everBound, codes, swaps, presses, renewed, ghosts>>
Target(p) == IF p.on = "c2" THEN 2 ELSE 1
Counts(p) == /\ p.who \in (IF BoundNow THEN bound ELSE everBound)
             /\ (OnlyInPrivate => p.private)
             /\ (OnlyListed => Listed(Target(p)))
             /\ (ForThisCard => p.on # "c1old")
             /\ (OneDecision => card[Target(p)] = "open")
(* The platform may give the same press again, so it stays. *)
Takes(p) ==
  /\ p \in presses /\ Counts(p) /\ card' = [card EXCEPT ![Target(p)] = "decided"]
  /\ after' = (after \/ p.who \notin bound) /\ inPublic' = (inPublic \/ ~p.private)
  /\ unlisted' = (unlisted \/ ~Listed(Target(p))) /\ wrong' = (wrong \/ p.on = "c1old")
  /\ twice' = (twice \/ card[Target(p)] = "decided") /\ byOther' = (byOther \/ p.who = "other")
  /\ UNCHANGED <<code, sawCode, bound, everBound, codes, swaps, presses, renewed, fromLate>>

Next == \/ AsksForCode \/ CodeRunsOut \/ TakesOff \/ Renews
        \/ \E w \in Who, q \in BOOLEAN : SendsCode(w, q)
        \/ \E p \in Press : Presses(p) \/ Takes(p)
        \/ \E c \in Cards : InTheApp(c)
Spec == Init /\ [][Next]_vars

OnlyMe == ~byOther
NoLateCode == ~fromLate
NeverInPublic == ~inPublic
OnlyWhatIsListed == ~unlisted
TheCardISaw == ~wrong
DecidedOnce == ~twice
NothingAfterTakingOff == ~after
=============================================================================
