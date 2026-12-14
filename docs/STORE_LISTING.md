# Microsoft Store submission kit

Everything Partner Center asks for, ready to paste. The package is `Releases/SpareRoom-1.2.0-x64.msix`, built on Windows by `scripts/pack-msix.ps1 -Version 1.2.0` (unsigned; the Store signs it). Same account and publisher as Wordwright: **Unbound Kite**.

## Before the first upload (once)

1. **Reserve the name:** Partner Center → Apps and games → New product → MSIX or PWA app → **Spare Room**. If it's taken, try **Spare Room Cleaner** and tell Claude which one you got.
2. **Product identity:** Product management → Product identity shows three values. Check them against `packaging/AppxManifest.xml`:
   - `Package/Identity/Name` → `Identity Name` (expected `UnboundKite.SpareRoom`; Partner Center decides the real one)
   - `Package/Identity/Publisher` → `Identity Publisher` (already `CN=785E0A85-0C77-4BFB-8871-297326220CCD`, the same as Wordwright)
   - `Package/Properties/PublisherDisplayName` → already **Unbound Kite**
   The upload is refused if any of the three differ.

## Pricing and availability

| Field | Value |
|---|---|
| Markets | All markets |
| Discoverability | Make this product available and discoverable in the Store |
| Pricing | Free |
| Free trial | No free trial |

## Properties

| Field | Value |
|---|---|
| Category | Utilities & tools |
| Subcategory | (none) |
| Privacy policy URL | Needs a public page. The repo is private, so either make it public (then `https://github.com/Jsingh-26/spare-room#privacy`) or put the README's Privacy section on a public page such as jaspreet-builds.vercel.app |
| Website | jaspreet-builds.vercel.app (or the repo, if it goes public) |
| Support contact info | A support email of yours |
| Product declarations | Leave all unchecked unless you have run an accessibility test |
| System requirements | Windows 10 version 2004 or later, or Windows 11 (x64). Mouse recommended. 4 GB memory recommended |

## Age ratings (IARC questionnaire)

Category **Utility, productivity, communication, or other**. Answers: no violence, no sexual content, no gambling, no user-to-user communication, no sharing of location, no purchase of digital goods, **no collection of personal information**. Expected rating: 3+ / Everyone.

## Packages

Upload `Releases/SpareRoom-1.2.0-x64.msix`. Every new upload needs a higher version than any package uploaded before. Device family: **Desktop** only.

`runFullTrust` is a restricted capability. If Partner Center asks why it is needed, paste:

> Spare Room is a disk cleanup tool. It needs a full-trust desktop process to read the sizes of files in the user's temp, cache, Downloads and Documents folders, to move files the user picks to the Recycle Bin through the Windows shell (SHFileOperation with undo), and to empty the Recycle Bin when the user asks. It removes nothing until the user presses a button, sends the user's own files to the Recycle Bin, and makes no network connections at all.

## Store listing (English, United States)

**Description**

> Spare Room finds space you can get back on your PC and walks you through cleaning it, one clear step at a time.
>
> Press Scan. Spare Room looks through temp files, browser caches, crash reports, duplicate files, empty folders, old downloads, large files, old installers and the Recycle Bin, and shows each one as a circle around a 3D drive.
>
> Then it tells you plainly what is safe. Temp files, caches, crash reports, extra copies of the same file and empty folders are ticked for you: one button cleans them. Everything that is yours, like old downloads and large videos, comes next, one card at a time, with nothing ticked until you choose.
>
> Your own files go to the Recycle Bin, so you can always get them back. One copy of every duplicate always stays.
>
> Private by design. Spare Room makes no network connections at all: no account, no ads, no telemetry, no cloud. It never cleans the registry, uninstalls programs or touches browser logins and history.
>
> By Unbound Kite.

**What's new in this version**

> First release on the Microsoft Store: a guided three-step clean with safe items ready in one click.

**Product features** (one per line)

- Guided three-step clean: scan, safe clean, your picks
- Safe items ticked for you, cleaned with one button
- Your own files are never ticked for you
- Your files go to the Recycle Bin, so you can restore them
- Finds exact duplicates and always keeps one copy
- Clears temp files, browser caches and crash reports
- Finds old downloads, large files and old installers
- 3D view of your drive and what you can free
- No network access, no account, no telemetry
- See your apps by size and spot the often-unneeded ones
- See what starts with Windows
- One-click Microsoft Defender quick scan
- No registry cleaning, nothing risky

**Search terms** (up to 7): disk cleanup · cleaner · free up space · duplicate finder · storage · temp files · junk files

**Short description:** Free up space on your PC, safely and offline.

**Copyright and trademark info:** © 2026 Jaspreet Singh (Unbound Kite)

**Additional licence terms:** leave blank (the Store's standard licence applies).

## Images

| Asset | Requirement | Source |
|---|---|---|
| Screenshots (1–10) | PNG, at least 1366×768 | `packaging/store/screenshots/`, in file order: drive, scan complete, safe to clean, your picks, all done (taken from the Store build's screen, sample data with made-up file names) |
| Store logo | 1:1, 300×300 or larger | Partner Center uses the package tiles in `packaging/Assets/` unless it asks |

## Submission notes for certification

> Spare Room is a disk cleanup app. Open it and press Scan. When the scan finishes it shows "Scan complete", then a "Safe to clean" step with one button for temp files, caches, crash reports, duplicate copies and empty folders. After that, one card at a time asks about the Recycle Bin, old downloads, large files and old installers; nothing on those cards is ticked until the tester ticks it. Personal files are moved to the Recycle Bin, not deleted. The app makes no network connections.
