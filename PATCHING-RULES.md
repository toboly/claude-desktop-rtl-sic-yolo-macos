---
name: Claude Desktop External Feature Patching
description: תהליך כללי להתקנת פיצ'רים חיצוניים על Claude Desktop (macOS Electron app) דרך ASAR injection
keywords: התקנת פיצ'ר על הדסקטופ של קלוד, התקנת פצ'ר על הדסקטופ, התקנת פצר על הדסקטופ, התקנה על Claude Desktop, הוספת תכונה ל-Claude Desktop, inject ל-Claude, פאץ' לקלוד דסקטופ, patch claude desktop, ASAR injection, RTL קלוד, YOLO קלוד, SIC קלוד
type: project
originSessionId: 27777304-b4a4-4174-9c27-b457d1a47dd9
---

# התקנת פיצ'רים חיצוניים על Claude Desktop (macOS)

**כשהמשתמש מבקש להתקין פיצ'ר על Claude Desktop — יש לעקוב אחר התהליך המלא הזה.**

---

## ⛔ טעויות קריטיות שיש להימנע מהן לחלוטין

| טעות | תוצאה | הנכון |
|------|--------|-------|
| שימוש ב-`sudo` | נכשל בשקט — ASAR לא מוחלף | **אסור sudo** — קבצים בבעלות `yossitobol:admin` |
| הרצת fuse כשקלוד פתוח | קריסת האפליקציה מיד | סגור Claude לפני הרצת patch.sh |
| `npx @electron/asar` | נכשל על Node v12 (ESM) | `npx --yes --package=asar asar` |
| Inject רק ל-`.vite/build/index.js` | קוד לא רץ (main process, אין DOM) | Inject לכל `*.js` ב-`.vite/build/` |
| Inject ל-`.vite/renderer/` | לא רלוונטי — UI טוען מ-claude.ai | Inject רק ל-`.vite/build/` |
| שימוש ב-emoji כאיקונים | כפתורים שחורים לחלוטין, לא נראים | SVG inline + טקסט (`<svg>...<span>LABEL</span>`) |
| QA על האפליקציה החיה | קריסה + נזק למשתמש | QA על `/tmp/Claude-test.app` בלבד |
| הוספת marker END בסוף patch | — | **חובה!** — מאפשר update בעתיד |
| Fuse ב-patch.sh ללא `|| true` | אם הfuse כבר כבוי — script נכשל | השתמש ב-`|| true` או `2>&1` |
| שימוש ב-`npx` להרצת electron-fuses | **תוקע את כל המחשב!** npx v6 תוקע בבדיקת רשת | השתמש ב-cached binary ישיר: `~/.npm/_npx/50690/bin/electron-fuses` |
| codesign **אחרי** fuse בלי לכתוב fuse שוב | fuse מאופס — Electron קורס עם SIGTRAP | **סדר חובה:** fuse → codesign עם entitlements → fuse שוב |
| codesign ללא `--entitlements` | מאבד `com.apple.security.virtualization` — Cowork שבור | חובה לכלול entitlements plist עם virtualization |

---

## ארכיטקטורה — הבנה נכונה

```
Claude Desktop (Electron)
├── .vite/build/          ← process files (main + preloads)
│   ├── index.js          ← Main process (Node.js, NO DOM)
│   ├── mainView.js       ← Preload לwebview של claude.ai ← זה היעד!
│   ├── mainWindow.js     ← Preload לshell window
│   └── *.js              ← כולם מקבלים inject
└── .vite/renderer/       ← shell UI בלבד (title bar, error)
    └── main_window/
        └── index.html    ← "everything else gets loaded from claude.ai"
```

**הנקודה הקריטית:** ממשק המשתמש הממשי של Claude הוא `claude.ai` הנטען ב-WebContentsView.
`mainView.js` הוא ה-preload שרץ בתוך ה-webview עם גישה לDOM של `claude.ai`.

**contextIsolation: true** — אבל DOM manipulation עובד מה-preload:
- `document.createElement`, `appendChild`, `querySelector` ✅
- `localStorage` ✅
- MutationObserver ✅
- `window.xyz` — **לא** נראה ל-renderer (אבל guard עובד בתוך ה-preload עצמו) ✅

---

## נתיבים קריטיים

| קובץ | נתיב |
|------|-------|
| ASAR archive | `/Applications/Claude.app/Contents/Resources/app.asar` |
| Binary (Fuse) | `/Applications/Claude.app/Contents/MacOS/Claude` |
| Info.plist | `/Applications/Claude.app/Contents/Info.plist` |
| Hash key | `ElectronAsarIntegrity → Resources/app.asar → hash` |
| Inject target | `.vite/build/*.js` (כולם) |
| תיקיית הפאץ' | `~/claude-desktop-patch/` |
| לוג launchd | `/tmp/claude-patcher.log` |

