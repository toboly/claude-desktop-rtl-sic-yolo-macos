#!/usr/bin/env bash
set -euo pipefail
# patch.sh — Apply RTL+SIC+YOLO patch to Claude Desktop (macOS)
# Safe to run multiple times — detects existing patch and updates it
#
# CRITICAL ORDER (learned the hard way):
#   1. Disable fuse (first)
#   2. Extract → inject → repack → update hash → replace ASAR
#   3. codesign WITH entitlements (com.apple.security.virtualization required for Cowork!)
#   4. Disable fuse AGAIN after codesign (codesign may reset it)

ASAR="/Applications/Claude.app/Contents/Resources/app.asar"
PLIST="/Applications/Claude.app/Contents/Info.plist"
BIN="/Applications/Claude.app/Contents/MacOS/Claude"
APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"
PATCH_JS="$HOME/claude-desktop-patch/full-patch.js"
TMP_DIR=$(mktemp -d)

# electron-fuses binary — installed locally by install.sh (avoids npx hanging)
FUSE_BIN="$HOME/claude-desktop-patch/node_modules/.bin/electron-fuses"

# Pre-flight checks
command -v node >/dev/null || { echo "❌ Node.js not found"; exit 1; }
[ -f "$ASAR" ]     || { echo "❌ Claude.app not found at $ASAR"; exit 1; }
[ -f "$PATCH_JS" ] || { echo "❌ full-patch.js not found at $PATCH_JS"; exit 1; }
[ -f "$FUSE_BIN" ] || {
    echo "❌ electron-fuses not found at $FUSE_BIN"
    echo "   Run install.sh first, or: cd ~/claude-desktop-patch && npm install @electron/fuses@1.8.0"
    exit 1
}

# Wait for Claude to close naturally — never force-kill
if pgrep -x "Claude" > /dev/null 2>&1; then
    echo "⏳ Claude is open — waiting for it to close before patching..."
    while pgrep -x "Claude" > /dev/null 2>&1; do
        sleep 30
    done
    sleep 2
    echo "✅ Claude closed — starting patch"
fi

# Backup ASAR, Info.plist and binary
mkdir -p "$BACKUP_DIR"
cp "$ASAR" "$BACKUP_DIR/app.asar.bak"
cp "$PLIST" "$BACKUP_DIR/Info.plist.bak"
cp "$BIN"   "$BACKUP_DIR/Claude.bin.bak"
echo "✅ Backup saved (ASAR + Info.plist + binary)"

# Step 1 — Disable ASAR integrity fuse (first time)
# Must be done before modifying the ASAR, otherwise Electron crashes (SIGTRAP)
echo "⏳ Disabling EnableEmbeddedAsarIntegrityValidation fuse (step 1)..."
"$FUSE_BIN" write --app "$APP" EnableEmbeddedAsarIntegrityValidation=off 2>&1 || true
echo "✅ Fuse disabled (step 1)"

# Step 2 — Extract ASAR
echo "⏳ Extracting ASAR..."
node "$HOME/claude-desktop-patch/asar-extract.js" "$ASAR" "$TMP_DIR/extracted"

# Step 3 — Inject into all .vite/build/*.js files (preload scripts — these have DOM access)
# Supports smart update: detects existing patch via END marker and replaces it
BUILD_DIR="$TMP_DIR/extracted/.vite/build"
END_MARKER='// --- CLAUDE RTL PATCH END ---'
INJECTED=0
UPDATED=0

for jsfile in "$BUILD_DIR"/*.js; do
    [ -f "$jsfile" ] || continue
    if grep -q '__claudeYoloSearch' "$jsfile" 2>/dev/null; then
        # Old patch detected — strip it using END marker, reinject fresh
        END_LINE=$(grep -n "$END_MARKER" "$jsfile" 2>/dev/null | head -1 | cut -d: -f1)
        if [ -n "$END_LINE" ]; then
            tmpfile=$(mktemp)
            tail -n +$((END_LINE + 1)) "$jsfile" > "$tmpfile"
            cat "$PATCH_JS" "$tmpfile" > "$jsfile"
            rm "$tmpfile"
            UPDATED=$((UPDATED + 1))
            echo "  ↻ Updated: $(basename $jsfile)"
        else
            echo "  ⚠️  No END marker in $(basename $jsfile) — skipping"
        fi
    else
        # Clean file — first-time injection
        tmpfile=$(mktemp)
        cat "$PATCH_JS" "$jsfile" > "$tmpfile"
        mv "$tmpfile" "$jsfile"
        INJECTED=$((INJECTED + 1))
        echo "  ← Injected: $(basename $jsfile)"
    fi
done

if [ $((INJECTED + UPDATED)) -gt 0 ]; then
    echo "✅ Injected: $INJECTED new files, updated: $UPDATED files"
else
    echo "❌ No JS files found in $BUILD_DIR"
    rm -rf "$TMP_DIR"
    exit 1
fi

# Step 4 — Repack ASAR and update hash
echo "⏳ Repacking ASAR..."
node "$HOME/claude-desktop-patch/asar-pack.js" "$TMP_DIR/extracted" "$TMP_DIR/app.asar"

NEW_HASH=$(shasum -a 256 "$TMP_DIR/app.asar" | cut -d' ' -f1)
/usr/libexec/PlistBuddy \
    -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $NEW_HASH" "$PLIST"
echo "✅ Info.plist updated (hash: ${NEW_HASH:0:16}...)"

cp "$TMP_DIR/app.asar" "$ASAR"
echo "✅ ASAR replaced"

# Step 5 — Re-sign WITH entitlements
# CRITICAL: Without --entitlements, com.apple.security.virtualization is lost
# and Cowork shows "Invalid installation / virtualization_entitlement_missing"
cat > "$TMP_DIR/entitlements.plist" << 'ENTEOF'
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

codesign --force --deep --sign - --entitlements "$TMP_DIR/entitlements.plist" "$APP"
echo "✅ Re-signed with entitlements (ad-hoc)"

# Step 6 — Disable fuse AGAIN after codesign
# codesign may reset the fuse state — writing it again ensures it stays disabled
echo "⏳ Disabling fuse (step 2 — after codesign)..."
"$FUSE_BIN" write --app "$APP" EnableEmbeddedAsarIntegrityValidation=off 2>&1 || true
echo "✅ Fuse disabled (step 2)"

# Cleanup
rm -rf "$TMP_DIR"

echo ""
echo "✅ Patch applied successfully! Opening Claude Desktop..."
open "$APP"
