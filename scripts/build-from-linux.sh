#!/usr/bin/env bash
# Builds the Windows installer and portable zip on Linux (used while GitHub Actions is unavailable).
# Needs: rustup target x86_64-pc-windows-gnu, mingw-w64, nsis, node.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/verify-offline.sh
cd src-tauri
npx --yes @tauri-apps/cli@2 build --target x86_64-pc-windows-gnu
R=target/x86_64-pc-windows-gnu/release
mkdir -p ../dist/portable
cp "$R"/bundle/nsis/*-setup.exe ../dist/
cp "$R/spare-room.exe" "../dist/portable/Spare Room.exe"
cp "$R/WebView2Loader.dll" ../dist/portable/   # the GNU build loads WebView2 through this Microsoft DLL
(cd ../dist/portable && zip -q -9 ../Spare-Room-portable.zip "Spare Room.exe" WebView2Loader.dll)
# Proof of no network code: the exe must not import any networking DLL.
if x86_64-w64-mingw32-objdump -p "$R/spare-room.exe" | grep -iE "DLL Name: (ws2_32|wininet|winhttp|urlmon|wsock32|dnsapi|iphlpapi)"; then
  echo "Network DLL imported"; exit 1
fi
echo "Built into dist/"
