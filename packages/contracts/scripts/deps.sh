#!/usr/bin/env bash
# Fetch pinned contract dependencies into lib/ (kept out of git).
set -euo pipefail
cd "$(dirname "$0")/.."
fetch() { # name repo tag
  [ -d "lib/$1" ] && return
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$3" "$2" "lib/$1"
  rm -rf "lib/$1/.git"
}
fetch forge-std https://github.com/foundry-rs/forge-std v1.17.0
fetch openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts v5.4.0
fetch openzeppelin-contracts-upgradeable https://github.com/OpenZeppelin/openzeppelin-contracts-upgradeable v5.4.0
fetch solady https://github.com/Vectorized/solady v0.1.26
