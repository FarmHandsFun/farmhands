#!/usr/bin/env bash
# Fetch pinned contract dependencies into lib/ (kept out of git). A tag can be moved, so each clone is checked
# against the commit it had when we pinned it: a mismatch stops the build.
set -euo pipefail
cd "$(dirname "$0")/.."
fetch() { # name repo tag commit
  [ -d "lib/$1" ] && return
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$3" "$2" "lib/$1"
  local got; got=$(git -C "lib/$1" rev-parse HEAD)
  [ "$got" = "$4" ] || { echo "lib/$1: tag $3 is at $got, pinned $4" >&2; rm -rf "lib/$1"; exit 1; }
  rm -rf "lib/$1/.git"
}
fetch forge-std https://github.com/foundry-rs/forge-std v1.17.0 f3dae6e6ee381f25eb6a246f7da9b85c91a68219
fetch openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts v5.4.0 c64a1edb67b6e3f4a15cca8909c9482ad33a02b0
fetch openzeppelin-contracts-upgradeable https://github.com/OpenZeppelin/openzeppelin-contracts-upgradeable v5.4.0 e725abddf1e01cf05ace496e950fc8e243cc7cab
fetch solady https://github.com/Vectorized/solady v0.1.26 acd959aa4bd04720d640bf4e6a5c71037510cc4b
