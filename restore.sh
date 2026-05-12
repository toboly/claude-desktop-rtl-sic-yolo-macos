#!/usr/bin/env bash
set -euo pipefail
# restore.sh — Emergency restore: revert Claude Desktop to original state

APP="/Applications/Claude.app"
BACKUP_DIR="$HOME/claude-desktop-patch/backup"

[ -f "$BACKUP_DIR/app.asar.bak" ] || {
    echo "❌ No backup found at $BACKUP_DIR"
    echo "   Cannot restore — backup was not created yet."
    exit 1
}

# Close Claude if running
if pgrep -x "Claude" > /dev/null 2>&1; then
    echo "⏳ Closing Claude..."
    pkill -x Claude 2>/dev/null || true
    sleep 2
fi

# Restore binary (restores original fuse state)
if [ -f "$BACKUP_DIR/Claude.bin.bak" ]; then
    cp "$BACKUP_DIR/Claude.bin.bak" "$APP/Contents/MacOS/Claude"
    echo "✅ Binary restored (original fuse state)"
fi

# Restore ASAR and Info.plist
cp "$BACKUP_DIR/app.asar.bak"   "$APP/Contents/Resources/app.asar"
cp "$BACKUP_DIR/Info.plist.bak" "$APP/Contents/Info.plist"
echo "✅ ASAR and Info.plist restored"

# Re-sign
codesign --force --deep --sign - "$APP"
echo "✅ Re-signed"

echo ""
echo "✅ Claude restored to original state."
open "$APP"
