#!/usr/bin/env bash
# From the lane root in Git Bash, during the exclusive landing window.
# Reproduce 629 at cfc91c0d65. Keep the same .next output across all three stages.
set -euo pipefail

lane=${1:?Usage: bash scripts/framework/landing-build.sh <lane>}
sha=$(git rev-parse --short=10 HEAD)
framework=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
export TEST_MODE=true NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=12288

bash "$framework/gate-slot.sh" "$lane-split-compile-$sha" node --max-old-space-size=12288 node_modules/next/dist/bin/next build --experimental-build-mode compile
# Next 16.1.6 skips type checking in both split modes. These two extra flags belong on Node's command line only.
bash "$framework/gate-slot.sh" "$lane-split-types-$sha" node --max-old-space-size=12288 --optimize-for-size --max-semi-space-size=8 "$framework/next-16-typecheck.cjs"
bash "$framework/gate-slot.sh" "$lane-split-generate-$sha" node --max-old-space-size=12288 node_modules/next/dist/bin/next build --experimental-build-mode generate
