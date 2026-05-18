# Claude Desktop RTL + YOLO + SIC Patch — מדריך מלא מ-א עד ת

## מה זה

פאץ' ל-Claude Desktop (macOS) שמוסיף שלוש יכולות:

1. **RTL (עברית/ערבית)** — תצוגת טקסט מימין לשמאל, כולל מיקום בועת משתמש בצד ימין
2. **YOLO** — אישור אוטומטי של permission prompts עם ספירה לאחור וכפתור ביטול
3. **SIC (Search In Conversation)** — חיפוש טקסט בתוך השיחה (Ctrl+F)

הפאץ' מוזרק לתוך ASAR של Claude Desktop דרך preload scripts, ופועל בכל ה-views: Code, Cowork, ו-Quick.

---

## דרישות מקדימות

- **macOS** (נבדק על Apple Silicon + Intel)
- **Node.js** (כל גרסה — נדרש ל-asar extract/pack)
- **Claude Desktop** מותקן ב-`/Applications/Claude.app`
- **electron-fuses** — כלי לכיבוי ASAR integrity validation

### התקנת electron-fuses (פעם אחת)

```bash
npx --yes @aspect-build/electron-fuses --version
```

זה יוריד את הכלי ל-`~/.npm/_npx/`. הסקריפט `patch.sh` מצפה למצוא אותו ב:
```
~/.npm/_npx/50690/bin/electron-fuses
```

> **הערה**: אם הנתיב שונה במחשב שלך, עדכן את המשתנה `FUSE_BIN` ב-`patch.sh`.

---

## מבנה הקבצים

כל הקבצים נמצאים ב-`~/claude-desktop-patch/`:

```
claude-desktop-patch/
  full-patch.js              ← הפאץ' הראשי (JS ~1068 שורות)
  patch.sh                   ← סקריפט החלה (extract → inject → repack → sign)
  install.sh                 ← התקנה ראשונית (sudoers + patch + launchd)
  restore.sh                 ← שחזור לגרסה מקורית מגיבוי
  asar-extract.js            ← עוטף npx asar extract
  asar-pack.js               ← עוטף npx asar pack
  com.claude.rtl.patcher.plist ← launchd agent — מחיל פאץ' מחדש אחרי עדכון
  backup/                    ← גיבויים אוטומטיים (ASAR, Info.plist, binary)
```

---

## התקנה מלאה (מחשב חדש)

### שלב 1: העתקת הקבצים

העתק את כל תיקיית `claude-desktop-patch` ל-home directory:

```bash
mkdir -p ~/claude-desktop-patch
# העתק לכאן את כל הקבצים: full-patch.js, patch.sh, install.sh, restore.sh,
# asar-extract.js, asar-pack.js, com.claude.rtl.patcher.plist
```

### שלב 2: הרשאות הרצה

```bash
chmod +x ~/claude-desktop-patch/patch.sh
chmod +x ~/claude-desktop-patch/install.sh
chmod +x ~/claude-desktop-patch/restore.sh
```

### שלב 3: התקנת electron-fuses

```bash
npx --yes @aspect-build/electron-fuses --version
```

ודא שהנתיב `FUSE_BIN` ב-`patch.sh` מתאים. אם לא, עדכן:

```bash
# מצא את הנתיב הנכון:
find ~/.npm/_npx -name "electron-fuses" -type f 2>/dev/null
# עדכן את patch.sh בהתאם
```

### שלב 4: עדכן שם משתמש ב-install.sh

ב-`install.sh` שורה 13, החלף `yossitobol` בשם המשתמש שלך:

```bash
echo "YOUR_USERNAME ALL=(ALL) NOPASSWD: /usr/libexec/PlistBuddy, /bin/cp, /usr/bin/codesign"
```

### שלב 5: עדכן נתיב ב-launchd plist

ב-`com.claude.rtl.patcher.plist`, עדכן את הנתיב לשם המשתמש שלך:

```xml
<string>/Users/YOUR_USERNAME/claude-desktop-patch/patch.sh</string>
```

### שלב 6: סגור Claude Desktop והרץ התקנה

```bash
# סגור Claude Desktop ידנית (או המתן — patch.sh ימתין שייסגר)
bash ~/claude-desktop-patch/install.sh
```

