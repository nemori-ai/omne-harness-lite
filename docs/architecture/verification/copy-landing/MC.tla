----------------------------- MODULE MC -----------------------------
EXTENDS CopyLanding
E(i, b, p) == [id |-> i, by |-> b, path |-> p]
TwoCopies == {"a", "b"}
OneCopy == {"a"}
TwoPaths == {"p", "q"}
Three == {E("a1", "a", "p"), E("a2", "a", "q"), E("m1", "person", "p")}
Four == {E("a1", "a", "p"), E("a2", "a", "q"), E("b1", "b", "p"), E("m1", "person", "q")}
NoClash == {}
CopiesClash == {{"a1", "b1"}}
PersonClash == {{"a1", "m1"}}
=====================================================================
