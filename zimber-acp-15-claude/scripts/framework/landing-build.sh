#!/usr/bin/env bash
# From the lane root in Git Bash, during the exclusive landing window.
# Reproduce a lane's landing build at its tip. Keep the same .next output across all three stages.
set -euo pipefail

lane=${1:?Usage: bash scripts/framework/landing-build.sh <lane>}
sha=$(git rev-parse --short=10 HEAD)
framework=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
export TEST_MODE=true NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=12288

# heavy-run checks changed inputs first, under the same reservation. Next
# 16.1.6 skips type checking in both split modes, so keep the full check.
bash "$framework/gate-slot.sh" ${2:+"$2"} --landing-build "$lane-split-$sha" \
  node --max-old-space-size=12288 node_modules/next/dist/bin/next build --experimental-build-mode compile \
  --next-stage node --max-old-space-size=12288 "$framework/next-16-typecheck.cjs" \
  --next-stage node --max-old-space-size=12288 node_modules/next/dist/bin/next build --experimental-build-mode generate
