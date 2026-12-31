------------------------------ MODULE ImExchange ------------------------------
(* One exchange with colleagues on an IM platform: one topic of a group, or one private talk.

   Either a colleague came to the assistant and a session of its own answers ("reply"), or the person sent the
   assistant to ask and the session they work in goes on with it ("work"). The person may take the exchange over, hand
   it back, stop it, change what they let through, or answer the card of a draft, at any moment. The platform takes a
   message and may or may not tell us so; our process may fall down once.

   Rules under test:
     AsksBeforeResending  a message whose fate is not known is looked for on the platform, never sent again;
     TakingOverVoids      what was not sent yet when the person takes over, or it is stopped, is void;
     FreshOrRewritten     what was written before the last word of a colleague is not sent;
     KeepsWhatItSaw       what a colleague says while the person talks is noted;
     FollowUpsAreShown    going on with what the person started always shows them a card first;
     CardIsOneDraft       a card answers for the draft it was made for and no other;
     OneHome              an exchange that was the person's own question goes to the assistant once it is over;
     OnlyWhileEntrusted   the assistant answers in the person's name only while an entrustment covers the exchange. *)
EXTENDS Naturals

CONSTANTS AsksBeforeResending, TakingOverVoids, FreshOrRewritten, KeepsWhatItSaw, FollowUpsAreShown, CardIsOneDraft,
          OneHome, OnlyWhileEntrusted, MaxEvents, MaxBox, MaxCrash

VARIABLES state,      \* "none", "talking", "taken", "stopped", "over"
          home,       \* who answers in it: "none", "reply", "work"
          lets,       \* whether the person lets this group or colleague be answered without a card
          entrusted,  \* whether an entrustment covers it
          box, noted, \* words of colleagues not dealt with; whether there are some from while the person talked
          draft,      \* the message being made: "none", "card", "ready", "sending", "unknown"
          first,      \* whether it is the first word of a question of the person
          behind,     \* a colleague spoke after it was written
          taken,      \* how often the platform took this message
          oldCard,    \* a card of a draft that is void is still on a screen
          left, crashes,
          sentOut, sentStale, dropped, unseen, crossed, twoHomes, unbidden, told

vars == <<state, home, lets, entrusted, box, noted, draft, first, behind, taken, oldCard, left, crashes,
          sentOut, sentStale, dropped, unseen, crossed, twoHomes, unbidden, told>>
ghosts == <<sentOut, sentStale, dropped, unseen, crossed, twoHomes, unbidden>>
Homes == {"none", "reply", "work"}

Init == /\ state = "none" /\ home = "none" /\ lets = FALSE /\ entrusted = TRUE /\ box = 0 /\ noted = FALSE
        /\ draft = "none" /\ first = FALSE /\ behind = FALSE /\ taken = 0 /\ oldCard = FALSE
        /\ left = MaxEvents /\ crashes = 0
        /\ sentOut = FALSE /\ sentStale = FALSE /\ dropped = FALSE /\ unseen = FALSE /\ crossed = FALSE
        /\ twoHomes = FALSE /\ unbidden = FALSE /\ told = FALSE

More(n) == IF n < MaxBox THEN n + 1 ELSE n
Outside == left > 0 /\ left' = left - 1 /\ UNCHANGED crashes
Ours == UNCHANGED <<left, crashes, lets, entrusted>>
NoDraft == draft' = "none" /\ first' = FALSE /\ behind' = FALSE /\ taken' = 0
SameDraft == UNCHANGED <<draft, first, behind, taken, oldCard>>
Unsent == draft \in {"card", "ready"}
(* What was not given to the platform yet is void. A message on its way is not called back. *)
Voids == IF Unsent /\ TakingOverVoids THEN NoDraft /\ oldCard' = (oldCard \/ draft = "card") ELSE SameDraft

(* A colleague speaks. *)
SpeaksToTalking ==
  /\ state = "talking" /\ Outside /\ box' = More(box) /\ behind' = (behind \/ Unsent)
  /\ UNCHANGED <<state, home, lets, entrusted, noted, draft, first, taken, oldCard, told, ghosts>>
SpeaksToTaken ==
  /\ state = "taken" /\ Outside
  /\ IF KeepsWhatItSaw THEN noted' = TRUE /\ UNCHANGED dropped ELSE dropped' = TRUE /\ UNCHANGED noted
  /\ UNCHANGED <<state, home, lets, entrusted, box, told, sentOut, sentStale, unseen, crossed, twoHomes, unbidden>> /\ SameDraft
SpeaksToNobody ==
  /\ state \in {"none", "over", "stopped"} /\ Outside
  /\ IF state = "stopped" \/ (OnlyWhileEntrusted /\ ~entrusted)
     THEN told' = TRUE /\ UNCHANGED <<state, home, box, twoHomes>>
     ELSE /\ state' = "talking" /\ box' = More(box)
          /\ home' = IF home = "work" /\ ~OneHome THEN "work" ELSE "reply"
          /\ twoHomes' = (twoHomes \/ (home = "work" /\ ~OneHome)) /\ UNCHANGED told
  /\ UNCHANGED <<lets, entrusted, noted, sentOut, sentStale, dropped, unseen, crossed, unbidden>> /\ SameDraft

(* The person. *)
SendsToAsk(judged) ==
  /\ state \in {"none", "over"} /\ draft = "none" /\ Outside /\ state' = "talking" /\ home' = "work" /\ first' = TRUE
  /\ draft' = (IF judged THEN "ready" ELSE "card") /\ behind' = FALSE /\ taken' = 0
  /\ UNCHANGED <<lets, entrusted, box, noted, oldCard, told, ghosts>>
TakesOver ==
  /\ state # "none" /\ state # "taken" /\ Outside /\ state' = "taken" /\ box' = 0 /\ noted' = (noted \/ box > 0)
  /\ Voids /\ UNCHANGED <<home, lets, entrusted, told, ghosts>>
Stops ==
  /\ state \in {"talking", "taken", "over"} /\ Outside /\ state' = "stopped" /\ box' = 0 /\ noted' = FALSE
  /\ told' = (told \/ box > 0 \/ noted) /\ Voids /\ UNCHANGED <<home, lets, entrusted, ghosts>>
(* Handing back needs an entrustment where the assistant answers; the person's own question needs none. *)
HandsBack ==
  /\ state \in {"taken", "over", "stopped"} /\ Outside
  /\ (entrusted \/ home = "work" \/ ~OnlyWhileEntrusted) /\ state' = "talking"
  /\ home' = (IF home = "none" THEN "reply" ELSE home)
  /\ box' = (IF noted /\ box = 0 THEN 1 ELSE box) /\ noted' = FALSE
  /\ UNCHANGED <<lets, entrusted, told, ghosts>> /\ SameDraft
ChangesWhatItLets == /\ Outside /\ lets' = ~lets
                     /\ UNCHANGED <<state, home, entrusted, box, noted, told, ghosts>> /\ SameDraft
Entrusts == /\ ~entrusted /\ Outside /\ entrusted' = TRUE
            /\ UNCHANGED <<state, home, lets, box, noted, told, ghosts>> /\ SameDraft
(* Taking the entrustment back stops what the assistant answers, and leaves the person's own question alone. *)
TakesBack ==
  /\ entrusted /\ Outside /\ entrusted' = FALSE
  /\ IF OnlyWhileEntrusted /\ home = "reply" /\ state = "talking"
     THEN state' = "stopped" /\ box' = 0 /\ told' = (told \/ box > 0) /\ Voids
     ELSE UNCHANGED <<state, box, told>> /\ SameDraft
  /\ UNCHANGED <<home, lets, noted, ghosts>>

(* The session that answers. *)
ShowsACard == (home = "work" /\ FollowUpsAreShown) \/ ~lets
Writes ==
  /\ state = "talking" /\ draft = "none" /\ box > 0 /\ Ours /\ box' = 0
  /\ draft' = (IF ShowsACard THEN "card" ELSE "ready") /\ first' = FALSE /\ behind' = FALSE /\ taken' = 0
  /\ unseen' = (unseen \/ (home = "work" /\ ~ShowsACard))
  /\ UNCHANGED <<state, home, noted, oldCard, told, sentOut, sentStale, dropped, crossed, twoHomes, unbidden>>
SaysNothing ==
  /\ state = "talking" /\ draft = "none" /\ box > 0 /\ Ours /\ box' = 0
  /\ UNCHANGED <<state, home, noted, told, ghosts>> /\ SameDraft
IsOver ==
  /\ state = "talking" /\ draft = "none" /\ box = 0 /\ Ours /\ state' = "over"
  /\ UNCHANGED <<home, box, noted, told, ghosts>> /\ SameDraft

(* Nobody spoke for days. *)
GoesQuiet ==
  /\ state \in {"taken", "stopped"} /\ Outside /\ state' = "over" /\ told' = (told \/ noted) /\ noted' = FALSE
  /\ UNCHANGED <<home, lets, entrusted, box, ghosts>> /\ SameDraft

(* The card. *)
CardIsVoid ==
  /\ draft = "card" /\ behind /\ home = "reply" /\ FreshOrRewritten /\ Ours /\ NoDraft /\ oldCard' = TRUE
  /\ UNCHANGED <<state, home, box, noted, told, ghosts>>
LetsThrough(yes) ==
  /\ draft = "card" /\ Ours
  /\ IF yes THEN draft' = "ready" /\ UNCHANGED <<first, behind, taken>> ELSE NoDraft
  /\ UNCHANGED <<state, home, box, noted, oldCard, told, ghosts>>
PressesAnOldCard ==
  /\ oldCard /\ Ours /\ oldCard' = FALSE
  /\ IF CardIsOneDraft \/ draft # "card" THEN UNCHANGED <<draft, crossed>> ELSE draft' = "ready" /\ crossed' = TRUE
  /\ UNCHANGED <<state, home, box, noted, first, behind, taken, told, sentOut, sentStale, dropped, unseen, twoHomes, unbidden>>

(* Sending. Written down first; then given to the platform once. *)
MaySend == (state = "talking" \/ ~TakingOverVoids) /\ (~behind \/ ~FreshOrRewritten)
WritesDown ==
  /\ draft = "ready" /\ Ours
  /\ IF MaySend
     THEN /\ draft' = "sending" /\ UNCHANGED <<first, behind, taken>>
          /\ sentOut' = (sentOut \/ state # "talking") /\ sentStale' = (sentStale \/ behind)
          /\ unbidden' = (unbidden \/ (home = "reply" /\ ~entrusted))
     ELSE NoDraft /\ UNCHANGED <<sentOut, sentStale, unbidden>>
  /\ UNCHANGED <<state, home, box, noted, oldCard, told, dropped, unseen, crossed, twoHomes>>
Gives(took, heard) ==
  /\ draft = "sending" /\ Ours
  /\ IF heard THEN NoDraft ELSE draft' = "unknown" /\ taken' = taken + took /\ UNCHANGED <<first, behind>>
  /\ (heard /\ took = 0 => FALSE)
  /\ UNCHANGED <<state, home, box, noted, oldCard, told, ghosts>>
Falls ==
  /\ draft = "sending" /\ crashes < MaxCrash /\ crashes' = crashes + 1 /\ UNCHANGED <<left, lets, entrusted>>
  /\ draft' = "unknown" /\ \E t \in 0..1 : taken' = taken + t
  /\ UNCHANGED <<state, home, box, noted, first, behind, oldCard, told, ghosts>>
FindsOut ==
  /\ draft = "unknown" /\ AsksBeforeResending /\ Ours /\ NoDraft /\ told' = (told \/ taken = 0)
  /\ UNCHANGED <<state, home, box, noted, oldCard, ghosts>>
SendsAgain ==
  /\ draft = "unknown" /\ ~AsksBeforeResending /\ taken < 2 /\ Ours /\ taken' = taken + 1
  /\ UNCHANGED <<state, home, box, noted, draft, first, behind, oldCard, told, ghosts>>

Person == \/ \E j \in BOOLEAN : SendsToAsk(j)
          \/ TakesOver \/ Stops \/ HandsBack \/ ChangesWhatItLets \/ Entrusts \/ TakesBack
Colleague == SpeaksToTalking \/ SpeaksToTaken \/ SpeaksToNobody
Goes == \/ Writes \/ SaysNothing \/ CardIsVoid \/ PressesAnOldCard \/ WritesDown \/ FindsOut \/ SendsAgain
        \/ \E y \in BOOLEAN : LetsThrough(y)
        \/ \E t \in 0..1, h \in BOOLEAN : Gives(t, h)
Next == Person \/ Colleague \/ Goes \/ IsOver \/ GoesQuiet \/ Falls
Spec == Init /\ [][Next]_vars /\ WF_vars(Goes)

OnceOnly == taken <= 1
QuietOnceTakenOver == ~sentOut
NeverBehind == ~sentStale
NothingLost == ~dropped
FollowUpWasShown == ~unseen
OldCardOpensNothing == ~crossed
AskedOnlyByMe == ~twoHomes
OnlyInMyName == ~unbidden
Settles == (state = "talking" /\ box > 0) ~> (box = 0 \/ state # "talking")
=============================================================================
