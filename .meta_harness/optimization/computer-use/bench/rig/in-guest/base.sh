#!/bin/zsh
# In a guest, never on a machine somebody uses: it writes the list of what macOS lets a program do.
#   base.sh deploy   deploys the release of the tree at ~/omne to ~/bench, and settles it
#   base.sh pack     writes what another guest needs of that to standard output; unpack it there in the home
#   base.sh settle   makes the machine one whose person has said yes to what macOS asks once: the helper may see and act,
#                    what the server runs may read their files
set -e
[[ $(sysctl -n kern.hv_vmm_present) == 1 ]] || { echo 'this is not a guest'; exit 1 }

deploy() {
  cd ~/omne; local head=$(git rev-parse HEAD) each into
  local to=~/bench/install/${head:0:10}; mkdir -p $to
  (cd packages/computer/computer-helper && node scripts/build.ts > ~/bench/helper.log 2>&1)
  (cd packages/computer/computer-testbed && node scripts/build.ts --own-screen > ~/bench/testbed.log 2>&1 && cp out/outside ~/bench/outside)
  for each in harness-server:server cli:cli; do
    into=$to/${each#*:}
    [[ -d $into ]] || pnpm --filter @omne-harness/${each%:*} deploy --prod $into > ~/bench/deploy-${each#*:}.log 2>&1
    print -rn $head > $into.head
  done
  rm -rf $to/server/computer-helper; mkdir -p $to/server/computer-helper
  cp -R packages/computer/computer-helper/dist/release/omne.app $to/server/computer-helper/
  print -rn ${head:0:10} > ~/bench/head
  for each in ~/bench/install/*(/); do [[ $each == $to ]] || rm -rf $each; done
}

pack() { # with the Node of its makers: that of a package manager needs what else it installed
  local made=$(mktemp -d) name=node-$(node -v)-darwin-arm64 from=https://nodejs.org/dist/$(node -v)
  git clone -q --depth 1 -c advice.detachedHead=false file://$HOME/omne $made/omne
  mkdir -p $made/bench/node; cp -R ~/bench/{install,head,outside} $made/bench/
  cd $made; curl -sfLO $from/$name.tar.gz; curl -sfL $from/SHASUMS256.txt | grep " $name.tar.gz$" | shasum -a 256 -c - >&2
  tar -xzf $name.tar.gz -C bench/node --strip-components 2 $name/bin/node
  tar -czf - omne bench; cd; rm -rf $made
}

list='/Library/Application Support/com.apple.TCC/TCC.db'
yes() { # <service> <client> <0: by its identifier, 1: by its path> <what is signed>
  codesign -d -r- $4 2>/dev/null | sed -n 's/^.*designated => //p' | csreq -r- -b /tmp/signed.bin
  sudo sqlite3 $list "insert or replace into access (service,client,client_type,auth_value,auth_reason,auth_version,csreq,indirect_object_identifier_type,indirect_object_identifier,flags) values ('kTCCService$1','$2',$3,2,4,1,X'$(xxd -p /tmp/signed.bin | tr -d '\n')',0,'UNUSED',0);"
}
seen() { # <app>: macOS asks once a month whether it may look past the picker of windows; it was asked today
  python3 -I - $1 <<'PY'
import datetime, pathlib, plistlib, sys
kept = pathlib.Path.home() / 'Library/Group Containers/group.com.apple.replayd/ScreenCaptureApprovals.plist'
now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None, microsecond=0)
rows = plistlib.loads(kept.read_bytes()) if kept.exists() else {}
rows[pathlib.Path(sys.argv[1]).as_uri() + '/'] = {
    'kScreenCaptureAlertableUsageCount': 1, 'kScreenCaptureApprovalLastAlerted': now,
    'kScreenCaptureApprovalLastUsed': now, 'kScreenCapturePrivacyHintDate': now + datetime.timedelta(days=30),
    'kScreenCapturePrivacyHintPolicy': 2592000,
}
kept.parent.mkdir(parents=True, exist_ok=True)
kept.write_bytes(plistlib.dumps(rows, fmt=plistlib.FMT_BINARY))
PY
  pkill -x replayd || true
}
settle() {
  local to=~/bench/install/$(<~/bench/head) each
  mkdir -p $to/lab/server/dist; ln -sfn $to/cli $to/lab/cli; cp $to/server.head $to/cli.head $to/lab/
  print -r "await import('file://$to/server/dist/lab/bin.js')" > $to/lab/server/dist/bin.js
  whence -p node > /dev/null || { sudo mkdir -p /usr/local/bin; sudo ln -sfn ~/bench/node/node /usr/local/bin/node }
  local app=$to/server/computer-helper/omne.app node=$(node -p 'process.execPath')
  local helper=$(defaults read $app/Contents/Info CFBundleIdentifier)
  for each in Accessibility ScreenCapture PostEvent ListenEvent; do yes $each $helper 0 $app; done
  yes SystemPolicyAllFiles ${node:A} 1 ${node:A}
  seen $app
  sudo pkill -x tccd || true
  print "ready: $(<~/bench/head)"
}

case $1 in
  deploy) deploy; settle ;;
  pack) pack ;;
  settle) settle ;;
  *) sed -n '3,6s/^# *//p' $0; exit 2 ;;
esac
