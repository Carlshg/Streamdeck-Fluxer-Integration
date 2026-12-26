# DeckShare for Fluxer

Use a **Stream Deck Neo** or **Stream Deck +** to pick the monitor or window you want to share in a Fluxer desktop call on Windows. The picker uses eight keys. Your usual profile comes back after you share, stop or cancel.

[**Download the Windows plugin**](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/raw/refs/heads/main/out/DeckShare-Fluxer.streamDeckPlugin) · [Windows tests](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/actions/workflows/windows.yml)

![The eight-key picker with example monitor names and a selected game window](out/DeckShare-Preview.png)

## Install

**Updating to 1.1.1?** Double-click the new installer, accept the update and keep your existing keys. For fullscreen games, follow [While gaming](#while-gaming) once. **Check Fluxer** shows the installed version and detected device. If you're upgrading from 1.0.0, accept the Neo profile prompt to get the corrected layout.

1. Use the latest Elgato Stream Deck app on Windows 10 or 11. The plugin uses Stream Deck’s bundled Node.js 24 runtime and requires Stream Deck 7.1 or later.
2. Double-click the downloaded `.streamDeckPlugin` file and accept the local install. You can inspect the complete source in this repo.
3. Drag **DeckShare for Fluxer → Share Screen** onto one key in your normal profile. Leave **Picker Key** for the bundled layouts.
4. Join a call in the Fluxer Windows app. Leave the app window open with the call controls available. Use **Check Fluxer** in the key settings to test detection without starting a share.
5. Press your Share Screen key. Accept Stream Deck’s prompt to install the matching picker profile during installation on Neo or on first use on Stream Deck +. If the picker is idle, press the top-left **Share** key.

### While gaming

If Fluxer stays visible on another monitor, use the normal launcher. For a game that completely covers Fluxer, set up the gaming shortcut first.

1. With Fluxer open, select **Share Screen** in the Stream Deck editor. Click **Create gaming shortcut** once.
2. Quit Fluxer completely, including its system tray icon. Open **Fluxer (DeckShare)** from your desktop. Use this shortcut whenever you launch Fluxer to play.
3. Join the call and leave the window open and unminimized behind your game. Use **Share Screen**, pick **Monitors** or **Windows**, select a source and confirm with the green **Share** key.

The separate shortcut starts the same installed app with `--disable-backgrounding-occluded-windows`. This keeps Electron updating its controls when covered and may use more resources. It leaves your original shortcuts and startup settings alone. You can delete the new shortcut and restart Fluxer normally at any time.

If Windows blocks shortcut creation, make a copy of your Fluxer shortcut. In its Properties, append a space and `--disable-backgrounding-occluded-windows` after the closing quote of the executable in **Target**. Quit the app completely before using the copy.

DeckShare checks the named controls without switching to Fluxer. Fluxer may display its picker on a second monitor. Complete any first-time Stream Deck or screen capture permission prompts before playing.

### Backup Neo layout

If Stream Deck skips the profile prompt and the key still won’t switch layouts, install the plugin first, then download [DeckShare-Neo.streamDeckProfile](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/raw/refs/heads/main/out/DeckShare-Neo.streamDeckProfile). Double-click the profile and select **DeckShare Neo (manual)** in Stream Deck. Press the top-left **Share** key. This separate layout runs the picker directly and stays on its page when finished. Use Stream Deck’s profile menu to return to your usual layout.

## Pick a source

The top row shows up to four sources from Fluxer. The bottom row controls the list.

| Key | What it does |
| --- | --- |
| Cancel | Leaves the picker. If DeckShare opened the dialog, it tries to use the same picker’s accessible Dismiss control. |
| Monitors | Shows entire displays. Press again to refresh. |
| Windows | Shows individual application windows. Press again to refresh. |
| Next or Refresh | Cycles through pages, or reloads a single page. |

Tap a source on the top row. It turns green, long titles cycle through the key, and the bottom-right key changes to **Share**. Read the full name on the deck before confirming. If two titles look identical, verify them in Fluxer first. Tap the selected key again to clear it, or press **Share** to confirm. If a target has changed, choose it again. Opening the list cannot broadcast your screen.

You can choose which tab appears first in the Stream Deck key settings. Fluxer controls audio, resolution, permission prompts and frame rate. **Check Fluxer** on the deck means the result could not be verified. Look at the call before trying again.

To end a broadcast, press your usual **Share Screen** key and then the red **Stop** key. **Back** leaves the existing share running. An idle picker times out after 90 seconds.

## Troubleshooting

- **Gaming shortcut** — Fully quit Fluxer from the system tray and launch **Fluxer (DeckShare)** as described [above](#while-gaming), or keep Fluxer visible on a second display. The plugin stops if it cannot verify a fully covered window is ready for background control.
- **Shortcut already exists** — DeckShare never replaces an existing shortcut. If an app update moved the executable, remove the old DeckShare shortcut and create it again.
- **Open Fluxer / Show Fluxer / Restore Fluxer / Join a call** — Open the app from the taskbar or system tray. Join a voice call, close unrelated dialogs and make sure your channel allows screen sharing. Leave the call controls available behind your game.
- **Check access / Helper error** — Run both apps as a normal Windows user. The helper uses Windows PowerShell 5.1 and the desktop .NET Framework. If your PC blocks PowerShell or in-memory compilation, use Fluxer’s own picker and leave the security policy in place.
- **Check picker / Pick again** — The current app may use different control names, the selected tab or window may have changed, or Windows accessibility may be unavailable. Retry with Fluxer visible. This version recognizes English and German controls in the desktop app.
- **No picker profile** — Try the [backup Neo layout](#backup-neo-layout). Alternatively, fill a separate 4 × 2 page with eight **Picker Key** actions. Press the top-left key to open the picker and navigate away manually when done.
- If a Fluxer dialog remains open after **Cancel**, dismiss it with Escape in Fluxer. The plugin leaves a previously open picker alone.

## How it works

The Stream Deck plugin runs locally. Windows PowerShell compiles the bundled [Windows helper](dev.deckshare.fluxer.sdPlugin/bin/WindowsBridge.cs) in memory for the picker session. The helper reads accessibility controls in Fluxer and uses Windows UI Automation to activate the named tabs and buttons. A share requires a separate confirmation and a fresh match on the tab, button identity and label. For background presses, it disables automatic UI Automation focus and briefly applies the Windows no-activation style to the Fluxer window. It restores the style after each action and includes a timeout for a stalled control. It never clicks fixed coordinates, moves your mouse or sends keyboard shortcuts. For fully covered windows it checks the Fluxer process’s launch arguments locally for the gaming flag. Those arguments are never logged or sent to the deck.

Window titles are sent to the local Stream Deck app for display. The plugin has no API token, external network service, screenshot capture or persistent title log. Stream Deck connects to the plugin over its standard loopback WebSocket. Fluxer itself captures and transmits the selected source. Treat titles visible on the hardware and in the Stream Deck editor as private.

The integration depends on [Fluxer’s desktop picker](https://github.com/fluxerapp/fluxer/blob/main/fluxer_app/src/features/voice/components/modals/ScreenSharePickerModal.tsx) and [Stream Deck profiles](https://docs.elgato.com/streamdeck/sdk/guides/profiles/). Changes to desktop accessibility labels or layout may require updates. This is an independent plugin.

## Build and test

The repository includes the generated PNGs. Rebuild the profiles and installer with Python 3.10 or later from the repository root.

```sh
python build/profiles.py
node --test tests/picker.test.js tests/windows.test.cjs
npm install --no-save --no-package-lock @elgato/schemas@0.7.1
node --test tests/device-types.test.mjs
python -m pip install websockets==16.0
python tests/package_test.py
```

The Node tests use Node.js 24. Windows-only tests compile the real helper and exercise its UI Automation methods against a local WPF test window. The Windows workflow also exercises English and German controls in Electron 44.10.0 behind a second window. A separate foreground process detects any loss of focus or stray Escape input. These tests cover a partially exposed call, a fully covered call started with the gaming option, setup warnings on ordinary launches, and shortcut creation inside a temporary folder. To run that variant locally on Windows, install the same Electron version and set `DECKSHARE_TEST_ELECTRON=1` for the Windows test. The fixtures have no media capture functionality. The package test launches the extracted plugin against a local mock Stream Deck host and a simulated Fluxer bridge. A real device and call are still needed to verify the complete experience.

To regenerate artwork, run the visual checks or validate the manifest with Elgato’s CLI, install the development dependencies separately.

```sh
npm install --no-save --no-package-lock sharp@0.35.6
node build/images.js
node build/preview.js
node --test tests/ui.test.cjs
python build/profiles.py
npm exec --yes --package=@elgato/cli@1.10.8 -- streamdeck validate dev.deckshare.fluxer.sdPlugin --no-update-check
```

For a manual check, join a private call and cover Fluxer with a harmless window such as a blank editor. Keep typing while selecting and cancelling a source on the deck. Verify the editor keeps receiving input. Reopen, select the editor and confirm **Share**. Check the preview and stop through the deck. Verify a whole monitor separately when it is safe to show its contents.
