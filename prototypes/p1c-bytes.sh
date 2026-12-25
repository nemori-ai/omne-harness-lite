#!/usr/bin/env bash
# 预测：不加 info/attributes 时，带 eol 与 ident 的 .gitattributes 会改字节；加了之后逐字节相同，且合并仍按行。
set -euo pipefail
T=$(mktemp -d /tmp/ws-bytes.XXXX); trap 'rm -rf "$T"' EXIT
mkdir "$T/src"; printf '* text=auto eol=crlf\n*.c ident\n*.u working-tree-encoding=UTF-16LE\n*.l filter=lfs\n' > "$T/src/.gitattributes"
printf 'a\r\nb\nc\r\n' > "$T/src/mixed.txt"; printf '/* $Id: abc $ */\n' > "$T/src/x.c"; printf 'h\0i\0' > "$T/src/y.u"; printf 'big' > "$T/src/z.l"; printf '\0\1\2' > "$T/src/bin"
run(){ local n=$1 attrs=$2; git init -q --bare "$T/$n.git"; [ -z "$attrs" ] || { mkdir -p "$T/$n.git/info"; printf '%s\n' "$attrs" > "$T/$n.git/info/attributes"; }
 export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
 local g=(git --git-dir="$T/$n.git"); GIT_INDEX_FILE="$T/$n.idx" "${g[@]}" --work-tree="$T/src" add -A
 local tree; tree=$(GIT_INDEX_FILE="$T/$n.idx" "${g[@]}" write-tree); mkdir "$T/$n.out"
 GIT_INDEX_FILE="$T/$n.i2" "${g[@]}" --work-tree="$T/$n.out" read-tree "$tree"; GIT_INDEX_FILE="$T/$n.i2" "${g[@]}" --work-tree="$T/$n.out" checkout-index -a -f
 diff -rq "$T/src" "$T/$n.out" >/dev/null && echo "$n: 逐字节相同" || { echo "$n: 有差"; diff -rq "$T/src" "$T/$n.out" | sed "s#$T##g" || true; }; }
run plain ''
run raw '* -text -eol -ident -filter -working-tree-encoding'
g=(git --git-dir="$T/raw.git" -c user.name=x -c user.email=x@x); mk(){ printf "$1" | "${g[@]}" hash-object -w --stdin; }; tr(){ printf '100644 blob %s\tf\n' "$(mk "$1")" | "${g[@]}" mktree; }
B=$("${g[@]}" commit-tree -m b "$(tr '1\r\n2\n3\n4\n5\n6\n')"); O=$("${g[@]}" commit-tree -p $B -m o "$(tr 'ONE\r\n2\n3\n4\n5\n6\n')"); H=$("${g[@]}" commit-tree -p $B -m h "$(tr '1\r\n2\n3\n4\n5\nSIX\n')")
M=$("${g[@]}" merge-tree --write-tree $O $H); "${g[@]}" cat-file -p "$M:f" | od -c | head -2
