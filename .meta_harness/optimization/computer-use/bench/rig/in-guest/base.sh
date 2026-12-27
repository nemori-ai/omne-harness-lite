#!/bin/zsh
# In the guest a base is made of: deploys the release of the tree at ~/omne to ~/bench, and leaves the machine as one whose
# person has said yes to what macOS asks once: the helper may see and act, what the server runs may read their files.
# Never on a machine somebody uses: it writes the list of permissions itself.
set -e
[[ $(sysctl -n kern.hv_vmm_present) == 1 ]] || { echo 'this is not a guest'; exit 1 }
cd ~/omne; head=$(git rev-parse HEAD); to=~/bench/install/${head:0:10}; mkdir -p $to
(cd packages/computer/computer-helper && node scripts/build.ts > ~/bench/helper.log 2>&1)
for each in harness-server:server cli:cli; do
  into=$to/${each#*:}
  [[ -d $into ]] || pnpm --filter @omne-harness/${each%:*} deploy --prod $into > ~/bench/deploy-${each#*:}.log 2>&1
  print -rn $head > $into.head
done
app=$to/server/computer-helper/omne.app
mkdir -p ${app:h}; rm -rf $app; cp -R packages/computer/computer-helper/dist/release/omne.app $app
mkdir -p $to/lab/server/dist; ln -sfn $to/cli $to/lab/cli; cp $to/server.head $to/cli.head $to/lab/
print -r "await import('file://$to/server/dist/lab/bin.js')" > $to/lab/server/dist/bin.js

list='/Library/Application Support/com.apple.TCC/TCC.db'
yes() { # <service> <client> <0: by its identifier, 1: by its path> <what is signed>
  codesign -d -r- $4 2>/dev/null | sed -n 's/^.*designated => //p' | csreq -r- -b /tmp/signed.bin
  sudo sqlite3 $list "insert or replace into access (service,client,client_type,auth_value,auth_reason,auth_version,csreq,indirect_object_identifier_type,indirect_object_identifier,flags) values ('kTCCService$1','$2',$3,2,4,1,X'$(xxd -p /tmp/signed.bin | tr -d '\n')',0,'UNUSED',0);"
}
helper=$(defaults read $app/Contents/Info CFBundleIdentifier)
for each in Accessibility ScreenCapture PostEvent ListenEvent; do yes $each $helper 0 $app; done
node=$(node -p 'process.execPath'); node=${node:A}
yes SystemPolicyAllFiles $node 1 $node
sudo pkill -x tccd || true
print -rn ${head:0:10} > ~/bench/head
for each in ~/bench/install/*(/); do [[ $each == $to ]] || rm -rf $each; done
print "ready: ${head:0:10}"
