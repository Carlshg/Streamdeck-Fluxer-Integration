# DeckShare for Fluxer

Use a **Stream Deck Neo** or **Stream Deck +** to pick the monitor or window you want to share in a Fluxer desktop call on Windows. The picker uses eight keys. Your usual profile comes back after you share, stop or cancel.

[**Download the Windows plugin**](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/raw/refs/heads/main/out/DeckShare-Fluxer.streamDeckPlugin) · [Windows tests](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/actions/workflows/windows.yml)

![The eight-key picker with example monitor names and a selected game window](out/DeckShare-Preview.png)

## Install

**Updating a Neo from 1.0.0?** Install version 1.0.1 over the original plugin and accept the profile prompt. The previous version used the wrong [Elgato device type](https://docs.elgato.com/streamdeck/sdk/guides/devices/) for the Neo. It showed a warning triangle before it could request the picker. **Check Fluxer** now shows the plugin version and the detected model.

1. Use the latest Elgato Stream Deck app on Windows 10 or 11. The plugin uses Stream Deck’s bundled Node.js 24 runtime and requires Stream Deck 7.1 or later.
2. Double-click the downloaded `.streamDeckPlugin` file and accept the local install. You can inspect the complete source in this repo.
3. Drag **DeckShare for Fluxer → Share Screen** onto one key in your normal profile. Leave **Picker Key** for the bundled layouts.
4. Join a call in the Fluxer Windows app. Leave the app window open with the call controls available. Use **Check Fluxer** in the key settings to test detection without starting a share. The check can restore or bring Fluxer forward.
5. Press your Share Screen key. Accept Stream Deck’s prompt to install the matching picker profile during installation on Neo or on first use on Stream Deck +. If the picker is idle, press the top-left **Share** key.

### Backup Neo layout

If Stream Deck skips the profile prompt and the key still won’t switch layouts, install the plugin first, then download [DeckShare-Neo.streamDeckProfile](https://github.com/Carlshg/Streamdeck-Fluxer-Integration/raw/refs/heads/main/out/DeckShare-Neo.streamDeckProfile). Double-click the profile and select **DeckShare Neo (manual)** in Stream Deck. Press the top-left **Share** key. This separate layout runs the picker directly and stays on its page when finished. Use Stream Deck’s profile menu to return to your usual layout.

## Pick a source

The top row shows up to four sources from Fluxer. The bottom row controls the list.

| Key | What it does |
| --- | --- |
| Cancel | Leaves the picker. If the plugin opened the Fluxer dialog, it tries to dismiss it while Fluxer has focus. |
| Monitors | Shows entire displays. Press again to refresh. |
| Windows | Shows individual application windows. Press again to refresh. |
| Next or Refresh | Cycles through pages, or reloads a single page. |

Tap a source on the top row. It turns green, long titles cycle through the key, and the bottom-right key changes to **Share**. Check the selection in Fluxer, especially if window titles look similar. Tap the selected key again to clear it, or press **Share** to confirm. If a target has changed, choose it again. More than one press is intentional, so opening the list cannot broadcast your screen.

You can choose which tab appears first in the Stream Deck key settings. Fluxer controls audio, resolution, permission prompts and frame rate. **Check Fluxer** on the deck means the result could not be verified. Look at the call before trying again.

To end a broadcast, press your usual **Share Screen** key and then the red **Stop** key. **Back** leaves the existing share running. An idle picker times out after 90 seconds.

## Troubleshooting

- **Open Fluxer / Show Fluxer / Join a call** — Restore the app from the system tray. Join a voice call, close unrelated dialogs and make sure your channel allows screen sharing. Keep the call controls visible.
- **Check access / Focus Fluxer / Helper error** — Run both apps as a normal Windows user. The helper uses Windows PowerShell 5.1 and the desktop .NET Framework. If your PC blocks PowerShell or in-memory compilation, use Fluxer’s own picker and leave the security policy in place.
- **Check picker / Pick again** — The current app may use different control names, the selected tab or window may have changed, or Windows accessibility may be unavailable. Retry with Fluxer visible. This version recognizes English and German controls in the desktop app.
- **No picker profile** — Try the [backup Neo layout](#backup-neo-layout). Alternatively, fill a separate 4 × 2 page with eight **Picker Key** actions. Press the top-left key to open the picker and navigate away manually when done.
- If a Fluxer dialog remains open after **Cancel**, dismiss it with Escape in Fluxer. The plugin leaves a previously open picker alone.

## How it works

The Stream Deck plugin runs locally. Windows PowerShell compiles the bundled [Windows helper](dev.deckshare.fluxer.sdPlugin/bin/WindowsBridge.cs) in memory for the picker session. The helper reads accessibility controls in Fluxer and uses Windows UI Automation to activate the named tabs and buttons. A share requires a separate confirmation and a fresh match on the tab, button identity and label. It never clicks fixed coordinates.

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

The Node tests use Node.js 24. Windows-only tests compile the real helper and exercise its UI Automation methods against a local WPF test window. The Windows workflow also runs the test against English and German controls in an Electron 44.10.0 window. To run that variant locally on Windows, install the same Electron version and set `DECKSHARE_TEST_ELECTRON=1` for the Windows test. The fixtures have no media capture functionality. The package test launches the extracted plugin against a local mock Stream Deck host and a simulated Fluxer bridge. A real device and call are still needed to verify the complete experience.

To regenerate artwork, run the visual checks or validate the manifest with Elgato’s CLI, install the development dependencies separately.

```sh
npm install --no-save --no-package-lock sharp@0.35.6
node build/images.js
node build/preview.js
node --test tests/ui.test.cjs
python build/profiles.py
npm exec --yes --package=@elgato/cli@1.10.8 -- streamdeck validate dev.deckshare.fluxer.sdPlugin --no-update-check
```

For a manual check, start in a private call with an innocuous window. Confirm that tapping a source only highlights it. Cancel once, then reopen, select that window and confirm **Share**. Check the preview and stop through the deck. Verify a whole monitor separately when it is safe to show its contents.
