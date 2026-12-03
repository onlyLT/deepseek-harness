#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export LD_LIBRARY_PATH="$base/python/usr/lib/x86_64-linux-gnu"
export OPENSSL_CONF=/dev/null
exec "$base/python/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2" --library-path "$LD_LIBRARY_PATH" "$base/python/usr/bin/openssl" "$@"
