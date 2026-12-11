# Poker Night

A blind clock and a ledger for poker nights, shown on a TV from one laptop: players, buy-ins and rebuys, chip counts, settle-up, the season table, optional player photos, and backup to a file. It is a static page: no server, no build step, nothing is downloaded when it runs.

## How to open it

1. Double-click `launch.bat`. It opens `index.html` from this folder in Chrome, or in Edge if Chrome is not installed.
2. Press `F11` for full screen.

Or open `index.html` yourself in Chrome or Edge. Firefox and Safari are not supported.

Use the same browser and the same browser profile every time. The saved night lives in that browser's local storage, so another browser, another profile or a private window starts empty.

## Using the clock

- **New Night** asks for the buy-in (default 20 EUR), the starting chips (default 5,000), the level length (default 15 minutes) and the blind table. The chip value shows as you type. Press **Start Night**.
- **Start Clock**, **Pause**, **Resume**, **Next Level** and **Previous Level** run the clock. A level change flashes the new blinds for 10 seconds and plays a short beep.
- **Edit Blinds** changes the blind table during the night. A change applies at once, including to the level being played.
- The bar along the bottom shows whether sound is unlocked, whether the screen is being kept awake, and when the night was last saved. **Test Sound** plays the beep. **TV margin** pulls the picture in from the edges (0 to 12 percent) for a TV that crops the image.
- **Theme** in **Settings** sets the colours: Noir (near-black with brass, the default), Felt (deep green), Ivory (light, for a bright room) or Midnight (ink blue). Press a swatch and the whole page changes at once; the choice is remembered in this browser with the other display settings, and a theme name the page does not know falls back to Noir.
- Sound stays locked until the first click or key press on the page, which is a browser rule. Starting the night counts.

## Reopening the last closed night

If a night was closed too soon or a chip count was wrong, **Settle Up** has **Reopen This Night**, and so does **Last Night** in the bar along the bottom. It asks once, in plain words: the night goes back to the table with the clock **paused** where it stopped, every buy-in, bust and chip count stays exactly as it was, and the night is **not counted in the season until you close it again**. While it is open again, a large banner on the Table and Close screens says so ("Reopened", "Not in the season yet"), big enough to read from across the room. Fix the count or pick the payout mode again and close it as usual: the settle-up and the season then show the new numbers.

Only the night that was closed most recently can be reopened. It cannot be reopened while another night with players in it is in progress: the button is greyed out and the screen says why (close that night first, or undo everything in it). A night you started and left empty is simply dropped when you reopen the last one, and the dialog says so. A night that was closed with nobody in it (started by mistake) is kept, but it is never "the last night": **Last Night**, **Reopen This Night** and the season all skip it and use the last night that had players. A reopened night survives a crash like any other night.

## If the browser closes or crashes

Open the page again. The night comes back with the clock **paused** at the last saved time and a **Resume** button; nothing runs by itself while the page was closed.

The page saves on every change, every 2 seconds while the clock runs, and when the tab is hidden or closed. Each save goes to two places in the browser: local storage, and a second copy in IndexedDB.

- After a normal close nothing is lost.
- After a crash or a killed browser, up to about 2 seconds of clock time can be missing (ten hard kills in Chrome and Edge came back at most 2 seconds behind). Chrome and Edge write local storage to disk late, which is why the second copy exists. When the page had to use it, a notice at the top says "The latest saved copy was restored". If a night was open, check the clock and the blinds, then press **Dismiss**.

## Player photos

A photo is optional. After adding a player, press **Take Photo**: the preview shows the laptop's webcam, **Capture** takes the picture, then **Use This Photo**, **Retake** or **Skip**. The browser asks once for permission to use the camera; if it is blocked or there is no webcam, a short message says so and the player shows their initials. The night never waits for a photo.

The photo is about 256 x 256 pixels and is kept on this laptop for every future night, one per player, outside the saved night. Tap a player's picture on the table screen to retake or remove it. Photos show on the table, the settle-up and the season table. A photo is also copied into a second place in the browser (IndexedDB) the moment it is taken, so it is still there if the browser is killed right after the picture; the next start puts it back.

## Backup and restore

**Settings** has **Download Backup**. It saves one file named like `poker-night-backup-2026-12-18-2130.json` with every player, night, season total and photo. The browser puts it in its download folder, which is **Downloads** unless the browser is set to ask. When a night is closed, the settle-up screen offers the same button, and the **Close** screen has **Download Backup Before Closing** next to Close Night, with a line that says whether a backup was saved since the page was opened. It never blocks closing a night.

**Copy the file off the laptop** (a USB stick, or email it to yourself). A backup that only sits in Downloads is lost with the laptop. Do this after every night.

To restore, open **Settings**, press **Restore From File**, and choose the file. The page checks it, shows what is in this browser now next to what the backup holds, and replaces everything only after you type `RESTORE`. This also works on a new laptop, a new browser profile, or after clearing all site data: the season table and the photos come back as they were.

## Only one tab

Two tabs running the same night would overwrite each other. The second tab shows a warning and does nothing until you press **Use This Tab Instead**, which stops the first tab.

## Pre-game checklist

Do this on the table laptop, on the day, before the guests arrive.

- [ ] Laptop on the charger, charger plugged in.
- [ ] TV connected, display mode **Duplicate**, resolution 1920 x 1080.
- [ ] Power plan: the screen never turns off and the laptop never sleeps while on the charger. Closing the lid does nothing (or the TV is not mirrored from this laptop).
- [ ] Notifications off (focus assist or do not disturb), so nothing pops up over the clock.
- [ ] Open `launch.bat`. One window, one tab, not a private window.
- [ ] Browser setting: site data and cookies are **not** cleared when the browser closes.
- [ ] Press **Test Sound**. Turn the laptop volume up until the far end of the table hears it.
- [ ] Look at the TV from the far end of the table. If the edges are cut off, raise **TV margin** until all four corners of the picture are visible.
- [ ] Plan B is in the bag (below).

## Plan B

If the laptop, the TV or the page misbehaves, do not debug during the game. Switch to:

- a paper ledger: one line per buy-in or rebuy, with the time and the initials of the player;
- a timer on a phone for the levels, with the blind table written on paper;
- a calculator for the settle-up at the end.

Everything that happened in the app is still in the browser afterwards, so nothing is lost by switching.

## Developing

Needs Node 20 or later, for the tests only.

    node --test

Layout:

    index.html            the page; scripts load in a fixed order
    launch.bat            opens index.html in Chrome, else Edge
    vendor/               Vue 3 (global build), see vendor/README.md
    src/core/             pure logic, no browser, no clock; covered by tests/
    src/shell/            storage, photos, camera, backup, store, tab guard, clock driver, formatting
    src/ui/               screens and components; they compute nothing, every number comes from core
    src/main.js           starts the app once everything has loaded
    styles/tv.css         the one stylesheet, designed for 1920 x 1080 and scaled
    tests/                node --test

Use only fake data (players A to E) when testing.