**בעלות קבצים:** `yossitobol:admin` — **אין צורך ב-sudo לשום פקודה**

---

## מבנה תיקיית הפאץ'

```
~/claude-desktop-patch/
├── full-patch.js                    ← JS payload (RTL + SIC + YOLO)
├── patch.sh                         ← הפאץ' הראשי (ללא sudo!)
├── restore.sh                       ← שחזור חירום (ללא sudo!)
├── asar-extract.js                  ← node helper לחילוץ
├── asar-pack.js                     ← node helper לאריזה
├── com.claude.rtl.patcher.plist     ← launchd watcher
└── backup/
    ├── app.asar.bak
    ├── Info.plist.bak
    └── Claude.bin.bak               ← binary (לשחזור fuse)
```

---

## `asar-extract.js` ו-`asar-pack.js`

⚠️ **חייב להשתמש ב-`asar` ולא ב-`@electron/asar`** — `@electron/asar` לא עובד על Node v12

```js
// asar-extract.js
const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar extract "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('extract error:', stderr); process.exit(1); }
    console.log('extracted');
});
```

```js
// asar-pack.js
const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar pack "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('pack error:', stderr); process.exit(1); }
    console.log('packed');
});
```

---

## `patch.sh` — הגרסה הנכונה (ללא sudo, עם update חכם)

### ⚠️ שלושה כללים קריטיים בpatch.sh:
1. **אסור npx** — תוקע את כל המחשב! השתמש ב-`~/.npm/_npx/50690/bin/electron-fuses` ישיר
2. **סדר חובה:** fuse → extract → inject → repack → **codesign עם entitlements** → **fuse שוב**
3. **חובה entitlements** — בלי זה Cowork שבור (`virtualization_entitlement_missing`)

```bash
#!/usr/bin/env bash
set -euo pipefail

ASAR="/Applications/Claude.app/Contents/Resources/app.asar"
PLIST="/Applications/Claude.app/Contents/Info.plist"
BIN="/Applications/Claude.app/Contents/MacOS/Claude"
APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"
PATCH_JS="$HOME/claude-desktop-patch/full-patch.js"
TMP_DIR="/tmp/claude_patch_work"  # נתיב קבוע! לא mktemp -d (שונה בכל bash call)
FUSE_BIN="$HOME/.npm/_npx/50690/bin/electron-fuses"  # cached — לא npx!

command -v node >/dev/null || { echo "❌ node לא נמצא"; exit 1; }
[ -f "$ASAR" ]     || { echo "❌ Claude.app לא נמצאה"; exit 1; }
[ -f "$PATCH_JS" ] || { echo "❌ full-patch.js לא נמצא"; exit 1; }
[ -f "$FUSE_BIN" ] || { echo "❌ electron-fuses לא נמצא ב-$FUSE_BIN"; exit 1; }

# המתן לסגירה טבעית (לא סוגרים בכוח!)
if pgrep -x "Claude" > /dev/null 2>&1; then
    echo "⏳ Claude פתוח — ממתין לסגירה טבעית לפני הפאץ'..."
    while pgrep -x "Claude" > /dev/null 2>&1; do sleep 30; done
    sleep 2
    echo "✅ Claude נסגר — מתחיל פאץ'"
fi

# גיבוי — כולל binary (לשחזור fuse)
mkdir -p "$BACKUP_DIR"
cp "$ASAR" "$BACKUP_DIR/app.asar.bak"
cp "$PLIST" "$BACKUP_DIR/Info.plist.bak"
cp "$BIN"   "$BACKUP_DIR/Claude.bin.bak"
echo "✅ גיבוי נשמר"

# שלב 1 — כבה fuse (ראשון)
echo "⏳ מכבה fuse..."
"$FUSE_BIN" write --app "$APP" EnableEmbeddedAsarIntegrityValidation=off 2>&1 || true
echo "✅ fuse כובה (שלב 1)"

# שלב 2 — חלץ ASAR
echo "⏳ מחלץ ASAR..."
rm -rf "$TMP_DIR"
node "$HOME/claude-desktop-patch/asar-extract.js" "$ASAR" "$TMP_DIR"

# שלב 3 — Inject לכל .vite/build/*.js עם תמיכה ב-update
BUILD_DIR="$TMP_DIR/.vite/build"
END_MARKER='// --- CLAUDE RTL PATCH END ---'
INJECTED=0; UPDATED=0

for jsfile in "$BUILD_DIR"/*.js; do
    [ -f "$jsfile" ] || continue
    if grep -q '__claudeYoloSearch' "$jsfile" 2>/dev/null; then
        END_LINE=$(grep -n "$END_MARKER" "$jsfile" 2>/dev/null | head -1 | cut -d: -f1)
        if [ -n "$END_LINE" ]; then
            tmpfile=$(mktemp)
            tail -n +$((END_LINE + 1)) "$jsfile" > "$tmpfile"
            cat "$PATCH_JS" "$tmpfile" > "$jsfile"
            rm "$tmpfile"
            UPDATED=$((UPDATED + 1))
            echo "  ↻ עודכן: $(basename $jsfile)"
        fi
    else
        tmpfile=$(mktemp)
        cat "$PATCH_JS" "$jsfile" > "$tmpfile"
        mv "$tmpfile" "$jsfile"
        INJECTED=$((INJECTED + 1))
        echo "  ← הוזרק: $(basename $jsfile)"
    fi
done

[ $((INJECTED + UPDATED)) -gt 0 ] || { echo "❌ לא נמצאו קבצי JS"; rm -rf "$TMP_DIR"; exit 1; }
echo "✅ הוזרק: $INJECTED חדשים, עודכן: $UPDATED"

# שלב 4 — ארוז ועדכן hash
echo "⏳ אורז ASAR..."
node "$HOME/claude-desktop-patch/asar-pack.js" "$TMP_DIR" /tmp/app_patched.asar
NEW_HASH=$(shasum -a 256 /tmp/app_patched.asar | cut -d' ' -f1)
cp /tmp/app_patched.asar "$ASAR"
/usr/libexec/PlistBuddy -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $NEW_HASH" "$PLIST"
echo "✅ ASAR הוחלף (hash: ${NEW_HASH:0:16}...)"

# שלב 5 — codesign עם entitlements (חובה! בלי זה Cowork שבור)
cat > /tmp/claude_entitlements.plist << 'ENTEOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>com.apple.security.cs.allow-jit</key><true/>
    <key>com.apple.security.device.audio-input</key><true/>
    <key>com.apple.security.device.bluetooth</key><true/>
    <key>com.apple.security.device.camera</key><true/>
    <key>com.apple.security.device.print</key><true/>
    <key>com.apple.security.device.usb</key><true/>
    <key>com.apple.security.personal-information.location</key><true/>
    <key>com.apple.security.personal-information.photos-library</key><true/>
    <key>com.apple.security.virtualization</key><true/>
</dict>
</plist>
ENTEOF

codesign --force --deep --sign - --entitlements /tmp/claude_entitlements.plist "$APP"
echo "✅ נחתם מחדש (עם entitlements)"

# שלב 6 — כתוב fuse שוב אחרי codesign (קריטי! codesign עלול לאפס)
"$FUSE_BIN" write --app "$APP" EnableEmbeddedAsarIntegrityValidation=off 2>&1 || true
echo "✅ fuse מושבת (שלב 2 — אחרי codesign)"

# ניקוי
rm -rf "$TMP_DIR" /tmp/app_patched.asar /tmp/claude_entitlements.plist
echo ""
echo "✅ הפאץ' הוחל בהצלחה! פותח Claude..."
open "$APP"
```

