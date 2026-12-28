#!/bin/sh
# Runs every quick check at the same time. Exit 0 only if all pass.
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); bad=0
for f in src/*.js; do node --check --input-type=module < "$f" || bad=1; done
(node test/fuzz.mjs 1 6 > "$t/fuzz" 2>&1; echo $? > "$t/fuzz.code") &
for n in track radar pace pad physics race ai ai-race; do (node "test/$n.mjs" > "$t/$n" 2>&1; echo $? > "$t/$n.code") & done; wait
for n in track radar pace pad physics race ai ai-race fuzz; do c=$(cat "$t/$n.code"); echo "$n: exit $c"; [ "$c" = 0 ] || { bad=1; tail -25 "$t/$n"; }; done
exit $bad
