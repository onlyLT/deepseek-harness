#!/usr/bin/env bash
# Install the packed meridian profile on an offline Linux server.
#
#   sudo bash install.sh --trusted-host <ip-or-hostname>:3080 [options]
#
# Run it from the directory that holds the files pack-offline.sh produced
# (dsh-meridian-<os>-<arch>.tar.gz, node-v*.tar.xz, cordis.patch.yml,
# settings.yaml, dsh-meridian.service, SHA256SUMS). It is idempotent: a second
# run upgrades the application tree and leaves DSH_HOME untouched.
#
# Options:
#   --trusted-host <authority>   address users type into the browser (host or
#                                host:port); repeatable. Required on first install.
#   --app-dir <dir>              application tree           (default /opt/dsh)
#   --node-dir <dir>             Node.js runtime            (default /opt/node)
#   --home <dir>                 DSH_HOME                   (default /var/lib/dsh/home)
#   --user <name>                service account           (default dsh)
#   --presets <dir>              a copy of your ~/.dsh/.agent-presets to seed
#                                the server's DSH_HOME on first install
#   --cards <dir>                a copy of your ~/.dsh/meridian/cards to seed
#   --no-start                   install but do not enable/start the service

set -euo pipefail

app_dir=/opt/dsh
node_dir=/opt/node
home_dir=/var/lib/dsh/home
user=dsh
presets=""
cards=""
start=1
trusted=()

while [ $# -gt 0 ]; do
  case "$1" in
    --trusted-host) trusted+=("$2"); shift 2 ;;
    --app-dir) app_dir=$2; shift 2 ;;
    --node-dir) node_dir=$2; shift 2 ;;
    --home) home_dir=$2; shift 2 ;;
    --user) user=$2; shift 2 ;;
    --presets) presets=$2; shift 2 ;;
    --cards) cards=$2; shift 2 ;;
    --no-start) start=0; shift ;;
    -h | --help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "install: unknown option $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" = 0 ] || { echo "install: run as root (sudo)" >&2; exit 1; }
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd "$here"

app_tar=$(ls dsh-meridian-*.tar.gz 2>/dev/null | head -n 1 || true)
node_tar=$(ls node-v*.tar.xz 2>/dev/null | head -n 1 || true)
[ -n "$app_tar" ] || { echo "install: no dsh-meridian-*.tar.gz in $here" >&2; exit 1; }
[ -n "$node_tar" ] || { echo "install: no node-v*.tar.xz in $here" >&2; exit 1; }
for f in cordis.patch.yml settings.yaml dsh-meridian.service; do
  [ -f "$f" ] || { echo "install: $f is missing from $here" >&2; exit 1; }
done

if [ -f SHA256SUMS ]; then
  echo "==> verifying checksums"
  sha256sum -c SHA256SUMS
fi

# Refuse a package built for another CPU.
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) arch=$(uname -m) ;;
esac
case "$app_tar" in
  *"-linux-$arch.tar.gz") ;;
  *) echo "install: $app_tar was not built for linux-$arch; rebuild on a matching machine" >&2; exit 1 ;;
esac

echo "==> service account $user"
id "$user" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$(dirname "$home_dir")" --shell /usr/sbin/nologin "$user"

echo "==> Node.js into $node_dir"
rm -rf "$node_dir.new"
mkdir -p "$node_dir.new"
tar -C "$node_dir.new" --strip-components=1 -xJf "$node_tar"
rm -rf "$node_dir"
mv "$node_dir.new" "$node_dir"
"$node_dir/bin/node" --version

echo "==> application into $app_dir"
rm -rf "$app_dir.new"
mkdir -p "$app_dir.new"
tar -C "$app_dir.new" --strip-components=1 -xzf "$app_tar"
[ -f "$app_dir.new/apps/cli/lib/bin.js" ] || { echo "install: the archive has no apps/cli/lib/bin.js" >&2; exit 1; }
if [ -d "$app_dir" ]; then
  systemctl stop dsh-meridian 2>/dev/null || true
  rm -rf "$app_dir.old"
  mv "$app_dir" "$app_dir.old"
