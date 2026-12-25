#!/usr/bin/env bash
# Runs both models with their bad variants; prints what failed and how many states were seen.
cd "$(dirname "$0")" || exit 1
J="java -XX:+UseParallelGC -Xmx4g -cp /opt/tlaplus/tla2tools.jar tlc2.TLC -workers 2 -nowarning"
mkdir -p logs
one() { # module name constants spec invariants properties
  local cfg=logs/$1-$2.cfg log=logs/$1-$2.log
  { echo "SPECIFICATION $4"; echo "CONSTANTS $3"; echo "CHECK_DEADLOCK FALSE"
    [ -n "$5" ] && echo "INVARIANTS $5"; [ -n "$6" ] && echo "PROPERTIES $6"; } > "$cfg"
  timeout 60 $J -metadir "$(mktemp -d)" -config "$cfg" "$1.tla" > "$log" 2>&1
  printf '%-8s %-42s %-42s %s\n' "$1" "$2" \
    "$(grep -oE 'Invariant [A-Za-z]+ is violated|No error has been found|Temporal properties were violated|Deadlock reached' "$log" | head -1)" \
    "$(grep -oE '[0-9,]+ distinct states found' "$log" | tail -1)"
}
one Scope holds 'Bad = "none"' Spec AllHold ""
while read -r b target; do one Scope "bad-$b-$target" "Bad = \"$b\"" Spec "$target" ""; done <<'EOF'
asks-one-only SaysTheRule
reached-from-outside SaysTheRule
keeps-its-setting SaysTheRule
forget-readonly ReadOnlyKept
read-not-given-back SaysTheRule
placed-by-ceiling WholeTrees
placed-by-ceiling TurnedInBetween
EOF
one Scope witness 'Bad = "none"' Spec NoneInsideOneLeftOut ""
SAFE="Remembered Exactly RightOwner Once FewGaps NoGapForNothing SessionKnows NobodyWaits"
one Telling holds 'Bad = "none" MaxCrash = 1' Spec "$SAFE" ""
one Telling pays 'Bad = "none" MaxCrash = 0' Fair "" PaidAtLast
while read -r b target; do one Telling "bad-$b" "Bad = \"$b\" MaxCrash = 1" Spec "$target" ""; done <<'EOF'
outermost RightOwner
owner-by-attached Remembered
drop-unsure Remembered
cannot-place-means-none Remembered
gap-at-first Remembered
no-word-after-a-stop Remembered
forget-lost Remembered
tell-from-memory Remembered
one-id Exactly
no-id Once
record-leaves-a-gap FewGaps
old-name-only Remembered
session-by-share SessionKnows
told-before-pushed NobodyWaits
EOF
one Telling bad-asks-the-standing-of-the-caller 'Bad = "asks-the-standing-of-the-caller" MaxCrash = 0' Fair "" PaidAtLast
for w in NoLateGap NoTwoRecords NotWithoutStanding; do one Telling "witness-$w" 'Bad = "none" MaxCrash = 1' Spec "$w" ""; done