---

## `restore.sh` — שחזור (ללא sudo!)

```bash
#!/usr/bin/env bash
set -euo pipefail
APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"
[ -f "$BACKUP_DIR/app.asar.bak" ] || { echo "❌ אין גיבוי"; exit 1; }
if pgrep -x "Claude" > /dev/null 2>&1; then
    pkill -x Claude 2>/dev/null || true; sleep 2
fi
[ -f "$BACKUP_DIR/Claude.bin.bak" ] && cp "$BACKUP_DIR/Claude.bin.bak" "$APP/Contents/MacOS/Claude"
cp "$BACKUP_DIR/app.asar.bak"  "$APP/Contents/Resources/app.asar"
cp "$BACKUP_DIR/Info.plist.bak" "$APP/Contents/Info.plist"
codesign --force --deep --sign - "$APP"
echo "✅ שוחזר"
open "$APP"
```

---

## מבנה JS Payload — כללי לכל פיצ'ר

```js
// --- CLAUDE RTL PATCH (שם הפיצ'ר) ---
;(function() {
    'use strict';
    if (typeof document === 'undefined') return;  // main process guard
    if (window.__GUARD_NAME__) return;             // double-inject guard
    window.__GUARD_NAME__ = true;

    // קוד הפיצ'ר...

    function init() { /* ... */ }
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', init);
    else init();
})();
// --- CLAUDE RTL PATCH END ---   ← חובה! מאפשר update בעתיד
```

---

## כפתורי Toolbar — עיצוב נכון

⚠️ **emoji לא מרנדרים נכון** → מופיעים שחורים לחלוטין. **חייב SVG inline + טקסט:**

```js
// ❌ לא לעשות:
btn.textContent = '🔍';

// ✅ נכון:
btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" '
  + 'stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">'
  + '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'
  + '</svg><span>SIC</span>';
```

