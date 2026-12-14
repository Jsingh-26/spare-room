# Microsoft Store release plan (v1.2.0)

Same route as Wordwright, same Partner Center account, publisher **Unbound Kite**.

## Where things stand

- Ready: Store manifest (`packaging/AppxManifest.xml`), tiles (`packaging/Assets/`), packing script (`scripts/pack-msix.ps1`), listing kit (`docs/STORE_LISTING.md`), privacy text (README#privacy), screenshots (`packaging/store/screenshots/`).
- Not done yet: the .msix itself, and the Windows App Certification Kit run. Both need Windows: GitHub Actions on this account is stopped by a billing problem, and the Linux build can't pack an MSIX.

## How this differs from Wordwright

- Built on Linux with the GNU toolchain while Actions is down, so the app ships `WebView2Loader.dll` beside the exe. The MSIX script copies it in.
- The repo is private, so the privacy policy needs a public home (make the repo public, or put the Privacy section on jaspreet-builds.vercel.app).
- A Store app can't ask for admin rights or change other apps, so the Store build leaves out Windows temp and Update files, and its Apps and Startup lists open Windows Settings to make changes. The website installer does both directly.
- Wordwright was certified after one refusal (`unvirtualizedResources`). Spare Room declares only `runFullTrust`.

## Steps

1. **You: test 1.2.0 on your laptop** with the installer from the website build. Scan, clean the safe items, skip the picks. Tell Claude anything that looks wrong.
2. **You: reserve the name** in Partner Center (Apps and games → New product → MSIX or PWA app → Spare Room) and read Product management → Product identity. Send the three values.
3. **Claude: stamp the identity** into the manifest if it differs from `UnboundKite.SpareRoom`.
4. **Build the package on Windows.** Either fix GitHub billing or make the repo public, and the `store-package` job builds the .msix and runs the certification kit; or run `scripts/pack-msix.ps1 -Version 1.2.0` on your laptop (needs the Windows SDK).
5. **Claude: fill the listing** from `docs/STORE_LISTING.md`, with you signed in.
6. **You: answer the age-rating questions and declarations, and press Submit.**
7. Certification usually takes 1 to 3 working days.
