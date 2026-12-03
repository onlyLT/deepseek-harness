#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
unset PYTHONPATH PYTHONSTARTUP PYTHONUSERBASE
export PYTHONHOME="$base/python/usr" PYTHONNOUSERSITE=1
export LD_LIBRARY_PATH="$base/python/usr/lib/x86_64-linux-gnu"
exec "$base/python/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2" --library-path "$LD_LIBRARY_PATH" "$base/python/usr/bin/python3.12" -B "$@"
