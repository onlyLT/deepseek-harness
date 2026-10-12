#!/usr/bin/env bash
# Build the meridian profile on an internet-connected Linux machine and pack
# it for an offline server of the SAME OS family and CPU architecture.
#
#   bash apps/cli/config/examples/meridian-intranet/pack-offline.sh [out-dir]
#
# Run it from the repository root of a checkout whose branch carries
# @deepseek-ai/dsh-meridian-app. It produces, in <out-dir> (default ./dist/intranet):
#
#   dsh-meridian-<os>-<arch>.tar.gz   the repository with node_modules and every
#                                     lib/ and dist/ build output; pnpm's
#                                     node_modules symlinks are kept, which is
#                                     why the format is tar and not zip
#   node-v<ver>-<os>-<arch>.tar.xz     the Node.js runtime, downloaded unless
#                                     NODE_TARBALL points at a local copy
#   install.sh, cordis.patch.yml, settings.yaml, dsh-meridian.service
#   SHA256SUMS
#
# Why same platform: the dependency tree carries prebuilt native packages
# (node-pty, koffi, sharp, ripgrep, …) and pnpm installs only the current
# platform's copies, so a tree built on macOS or Windows does not start on
# Linux, and an x64 tree does not start on arm64.
#
# Environment:
#   NODE_VERSION   Node release to download (default: the version running this
#                  script, which must satisfy package.json engines)
#   NODE_TARBALL   path to an already-downloaded Node tarball (skips download)
#   NODE_MIRROR    base URL for the Node download (default https://nodejs.org/dist)
#   SKIP_BUILD=1   pack the current tree without running pnpm install/build

set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
out=${1:-"$repo/dist/intranet"}

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "pack-offline: unsupported CPU architecture $(uname -m)" >&2; exit 1 ;;
esac
if [ "$os" != linux ]; then
  echo "pack-offline: run this on the Linux machine that matches the target server (got $os)" >&2
  exit 1
fi

command -v node >/dev/null || { echo "pack-offline: node is not on PATH" >&2; exit 1; }
command -v pnpm >/dev/null || { echo "pack-offline: pnpm is not on PATH (corepack enable && corepack prepare pnpm@11.7.0 --activate)" >&2; exit 1; }
command -v tar >/dev/null || { echo "pack-offline: tar is required" >&2; exit 1; }

node_version=${NODE_VERSION:-$(node --version | sed 's/^v//')}
node_name="node-v${node_version}-${os}-${arch}"

cd "$repo"
[ -f apps/cli/package.json ] || { echo "pack-offline: $repo is not the dsh repository root" >&2; exit 1; }
grep -q '"@deepseek-ai/dsh-meridian-app"' apps/cli/package.json \
  || { echo "pack-offline: this checkout does not carry dsh-meridian-app; check out the meridian branch first" >&2; exit 1; }

if [ "${SKIP_BUILD:-0}" != 1 ]; then
  echo "==> pnpm install"
  pnpm install --frozen-lockfile
  echo "==> pnpm run build"
  pnpm run build
fi
[ -f apps/cli/lib/bin.js ] || { echo "pack-offline: apps/cli/lib/bin.js is missing; the build did not complete" >&2; exit 1; }
[ -d apps/web/dist ] || { echo "pack-offline: apps/web/dist is missing; the web build did not complete" >&2; exit 1; }

echo "==> smoke test: dump the composed meridian configuration"
node apps/cli/lib/bin.js --profile meridian --patch "$here/cordis.patch.yml" --dump-config >/dev/null

mkdir -p "$out"
out=$(cd "$out" && pwd)

if [ -n "${NODE_TARBALL:-}" ]; then
  echo "==> using Node tarball $NODE_TARBALL"
  cp "$NODE_TARBALL" "$out/$node_name.tar.xz"
elif [ ! -f "$out/$node_name.tar.xz" ]; then
  url="${NODE_MIRROR:-https://nodejs.org/dist}/v${node_version}/${node_name}.tar.xz"
  echo "==> downloading $url"
  curl -fL --retry 3 -o "$out/$node_name.tar.xz" "$url"
fi

app_tar="$out/dsh-meridian-${os}-${arch}.tar.gz"
echo "==> packing $app_tar"
# The parent directory name inside the archive is fixed to `dsh` so install.sh
# can find it whatever the checkout was called. `.git` and test fixtures are
# left out; everything the runtime resolves (lib/, dist/, node_modules/,
# cordis.patch.yml files, skill assets) stays in.
repo_name=$(basename "$repo")
tar -C "$(dirname "$repo")" \
  --anchored \
  --exclude="$repo_name/.git" \
  --exclude="$repo_name/dist" \
  --exclude="$repo_name/website/.dist" \
  --transform "s|^$repo_name|dsh|" \
  -czf "$app_tar" "$repo_name"

cp "$here/install.sh" "$here/cordis.patch.yml" "$here/settings.yaml" "$here/dsh-meridian.service" "$out/"
chmod +x "$out/install.sh"

(cd "$out" && sha256sum "$(basename "$app_tar")" "$node_name.tar.xz" install.sh cordis.patch.yml settings.yaml dsh-meridian.service > SHA256SUMS)

echo
echo "Packed into $out:"
ls -lh "$out"
echo
echo "Upload the whole directory through the bastion host, then on the server run:"
echo "  sudo bash install.sh --trusted-host <server-ip-or-hostname>:3080"
