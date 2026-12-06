#!/usr/bin/env bash
set -euo pipefail

mode=$1
server_pid=
cleanup() {
  if [[ -n "$server_pid" ]]; then kill "$server_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT

if [[ "$mode" == casparcg ]]; then
  mkdir -p "$CASPAR_WORK"/{media,log,data,template,cef}
  cat > "$CASPAR_WORK/casparcg.config" <<'CASPAR'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <paths>
    <media-path>media/</media-path><log-path>log/</log-path>
    <data-path>data/</data-path><template-path>template/</template-path>
  </paths>
  <html><remote-debugging-port>8083</remote-debugging-port><enable-gpu>false</enable-gpu><cache-path>cef/</cache-path></html>
  <ndi><auto-load>false</auto-load></ndi>
  <channels>
    <channel><video-mode>1080p2500</video-mode><consumers><screen><windowed>true</windowed><interactive>false</interactive></screen></consumers></channel>
  </channels>
  <controllers><tcp><port>5250</port><protocol>AMCP</protocol></tcp></controllers>
</configuration>
CASPAR
  caspar=$(command -v casparcg || command -v casparcg-server || dpkg -L casparcg-server-2.5 | grep -m1 -E '/(casparcg|casparcg-server)$')
  test -x "$caspar"
  cp "$CASPAR_WORK/casparcg.config" "$RECEIVING_OUTPUT/"
  export LIBGL_ALWAYS_SOFTWARE=1
  (
    cd "$CASPAR_WORK"
    exec xvfb-run -a -s '-screen 0 1920x1080x24 +extension GLX' bash -c 'glxinfo -B; exec "$1" casparcg.config' bash "$caspar"
  ) > "$RECEIVING_OUTPUT/caspar-host.log" 2>&1 &
  server_pid=$!
elif [[ "$mode" == ograf ]]; then
  (
    cd "$OGRAPHOST"
    exec yarn start
  ) > "$RECEIVING_OUTPUT/ograf-host.log" 2>&1 &
  server_pid=$!
else
  exit 2
fi
node scripts/real-receiving-probe.mjs "$mode"
