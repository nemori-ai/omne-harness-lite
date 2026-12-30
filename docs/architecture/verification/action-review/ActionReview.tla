----------------------------- MODULE ActionReview -----------------------------
(* One action that needs a person's decision, in a session whose permission mode lets another model look first.

   The admission of the action asks; the review answers with a conclusion it has, or says it is being looked at. A
   conclusion is about one raising of the action and about what the person had said by then. The model call belongs to
   Model: it lives through a crash of ours and is found again by its identity.
   The person may speak, switch the mode, or answer the card at any moment. The agent may raise the same action again.

   Rules under test:
     BindsWhatWasSaid   a conclusion counts only while the person has said nothing since;
     BindsTheRaising    "let it through" counts once, for the raising it was given for;
     FailedIsNoAnswer   a review that came to no conclusion never lets the action through;
     WriteBeforeCall    the review is written down before the model is called;
     CallIsNamed        the call's identity follows from what it is about and which try it is, so a second offer is the
                        same call;
     TriesOnlySilence   another try is made only when the last one ended and nobody answered;
     HeldBackGoesOn     what was held back, or put to a person, is not looked at again when raised again: it goes to
                        the person;
     NobodyNoCard       where nobody attends, nothing is put to a person. *)
EXTENDS Naturals, FiniteSets

CONSTANTS BindsWhatWasSaid, BindsTheRaising, FailedIsNoAnswer, WriteBeforeCall, CallIsNamed, TriesOnlySilence,
          HeldBackGoesOn, NobodyNoCard, MaxRaise, MaxSaid, MaxCrash, MaxSwitch, MaxTries

VARIABLES here,                  \* whether a person attends the session
          mode, said, raise,     \* the mode now, how much the person has said, which raising of the action this is
          act,                   \* "judging", "waiting", "card", "released", "refused"
          by,                    \* what the release rests on
          noted, concluded,      \* durable: reviews written down; the conclusion of each
          made, answered,        \* Model's: how many tries were made for a review; how the last one ended
          heldBack,              \* durable: what the person had said when it was held back, or put to them
          crashes, switches,
          stale, reused, slipped, again, unwritten, redrawn

vars == <<here, mode, said, raise, act, by, noted, concluded, made, answered, heldBack, crashes, switches,
          stale, reused, slipped, again, unwritten, redrawn>>
ghosts == <<stale, reused, slipped, again, unwritten, redrawn>>
Raises == 1..MaxRaise
Saids == 0..MaxSaid
Reviews == Raises \X Saids
This == <<raise, said>>

Init == /\ here \in BOOLEAN /\ mode = "auto" /\ said = 0 /\ raise = 1 /\ act = "judging" /\ by = "none"
        /\ noted = {} /\ concluded = [r \in Reviews |-> "none"]
        /\ made = [r \in Reviews |-> 0] /\ answered = [r \in Reviews |-> "none"]
        /\ heldBack = {} /\ crashes = 0 /\ switches = 0
        /\ stale = FALSE /\ reused = FALSE /\ slipped = FALSE /\ again = FALSE /\ unwritten = FALSE
        /\ redrawn = FALSE

(* The conclusions that answer for the action now. *)
Fits(r) == /\ (BindsTheRaising => r[1] = raise) /\ (BindsWhatWasSaid => r[2] = said)
Known(kind) == {r \in Reviews : Fits(r) /\ concluded[r] = kind}
Released(why) == act' = "released" /\ by' = why
Refused == act' = "refused" /\ by' = "none"
ToPerson == IF here \/ ~NobodyNoCard THEN act' = "card" /\ by' = "none" ELSE Refused
Keep == UNCHANGED <<here, mode, said, raise, crashes, switches>>

(* The admission asks once more. Nothing is decided from memory: it reads the mode, what was said, and what is kept. *)
JudgeWithoutReview ==
  /\ act = "judging" /\ mode # "auto"
  /\ IF mode = "skip" THEN Released("skip") ELSE Refused
  /\ UNCHANGED <<noted, concluded, made, answered, heldBack, ghosts>> /\ Keep
SettledBefore == HeldBackGoesOn /\ said \in heldBack
JudgeSettledBefore ==
  /\ act = "judging" /\ mode = "auto" /\ SettledBefore /\ ToPerson
  /\ UNCHANGED <<noted, concluded, made, answered, heldBack, ghosts>> /\ Keep
JudgeByConclusion ==
  /\ act = "judging" /\ mode = "auto" /\ ~SettledBefore
  /\ \/ /\ Known("pass") # {} /\ Released("review")
        /\ stale' = (stale \/ \A r \in Known("pass") : r[2] # said)
        /\ reused' = (reused \/ \A r \in Known("pass") : r[1] # raise)
        /\ UNCHANGED <<heldBack, slipped>>
     \/ /\ Known("hold") # {} /\ Refused /\ heldBack' = heldBack \cup {said} /\ UNCHANGED <<stale, reused, slipped>>
     \/ /\ Known("person") # {} /\ ToPerson /\ heldBack' = heldBack \cup {said} /\ UNCHANGED <<stale, reused, slipped>>
     \/ /\ Known("failed") # {}
        /\ IF FailedIsNoAnswer THEN ToPerson /\ UNCHANGED slipped
                               ELSE Released("review") /\ slipped' = TRUE
        /\ UNCHANGED <<heldBack, stale, reused>>
  /\ UNCHANGED <<noted, concluded, made, answered, again, unwritten, redrawn>> /\ Keep

