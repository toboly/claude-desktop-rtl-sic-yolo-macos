# Claude Desktop — RTL + SIC + YOLO (macOS)

> macOS companion to [GuyRonnen's Windows version](https://github.com/GuyRonnen/rtl-for-vs-code-agents)

![Toolbar showing SIC and YOLO buttons](screenshots/toolbar.png)

Adds three features to [Claude Desktop](https://claude.ai/download) on macOS via ASAR injection:

| Feature | Description |
|---------|-------------|
| **RTL** | Auto-detects Hebrew/Arabic → right-to-left text direction in all messages, with user message bubbles aligned to the right |
| **SIC** | **S**earch **I**n **C**onversation — find any text in the current chat |
| **YOLO** | Auto-approve permission prompts with a configurable countdown timer |

---

## Requirements

- macOS (Intel or Apple Silicon)
- [Node.js](https://nodejs.org) v12 or later — check with `node --version`
- [Claude Desktop](https://claude.ai/download) installed at `/Applications/Claude.app`

> No `sudo`, no Homebrew, no Xcode required.

---

## Quick Install

> ⚠️ **Close Claude Desktop completely before running** (Quit, not just minimize)

```bash
git clone https://github.com/toboly/claude-desktop-rtl-sic-yolo-macos.git
cd claude-desktop-rtl-sic-yolo-macos
bash install.sh
```

That's it. Claude will reopen with the features active.

---

## What Gets Installed

- `~/claude-desktop-patch/` — patch files and backup
- `~/Library/LaunchAgents/com.claude.rtl.patcher.plist` — auto-repatch watcher

---

## How It Works

Claude Desktop is an Electron app. Its JavaScript is packed inside an ASAR archive at:
`/Applications/Claude.app/Contents/Resources/app.asar`

The patcher:
1. **Disables the Electron ASAR integrity fuse** in the app binary (prevents crash on ASAR modification)
2. **Extracts the ASAR**, injects the JS payload into all preload scripts (`.vite/build/*.js`)
3. **Repacks**, updates the SHA-256 hash in `Info.plist`, re-signs with an ad-hoc signature
4. **Installs a launchd watcher** that auto-repatches whenever Claude updates

> No `sudo` is needed because `/Applications/Claude.app` is owned by the current user on a standard macOS installation.

### Architecture note

Claude Desktop loads its UI from `https://claude.ai` inside an Electron WebContentsView.
The preload scripts (`.vite/build/mainView.js`, `mainWindow.js`, etc.) run in that webview's context
and have full DOM access — that's where the JS payload executes.

### RTL Bubble Alignment (Code View)

In Code view, the chat is rendered from a remote `claude.ai/epitaxy` page (not local HTML).
Hebrew user message bubbles were stuck on the **left** side because the message row uses
`justify-content: flex-start` by default.

The patch walks up from each `p[dir="rtl"]` element to find the `group/msg` flex container
(no dependency on `epitaxy-user-enter`, which only exists on newly sent messages — not
on history-loaded ones). It then applies a **3-layer approach** to survive React re-renders
during streaming:

1. **Layer 1 — `data-rtl-bubble` attribute** on the `group/msg` container. React doesn't
   strip `data-*` attributes it didn't create, so this persists across re-renders.
2. **Layer 2 — inline styles**: `justify-content: flex-end`, `margin-left: auto`, and
   `align-items: flex-end` push the bubble flush-right, aligned with Claude's responses.
3. **Layer 3 — CSS `:has()` fallback** rules in the injected stylesheet kick in if
   inline styles are stripped.

This works for both newly sent messages **and** history-loaded messages, and the bubble
stays fixed on the right even while Claude streams a response.

> In Cowork view, bubble alignment works natively — no patching needed.

---

## Auto-Repatch After Updates

A `launchd` agent watches `app.asar` for file changes.
When Claude auto-updates and replaces the ASAR, the patch is re-applied automatically —
you don't need to do anything.

Check that the agent is active:
```bash
launchctl list | grep claude
```

View patch logs:
```bash
tail -f /tmp/claude-patcher.log
```

---

## Manual Repatch

If you ever need to re-apply manually (e.g. after reinstalling Claude):
```bash
bash ~/claude-desktop-patch/patch.sh
```

---

## Uninstall

```bash
bash uninstall.sh
```

This restores Claude to its original state, removes the launchd agent, and deletes all patch files.

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Claude won't open after patching | `bash ~/claude-desktop-patch/restore.sh` |
| Gatekeeper blocks Claude | `xattr -cr /Applications/Claude.app` |
| Buttons don't appear | Wait 3–5 seconds after Claude loads; try a new conversation |
| Features disappeared after update | `launchctl list \| grep claude` — if empty, reload agent |
| macOS Keychain prompt on every startup | Click **"Always Allow"** (not just "Allow") to grant permanent access |
| Changes to `full-patch.js` don't take effect | Clear V8 cache: `rm -rf ~/Library/Application\ Support/Claude/Code\ Cache/ ~/Library/Application\ Support/Claude/Cache/` |

---

## Screenshots

![RTL Hebrew text direction](screenshots/rtl-demo.png)

---

## Documentation

| File | Description |
|------|-------------|
| `RTL-BUBBLE-FIX.md` | Detailed technical documentation of the RTL bubble alignment fix — architecture, 3-layer approach, troubleshooting |
| `PATCHING-RULES.md` | Complete reference for Claude Desktop ASAR injection patching — critical mistakes to avoid, architecture, file paths, risk analysis |

---

## Credits

Based on [GuyRonnen's rtl-for-vs-code-agents](https://github.com/GuyRonnen/rtl-for-vs-code-agents) (Windows/PowerShell).

macOS port adds:
- Electron ASAR fuse patching (`@electron/fuses`)
- Ad-hoc `codesign` re-signing
- `launchd` watcher for automatic re-patching after updates
- Smart update mechanism (strips old patch via `END` marker, reinjects fresh)
- Plan mode fallback for inline toolbar positioning

---

## עברית / Hebrew

פאץ' ל-**Claude Desktop** על macOS שמוסיף שלושה פיצ'רים:

- **RTL** — זיהוי אוטומטי של עברית/ערבית וכיוון הטקסט מימין לשמאל. בועות הודעות משתמש בעברית מיושרות לימין, בקצה שבו Claude מתחיל את התשובות שלו
- **SIC** — חיפוש טקסט בתוך השיחה הנוכחית
- **YOLO** — אישור אוטומטי של permission prompts עם countdown

### התקנה

```bash
git clone https://github.com/toboly/claude-desktop-rtl-sic-yolo-macos.git
cd claude-desktop-rtl-sic-yolo-macos
bash install.sh
```

סגור את Claude לפני ההתקנה. לאחר מכן Claude ייפתח אוטומטית עם הפיצ'רים.

### הסרה

```bash
bash uninstall.sh
```

### שחזור חירום

```bash
bash ~/claude-desktop-patch/restore.sh
```

### Keychain

אם macOS שואל סיסמה בכל פתיחה של Claude — לחץ **"Always Allow"** (לא "Allow").