fi
mv "$app_dir.new" "$app_dir"
chown -R root:root "$app_dir"
rm -rf "$app_dir.old"

echo "==> DSH_HOME at $home_dir"
first_install=0
[ -d "$home_dir" ] || first_install=1
mkdir -p "$home_dir"
if [ ! -f "$home_dir/cordis.patch.yml" ]; then
  cp cordis.patch.yml "$home_dir/cordis.patch.yml"
else
  echo "    keeping existing $home_dir/cordis.patch.yml (new copy at cordis.patch.yml.new)"
  cp cordis.patch.yml "$home_dir/cordis.patch.yml.new"
fi
if [ ! -f "$home_dir/settings.yaml" ]; then
  cp settings.yaml "$home_dir/settings.yaml"
else
  echo "    keeping existing $home_dir/settings.yaml (new copy at settings.yaml.new)"
  cp settings.yaml "$home_dir/settings.yaml.new"
fi
if [ ! -f "$home_dir/.env" ]; then
  # The OpenAI-compatible client always sends a bearer token; a server that
  # checks none still needs a non-empty placeholder.
  printf 'INTRANET_LLM_API_KEY=change-me\n' > "$home_dir/.env"
fi
if [ -n "$presets" ]; then
  mkdir -p "$home_dir/.agent-presets"
  cp -a "$presets/." "$home_dir/.agent-presets/"
fi
if [ -n "$cards" ]; then
  mkdir -p "$home_dir/meridian/cards"
  cp -a "$cards/." "$home_dir/meridian/cards/"
fi
chown -R "$user:$user" "$(dirname "$home_dir")"
chmod 700 "$home_dir"
chmod 600 "$home_dir/.env"

echo "==> systemd unit"
unit=/etc/systemd/system/dsh-meridian.service
if [ ${#trusted[@]} -eq 0 ]; then
  if [ -f "$unit" ]; then
    trusted_args=$(sed -n 's/^ExecStart=.*--trusted-host \(.*\)$/\1/p' "$unit")
  fi
  [ -n "${trusted_args:-}" ] || { echo "install: --trusted-host is required on first install (the address users type into the browser)" >&2; exit 1; }
else
  trusted_args=${trusted[*]}
fi
sed -e "s|<APP_DIR>|$app_dir|g" \
    -e "s|<NODE_DIR>|$node_dir|g" \
    -e "s|<DSH_HOME>|$home_dir|g" \
    -e "s|<TRUSTED_HOST>|$trusted_args|g" \
    -e "s|^User=.*|User=$user|" \
    -e "s|^Group=.*|Group=$user|" \
    dsh-meridian.service > "$unit"
systemctl daemon-reload

echo "==> smoke test: compose the meridian profile as $user"
sudo -u "$user" env DSH_HOME="$home_dir" PATH="$node_dir/bin:$PATH" \
  "$node_dir/bin/node" "$app_dir/apps/cli/lib/bin.js" --profile meridian --dump-config >/dev/null

if [ "$start" = 1 ]; then
  systemctl enable --now dsh-meridian
  systemctl restart dsh-meridian
  sleep 3
  systemctl --no-pager --lines=20 status dsh-meridian || true
fi

cat <<EOF

Installed.
  application : $app_dir
  node        : $node_dir
  DSH_HOME    : $home_dir
  unit        : $unit

Next:
  1. Edit $home_dir/settings.yaml — baseURL, model id and context window of the intranet model server.
  2. Edit $home_dir/.env if the model server checks an API key.
  3. Read the login URL from the journal and hand it to users with the server address in place of 127.0.0.1:
       journalctl -u dsh-meridian -n 50 | grep 'dsh web:'
EOF
if [ "$first_install" = 1 ] && [ -z "$presets" ]; then
  echo "  4. settings.yaml names the preset 'tizhi'; copy your .agent-presets into $home_dir/.agent-presets or remove the agent-presets section."
fi