`install.sh` מבצע:
1. הגדרת sudoers (כדי ש-patch.sh יוכל לרוץ ללא סיסמה)
2. הרצת `patch.sh` (החלת הפאץ')
3. הגדרת launchd agent (מחיל פאץ' מחדש אחרי עדכון Claude)

### חלופה: הרצה ידנית (ללא install.sh)

```bash
# סגור Claude Desktop
# הרץ את הפאץ':
bash ~/claude-desktop-patch/patch.sh
```

---

## מה patch.sh עושה (צעד אחר צעד)

```
1. ממתין ש-Claude Desktop ייסגר (אם פתוח)
2. מגבה: app.asar + Info.plist + Claude binary → ~/claude-desktop-patch/backup/
3. מכבה Electron ASAR integrity fuse (שלב 1)
4. מחלץ ASAR ל-/tmp/claude_patch_work/
5. מזריק full-patch.js לתחילת כל .vite/build/*.js (10 קבצי preload)
   - אם פאץ' ישן קיים — מסיר אותו (לפי END marker) ומזריק מחדש
6. אורז ASAR מחדש
7. מעדכן SHA-256 hash ב-Info.plist
8. חותם מחדש עם entitlements (כולל virtualization ל-Cowork!)
9. מכבה fuse שוב (codesign עלול לאפס)
10. פותח Claude Desktop
```

**חשוב**: ה-entitlements כוללים `com.apple.security.virtualization` — בלעדיו Cowork לא עובד!

---

## הפאץ' עצמו (full-patch.js) — מה בפנים

### ארכיטקטורה

הקובץ הוא IIFE אחד (`(function(){...})()`) שרץ בכל preload script. מנגנון מניעת הזרקה כפולה: `window.__claudeYoloSearch`.

### RTL — תמיכה בעברית

#### זיהוי כיוון (3 שכבות)

1. **`firstStrong()`** — מוצא את התו "חזק" הראשון (עברי/ערבי = RTL, לטיני = LTR)
2. **`stripLeadingLTR()`** — מסיר שמות קבצים, URLs, נתיבים מתחילת הטקסט ובודק שוב
3. **Fallback** — אם יש תווים עבריים בכלל, מחשיב כ-RTL

#### עיבוד טקסט

- **`processText(root)`** — מגדיר `dir="rtl"` על `<p>`, `<li>`, `<h1-h6>`, `<blockquote>`, `<td>` וכו'
- **`processContainers(root)`** — תופס div/span/button שהם "עלים" (ללא ילדי בלוק) — לדיאלוגים, tooltips
- **`processInput()`** — מחליף כיוון תיבת הקלט בזמן אמת (RTL כשכותבים עברית, LTR כשכותבים אנגלית)
- **`forceCodeLTR(root)`** — מוודא שבלוקי קוד (`<pre>`, `<code>`) תמיד LTR

#### יישור בועת משתמש (alignUserBubbles)

**הבעיה**: ב-Code view (claude.ai/epitaxy), בועת הודעת המשתמש בעברית תקועה בשמאל.

**מבנה DOM שנחשף בדיאגנוסטיקה:**

```
P.text-body (הטקסט)
  └── DIV.flex.flex-col.gap-g4 (עטיפת טקסט)
      └── DIV.relative.rounded-r7 (הבועה — רקע צבעוני, border-radius)
          └── DIV.flex.items-start.gap-g6 (מיכל יישור)
              └── DIV.group/msg.flex.justify-start (⚠️ justify-start = שמאל!)
                  └── DIV.epitaxy-user-enter (ייחודי להודעות משתמש)
```

**הפתרון:**

```javascript
// 1. מוצא p[dir="rtl"] (פסקאות עבריות)
// 2. עולה עד epitaxy-user-enter (רק הודעות משתמש — לא input, לא Claude)
// 3. בתוכו מוצא group/msg עם justify-start
// 4. משנה ל-justify-content: flex-end → בועה ימינה
```

**בטיחות:**
- `epitaxy-user-enter` = רק הודעות משתמש שנשלחו (לא `epitaxy-prompt` שזו תיבת הקלט)
- פועל רק על `p[dir="rtl"]` — לא משפיע על הודעות באנגלית
- `isInsideOurUi()` מגן על YOLO/SIC

### YOLO — אישור אוטומטי

#### איך זה עובד

1. **`yoloPoll()`** — רץ כל 500ms, מחפש כפתור "Allow once" בדף
2. **`findYesButton(doc)`** — סורק כפתורים, מזהה approval cards (דיאלוגי permission)
3. **`getApprovalCard(doc)`** — מוצא את ה-card הקטן ביותר עם "requires approval" + כפתורי Allow/Deny
4. **`showCountdown()`** — מציג ספירה לאחור עם progress bar ו-"NO!" לביטול
5. בסוף הספירה — לוחץ על הכפתור

#### הגדרות YOLO

- **Delay** (ברירת מחדל: 5 שניות) — זמן ספירה לאחור לפני אישור
- **Auto Approve Plans** (ברירת מחדל: כבוי) — האם לאשר plan approval גם

הגדרות נשמרות ב-localStorage. קליק ימני על כפתור YOLO פותח את תפריט ההגדרות.

#### זיהוי כפתורים

```
classifyApprovalButton():
  - "allow once" → ניקוד 120
  - cancel/deny/reject/close/dismiss → ניקוד 0 (לא ילחץ)
  - בונוס אם ההקשר מכיל: permission, tool, command, bash, execute...
```

### SIC — Search In Conversation

- **Ctrl+F / Cmd+F** → נתפס ופותח את שורת החיפוש שלנו (לא את search של Chrome)
- חיפוש real-time עם debounce
- `<mark>` highlights עם ניווט ↑↓ וספירת תוצאות
- **Esc** סוגר

### Toolbar (ensureToolDock)

ה-dock מכיל את כפתורי SIC ו-YOLO. `ensureToolDock()` נקרא בכל MutationObserver tick:

1. מחפש שורת "Accept edits / Ask permissions" בדף
2. אם מצא — משתלב inline בשורת הכפתורים (סגנון קומפקטי)
3. אם לא — נשאר כ-floating dock קבוע בפינה שמאלית תחתונה

### MutationObserver

צופה בשינויי DOM (childList + characterData) עם throttle של 50ms:

- אם ≤ 30 roots השתנו — מעבד רק אותם (ביצועים)
- אם > 30 — `processAll()` על כל הדף
- תמיד קורא ל-`alignUserBubbles()` ו-`ensureToolDock()`

### CSS מוזרק (injectStyles)

כללי CSS גלובליים:
- `unicode-bidi: plaintext` על כל אלמנטי טקסט ללא `dir`
- `direction: ltr` כפוי על `<pre>`, `<code>`, `.code-block__code`
- סגנונות Toolbar, Search bar, YOLO countdown, YOLO settings popup

---

## שחזור חירום

```bash
bash ~/claude-desktop-patch/restore.sh
```

משחזר את ה-ASAR, Info.plist ו-binary מהגיבוי, חותם מחדש, ופותח Claude Desktop.

---

## launchd — פאץ' אוטומטי אחרי עדכון

`com.claude.rtl.patcher.plist` מגדיר launchd agent שצופה בקובץ ASAR:

```xml
<key>WatchPaths</key>
<array>
    <string>/Applications/Claude.app/Contents/Resources/app.asar</string>
</array>
```

כשClaude Desktop מתעדכן (ASAR משתנה), launchd מפעיל את `patch.sh` אוטומטית.

לוגים ב: `/tmp/claude-patcher.log`

---

## פתרון בעיות

### שינויים לא נכנסים לתוקף אחרי patch.sh

**סיבה**: V8 Code Cache של Electron שומר JS מקומפל ישן.

```bash
rm -rf ~/Library/Application\ Support/Claude/Code\ Cache/
rm -rf ~/Library/Application\ Support/Claude/Cache/
```

### Cowork מציג "Invalid installation / virtualization_entitlement_missing"

**סיבה**: codesign ללא entitlements.

**פתרון**: ודא ש-`patch.sh` כולל `--entitlements` עם `com.apple.security.virtualization`.

### YOLO/SIC לא מופיעים

1. ודא ש-Claude Desktop נסגר ונפתח מחדש אחרי patch.sh
2. בדוק שאין שגיאות JS (ב-Cowork: cmd+opt+I → Console)
3. ודא שה-`// --- CLAUDE RTL PATCH END ---` marker קיים בסוף full-patch.js

### תיבת הקלט נשברה

**לעולם** אל תשתמש ב-CSS על `epitaxy-prompt` — זה תיבת הקלט! הפאץ' הנוכחי לא נוגע בה דרך CSS.

### הנתיב של electron-fuses שונה

```bash
find ~/.npm/_npx -name "electron-fuses" -type f 2>/dev/null
```

עדכן את `FUSE_BIN` ב-`patch.sh`.

---

## אימות מלא

| בדיקה | ציפייה |
|-------|--------|
| הודעה בעברית ("שלום") | בועה בצד **ימין**, טקסט RTL |
| הודעה באנגלית ("hello") | בועה בצד **שמאל**, טקסט LTR |
| כפתור YOLO מופיע | כן, בשורת הכפתורים או floating dock |
| כפתור SIC מופיע | כן, ליד YOLO |
| לחיצה על SIC | נפתח search bar עם שדה קלט |
| הפעלת YOLO + permission prompt | ספירה לאחור → אישור אוטומטי |
| לחיצה על NO! בספירה | ביטול — לא לוחץ |
| תיבת הקלט — כתיבת עברית | מתהפכת ל-RTL בזמן אמת |
| תיבת הקלט — כתיבת אנגלית | חוזרת ל-LTR |
| בלוקי קוד | תמיד LTR |
| Cowork view | עובד — אין שגיאת virtualization |
| קליק ימני על YOLO | נפתח תפריט הגדרות (delay + auto approve plans) |

---

## תכולת הקבצים — תוכן מלא

### asar-extract.js

```javascript
const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar extract "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('extract error:', stderr); process.exit(1); }
    console.log('extracted');
});
```

### asar-pack.js

```javascript
const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar pack "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('pack error:', stderr); process.exit(1); }
    console.log('packed');
});
```

### restore.sh

```bash
#!/usr/bin/env bash
set -euo pipefail

APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"

[ -f "$BACKUP_DIR/app.asar.bak" ] || { echo "אין גיבוי"; exit 1; }

if pgrep -x "Claude" > /dev/null 2>&1; then
    pkill -x Claude 2>/dev/null || true
    sleep 2
fi

[ -f "$BACKUP_DIR/Claude.bin.bak" ] && cp "$BACKUP_DIR/Claude.bin.bak" "$APP/Contents/MacOS/Claude"
cp "$BACKUP_DIR/app.asar.bak"  "$APP/Contents/Resources/app.asar"
cp "$BACKUP_DIR/Info.plist.bak" "$APP/Contents/Info.plist"
codesign --force --deep --sign - "$APP"
echo "שוחזר לגרסה המקורית"
open "$APP"
```

### com.claude.rtl.patcher.plist

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.claude.rtl.patcher</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>/Users/YOUR_USERNAME/claude-desktop-patch/patch.sh</string>
    </array>
    <key>WatchPaths</key>
    <array>
        <string>/Applications/Claude.app/Contents/Resources/app.asar</string>
    </array>
    <key>RunAtLoad</key>
    <false/>
    <key>StandardOutPath</key>
    <string>/tmp/claude-patcher.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/claude-patcher.log</string>
</dict>
</plist>
```

> **שים לב**: החלף `YOUR_USERNAME` בשם המשתמש שלך.

### full-patch.js

קובץ ה-JS הראשי (~1068 שורות). לא מצורף כאן בגלל אורכו — הוא הקובץ `full-patch.js` בתיקייה.

### patch.sh + install.sh

לא מצורפים כאן — הם הקבצים `patch.sh` ו-`install.sh` בתיקייה.

---

## מה לעדכן כשמעתיקים למחשב אחר

1. **`patch.sh` שורה 19**: `FUSE_BIN` — נתיב ל-electron-fuses
2. **`install.sh` שורה 13**: שם המשתמש ב-sudoers
3. **`com.claude.rtl.patcher.plist`**: נתיב ל-patch.sh (שם משתמש)