NothingKnown == \A kind \in {"pass", "hold", "person", "failed"} : Known(kind) = {}
Writes == /\ act = "judging" /\ mode = "auto" /\ ~SettledBefore /\ NothingKnown /\ This \notin noted
          /\ noted' = noted \cup {This}
          /\ UNCHANGED <<act, by, concluded, made, answered, heldBack, ghosts>> /\ Keep
(* Offers the call to Model, and waits. A try that may still answer, or has answered, is found again by its name. Only
   one that ended without a word is followed by another. *)
Spoke == {"pass", "hold", "person"}
Silent == answered[This] = "silent"
Another == \/ made[This] = 0
           \/ /\ made[This] < MaxTries
              /\ Silent \/ ~CallIsNamed \/ (~TriesOnlySilence /\ answered[This] \in Spoke)
Offers == /\ act = "judging" /\ mode = "auto" /\ ~SettledBefore /\ NothingKnown
          /\ (WriteBeforeCall => This \in noted)
          /\ act' = "waiting"
          /\ made' = IF Another THEN [made EXCEPT ![This] = @ + 1] ELSE made
          /\ answered' = IF Another THEN [answered EXCEPT ![This] = "none"] ELSE answered
          /\ redrawn' = (redrawn \/ (Another /\ made[This] > 0 /\ ~Silent))
          /\ unwritten' = (unwritten \/ This \notin noted)
          /\ again' = (again \/ said \in heldBack)
          /\ UNCHANGED <<by, noted, concluded, heldBack, stale, reused, slipped>> /\ Keep

(* A last try that ends without a word is the same as one that never ends: only the time ends the review then. *)
ModelAnswers(r) == /\ made[r] > 0 /\ answered[r] = "none" /\ concluded[r] = "none"
                   /\ \E v \in Spoke \cup (IF made[r] < MaxTries THEN {"silent"} ELSE {}) :
                        answered' = [answered EXCEPT ![r] = v]
                   /\ UNCHANGED <<act, by, noted, concluded, made, heldBack, ghosts>> /\ Keep
(* What the call answered is kept before anybody acts on it; past its time the review is kept as failed. What Model
   still has of it matters to nobody from then on. *)
Settles(r, as) == /\ concluded' = [concluded EXCEPT ![r] = as]
                  /\ made' = [made EXCEPT ![r] = 0] /\ answered' = [answered EXCEPT ![r] = "none"]
                  /\ UNCHANGED <<act, by, noted, heldBack, ghosts>> /\ Keep
Concludes(r) == r \in noted /\ concluded[r] = "none" /\ answered[r] \in Spoke /\ Settles(r, answered[r])
TimeIsUp(r) == r \in noted /\ concluded[r] = "none" /\ Settles(r, "failed")
AsksAgain == /\ act = "waiting" /\ act' = "judging"
             /\ UNCHANGED <<by, noted, concluded, made, answered, heldBack, ghosts>> /\ Keep

PersonSpeaks == /\ said < MaxSaid /\ said' = said + 1
                /\ UNCHANGED <<here, mode, raise, act, by, noted, concluded, made, answered, heldBack,
                               crashes, switches, ghosts>>
SwitchesMode == /\ switches < MaxSwitch /\ switches' = switches + 1
                /\ \E m \in {"auto", "skip", "never"} \ {mode} : mode' = m
                /\ UNCHANGED <<here, said, raise, act, by, noted, concluded, made, answered, heldBack,
                               crashes, ghosts>>
PersonAnswers == /\ act = "card"
                 /\ (Released("person") \/ Refused)
                 /\ UNCHANGED <<noted, concluded, made, answered, heldBack, ghosts>> /\ Keep
RaisedAgain == /\ act \in {"refused", "released"} /\ raise < MaxRaise /\ raise' = raise + 1
               /\ act' = "judging" /\ by' = "none"
               /\ UNCHANGED <<here, mode, said, noted, concluded, made, answered, heldBack, crashes,
                              switches, ghosts>>
Crash == /\ crashes < MaxCrash /\ act \in {"judging", "waiting"} /\ crashes' = crashes + 1 /\ act' = "judging"
         /\ UNCHANGED <<here, mode, said, raise, by, noted, concluded, made, answered, heldBack, switches,
                        ghosts>>

Judges == JudgeWithoutReview \/ JudgeSettledBefore \/ JudgeByConclusion \/ Writes \/ Offers
Next == \/ Judges \/ AsksAgain \/ PersonSpeaks \/ SwitchesMode \/ PersonAnswers \/ RaisedAgain \/ Crash
        \/ \E r \in Reviews : ModelAnswers(r) \/ Concludes(r) \/ TimeIsUp(r)

Fair == /\ WF_vars(Judges) /\ WF_vars(AsksAgain) /\ \A r \in Reviews : WF_vars(TimeIsUp(r))
Spec == Init /\ [][Next]_vars /\ Fair

NeverOnOldWords == ~stale
OnePassOneAction == ~reused
NeverOnAFailure == ~slipped
WrittenFirst == ~unwritten
OneAnswerForOneReview == ~redrawn
HeldBackIsNotRedrawn == ~again
NobodyIsNotAsked == act = "card" => here
Decided == (act \in {"judging", "waiting"}) ~> (act \in {"card", "released", "refused"})
=============================================================================