**CSS נכון לכפתורי toolbar:**
```css
button {
    height: 30px; padding: 0 11px; border-radius: 999px;
    background: #3a3a3a; color: #fff;
    font-size: 11px; font-weight: 700; letter-spacing: .6px;
    display: inline-flex; align-items: center; gap: 5px;
    font-family: system-ui, sans-serif; white-space: nowrap;
}
```

---

## מיקום Toolbar — inline תמיד

כדי שה-toolbar יופיע **תמיד** inline (ליד שורת הקלט), ולא צף חופשי:

1. **עדיפות ראשונה:** שורת "Accept edits" / "Ask permissions"
2. **fallback:** שורת "Plan mode" (תמיד קיימת בשיחה חדשה)
3. **אחרון בלבד:** `document.body.appendChild` (צף)

```js
// Fallback — מחפש את כפתור "Plan mode"
if (!actionRow) {
    var allBtns = Array.from(document.querySelectorAll('button'));
    for (var k = 0; k < allBtns.length && !actionRow; k++) {
        var bt = (allBtns[k].innerText || '').trim().toLowerCase();
        if (bt === 'plan mode' || bt === 'enter plan mode') {
            var cand = getClosestVisibleContainer(allBtns[k], 4);
            if (cand && cand !== document.body) {
                actionRow = cand;
                insertionBefore = allBtns[k];
            }
        }
    }
}
```

---

## launchd — אוטומציה לאחר עדכוני Claude

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>com.claude.rtl.patcher</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>/Users/yossitobol/claude-desktop-patch/patch.sh</string>
    </array>
    <key>WatchPaths</key>
    <array>
        <string>/Applications/Claude.app/Contents/Resources/app.asar</string>
    </array>
    <key>RunAtLoad</key><false/>
    <key>StandardOutPath</key><string>/tmp/claude-patcher.log</string>
    <key>StandardErrorPath</key><string>/tmp/claude-patcher.log</string>
</dict>
</plist>
```

**הפעלה:**
```bash
cp ~/claude-desktop-patch/com.claude.rtl.patcher.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.claude.rtl.patcher.plist
```

---

## פיצ'רים מותקנים כרגע

| פיצ'ר | Guard | קובץ | מקור |
|--------|-------|------|------|
| RTL + SIC + YOLO | `window.__claudeYoloSearch` | `full-patch.js` | GuyRonnen (cc-desktop-rtl.ps1) |

**מקור:** https://github.com/GuyRonnen/rtl-for-vs-code-agents/blob/main/cc-desktop-rtl.ps1
**לא כלול:** WCO fix (Windows בלבד), Welcome banner (קוסמטי)

---

## סדר ביצוע מלא — מחשב חדש

```bash
# 1. צור תיקייה
mkdir -p ~/claude-desktop-patch/backup

# 2. צור את כל הקבצים (patch.sh, restore.sh, asar-extract.js, asar-pack.js,
#    full-patch.js, com.claude.rtl.patcher.plist) לפי התבניות למעלה

# 3. הרשאות
chmod +x ~/claude-desktop-patch/patch.sh ~/claude-desktop-patch/restore.sh

# 4. סגור Claude לחלוטין (Quit)

# 5. הפעל פאץ'
bash ~/claude-desktop-patch/patch.sh

# 6. launchd (לעדכונים אוטומטיים בעתיד)
cp ~/claude-desktop-patch/com.claude.rtl.patcher.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.claude.rtl.patcher.plist
```

**שחזור חירום:**
```bash
bash ~/claude-desktop-patch/restore.sh
```

**אם Gatekeeper חוסם:**
```bash
xattr -cr /Applications/Claude.app
```

---

## ניתוח סיכונים

| סיכון | רמה | מיטיגציה |
|-------|-----|----------|
| ASAR פגום | נמוך | גיבוי + `restore.sh` |
| codesign נכשל | נמוך | ad-hoc תמיד עובד ללא Team ID |
| Claude לא נפתח | נמוך | `restore.sh` מחזיר הכל |
| Gatekeeper חוסם | נמוך | `xattr -cr /Applications/Claude.app` |
| הפאץ' נמחק בעדכון | **מטופל** | launchd watcher |
| launchd בלי סיסמה | **מטופל** | קבצים בבעלות user — אין צורך sudo |
| Claude פתוח בזמן fuse | **מטופל** | patch.sh ממתין לסגירה טבעית |
| Cowork שבור "Invalid installation" | **מטופל** | codesign עם entitlements + virtualization |
| patch.sh תוקע את המחשב | **מטופל** | cached electron-fuses ישיר במקום npx |
| fuse חוזר ל-Enabled אחרי codesign | **מטופל** | כתיבת fuse פעמיים (לפני + אחרי codesign) |
