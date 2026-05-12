#!/usr/bin/env bash
set -euo pipefail
# patch.sh — Apply RTL+SIC+YOLO patch to Claude Desktop (macOS)
# Safe to run multiple times — detects existing patch and updates it

ASAR="/Applications/Claude.app/Contents/Resources/app.asar"
PLIST="/Applications/Claude.app/Contents/Info.plist"
BIN="/Applications/Claude.app/Contents/MacOS/Claude"
APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"
PATCH_JS="$HOME/claude-desktop-patch/full-patch.js"
TMP_DIR=$(mktemp -d)

# Pre-flight checks
command -v node >/dev/null || { echo "❌ Node.js not found"; exit 1; }
[ -f "$ASAR" ]     || { echo "❌ Claude.app not found at $ASAR"; exit 1; }
[ -f "$PATCH_JS" ] || { echo "❌ full-patch.js not found at $PATCH_JS"; exit 1; }

# Wait for Claude to close naturally — never force-kill
if pgrep -x "Claude" > /dev/null 2>&1; then
    echo "⏳ Claude is open — waiting for it to close before patching..."
    while pgrep -x "Claude" > /dev/null 2>&1; do
        sleep 30
    done
    sleep 2
    echo "✅ Claude closed — starting patch"
fi

# Backup ASAR, Info.plist and binary (binary backup preserves original fuse state)
mkdir -p "$BACKUP_DIR"
cp "$ASAR" "$BACKUP_DIR/app.asar.bak"
cp "$PLIST" "$BACKUP_DIR/Info.plist.bak"
cp "$BIN"   "$BACKUP_DIR/Claude.bin.bak"
echo "✅ Backup saved (ASAR + Info.plist + binary)"

# Disable the ASAR integrity fuse in the Electron binary
# This must be done before modifying the ASAR, otherwise Electron crashes (SIGTRAP)
# No sudo needed — Claude.app is owned by the current user
echo "⏳ Checking/disabling EnableEmbeddedAsarIntegrityValidation fuse..."
FUSE_OUT=$(npx --yes --package=@electron/fuses@1.8.0 electron-fuses write \
    --app "$APP" \
    EnableEmbeddedAsarIntegrityValidation=off 2>&1 || true)
echo "$FUSE_OUT"
echo "✅ Fuse handled"

# Extract ASAR
echo "⏳ Extracting ASAR..."
node "$HOME/claude-desktop-patch/asar-extract.js" "$ASAR" "$TMP_DIR/extracted"

# Inject into all .vite/build/*.js files (preload scripts — these have DOM access)
# Supports smart update: detects existing patch via END marker and replaces it
BUILD_DIR="$TMP_DIR/extracted/.vite/build"
END_MARKER='// --- CLAUDE RTL PATCH END ---'
INJECTED=0
UPDATED=0

while IFS= read -r -d '' jsfile; do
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
done < <(find "$BUILD_DIR" -name "*.js" -print0)

if [ $((INJECTED + UPDATED)) -gt 0 ]; then
    echo "✅ Injected: $INJECTED new files, updated: $UPDATED files"
else
    echo "❌ No JS files found in $BUILD_DIR"
    rm -rf "$TMP_DIR"
    exit 1
fi

# Repack ASAR
echo "⏳ Repacking ASAR..."
node "$HOME/claude-desktop-patch/asar-pack.js" "$TMP_DIR/extracted" "$TMP_DIR/app.asar"

# Update ASAR hash in Info.plist (no sudo — files owned by current user)
NEW_HASH=$(shasum -a 256 "$TMP_DIR/app.asar" | cut -d' ' -f1)
/usr/libexec/PlistBuddy \
    -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $NEW_HASH" "$PLIST"
echo "✅ Info.plist updated (hash: ${NEW_HASH:0:16}...)"

# Replace live ASAR (no sudo — files owned by current user)
cp "$TMP_DIR/app.asar" "$ASAR"
echo "✅ ASAR replaced"

# Re-sign with ad-hoc signature (no Team ID required)
codesign --force --deep --sign - "$APP"
echo "✅ Re-signed (ad-hoc)"

# Cleanup
rm -rf "$TMP_DIR"

echo ""
echo "✅ Patch applied successfully! Opening Claude Desktop..."
open "$APP"
