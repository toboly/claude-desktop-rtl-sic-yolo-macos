#!/usr/bin/env bash
set -euo pipefail
# uninstall.sh — Remove Claude Desktop RTL+SIC+YOLO patch completely

PLIST="$HOME/Library/LaunchAgents/com.claude.rtl.patcher.plist"
INSTALL_DIR="$HOME/claude-desktop-patch"

echo "==================================================="
echo "  Claude Desktop RTL Patch — Uninstall"
echo "==================================================="
echo ""

# Step 1: Restore Claude to original state
if [ -f "$INSTALL_DIR/restore.sh" ]; then
    echo "--- Restoring Claude to original state ---"
    bash "$INSTALL_DIR/restore.sh"
    echo ""
else
    echo "⚠️  No restore.sh found at $INSTALL_DIR — skipping restore"
    echo "   Claude may still have the patch applied."
    echo ""
fi

# Step 2: Remove launchd agent
if [ -f "$PLIST" ]; then
    launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    echo "✅ launchd agent removed"
else
    echo "ℹ️  No launchd agent found — skipping"
fi

# Step 3: Remove patch directory
if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR"
    echo "✅ $INSTALL_DIR removed"
else
    echo "ℹ️  $INSTALL_DIR not found — already removed"
fi

echo ""
echo "==================================================="
echo "  Uninstall complete. Claude is back to original."
echo "==================================================="
echo ""
