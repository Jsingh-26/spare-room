#!/usr/bin/env bash
# Fails the build if the app could reach the internet.
set -euo pipefail
cd "$(dirname "$0")/.."
fail=0

echo "1. No HTTP, TLS or socket crates in the Rust build:"
if (cd src-tauri && cargo tree -e normal 2>/dev/null) | grep -iE '^[^a-z]*(reqwest|hyper|ureq|isahc|attohttpc|curl|surf|native-tls|rustls|tungstenite|tauri-plugin-(http|updater|websocket|upload))[ v]'; then
  echo "   FOUND network crates"; fail=1
else
  echo "   none"
fi

echo "2. No web addresses in the app's own screen code (SVG namespace excepted):"
if grep -nE "https?://" ui/*.js ui/*.html ui/*.css | grep -v "www.w3.org/2000/svg"; then
  echo "   FOUND addresses"; fail=1
else
  echo "   none"
fi

echo "3. No fetch, XMLHttpRequest, WebSocket, EventSource or sendBeacon in the screen code:"
if grep -nE "\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b" ui/*.js; then
  echo "   FOUND network calls"; fail=1
else
  echo "   none"
fi

echo "4. The window's content rules block every outside connection:"
grep -o '"csp": "[^"]*"' src-tauri/tauri.conf.json
grep -q "connect-src ipc: http://ipc.localhost;" src-tauri/tauri.conf.json || { echo "   CSP changed"; fail=1; }

exit $fail
