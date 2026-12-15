# DESIGN.md: Spare Room
Direction: Keynote stage · reference: Craft Studio Style Atlas "Product Launch Reveal" · anti-references: CCleaner-style tabbed utility, settings-page list of checkboxes
Theme: dark · audience mode: Operate
Colour: ground #040506 · ink #F4F2EE · muted #9A9FA8 · selection amber #FFB25B → #FF8A3D · done mint #7EE3B9
Type: Onest 400/500/600/800 (bundled) · numbers tabular
Layout: one 3D glass drive centre stage on a reflective floor; categories are icon circles orbiting it; one number, one line, one button; details in a glass drawer from the right
Motion: rim light finds the drive on launch; scan ring sweeps while scanning; circles arrive with a back-out ease; picked circles fly into the drive on Clean; particle burst and mint +GB on done. Honors reduced motion.
Signature move: the drive's amber band is the junk; it drains as you clean.
Voice: "found · tap a circle to choose" · banned: "optimize", "boost", "speed up your PC"
Always: nothing ticked by default; say where files go (Recycle Bin or deleted for good) · Never: network calls, registry cleaning, scare text

## Guided flow (1.1.0)

Four steps, shown as a small step bar at the top: Scan, Safe clean, Your picks, Done.

1. **Scan.** Coloured light drifts behind the stage and the circles orbit the drive while it looks.
2. **Scan complete.** The orbit stops, the colour fades out, a mint ring sweeps the floor and a large check sits on the drive. The number turns mint. It moves on by itself after about three seconds, or on Next.
3. **Safe to clean.** The safe circles settle on a front arc, all ticked. One big mint button cleans them; Review opens a card to untick any.
4. **Your picks.** One card at a time flips in from the right: Recycle Bin first, then old downloads, large files, old installers. Nothing on these cards is ticked. Skip or clean, and the next card turns in.
5. **Done.** The total freed, what waits in the Recycle Bin, and Scan again.

## Icons beside the jar (1.2.0)

The circling icons are gone. Each category has a fixed place and its own colour: the safe ones on the left of the jar, the ones you decide on the right. Grey means nothing found (or not scanned yet); a coloured icon grows with how much it holds. While cleaning, each icon shrinks and streams coloured particles into the jar, with a countdown of what's left, for at least three seconds so the change is visible. The header has three tools: Apps, Startup and Virus check, each a card with an Explorer-style sortable list.

## 1.3.0

- Start screen: the scan waits for the big Start cleaning button; small round buttons below it open Apps, Startup, Virus check and Auto clean.
- Each category sends its own shapes into the jar while cleaning: temp scraps with a clock, mini browser windows, scuttling bugs, twin pages, flapping folders, cogs, update packets, crumpled paper, pages with a download arrow, heavy GB blocks, taped boxes. The jar's fill takes the colour of what is pouring in and glows as things land.
- Confetti in the category colours when each section finishes, and a bigger burst on the Done screen.

## 1.4.0

- **Recycle Bin, fixed.** In 1.3 the bin card came first among your picks, so everything picked after it (downloads, large files, installers) landed in the bin and the next scan found it again. Empty folders also went to the bin on every clean, including Auto clean. Now the bin card comes last and shows what it holds right now, empty folders are removed directly, and emptying is checked against Windows' own count afterwards. The Done screen says what still waits in the bin, with an Empty button, and names any section whose files were in use.
- **Layout.** The jar is fitted between the top bar and the headline for the window it is in (any size, 100% to 150% scaling). The icons beside it get more columns or get smaller when space is short, and beside an open card they move into the free space. Flying shapes and confetti are clipped below the top bar. The window fits itself to the screen at start.
- **Shapes.** Each section's shape is about twice as big and flies for about 1.7 s, one section at a time in turns, with a dark halo so it reads on the glass. The old orange point fountain is gone.
- **Settings.** Start with Windows (opens minimised), desktop shortcut, taskbar pin steps. Shown once on first run.
