#!/usr/bin/env bash
set -euo pipefail
# install.sh — One-command installer for Claude Desktop RTL+SIC+YOLO (macOS)
# Works for any macOS user — no hardcoded paths

INSTALL_DIR="$HOME/claude-desktop-patch"
REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST_DEST="$HOME/Library/LaunchAgents/com.claude.rtl.patcher.plist"

echo "==================================================="
echo "  Claude Desktop RTL + SIC + YOLO — Install"
echo "==================================================="
echo "Installing to: $INSTALL_DIR"
echo ""

# Pre-flight checks
[[ "$(uname)" == "Darwin" ]] || { echo "❌ macOS only. Exiting."; exit 1; }
[ -d "/Applications/Claude.app" ] || {
    echo "❌ Claude Desktop not found at /Applications/Claude.app"
    echo "   Download from: https://claude.ai/download"
    exit 1
}
command -v node >/dev/null || {
    echo "❌ Node.js not found."
    echo "   Install from: https://nodejs.org"
    exit 1
}

echo "✅ macOS detected"
echo "✅ Claude Desktop found"
echo "✅ Node.js $(node --version) found"
echo ""

# Copy patch files
mkdir -p "$INSTALL_DIR/backup"
for f in patch.sh restore.sh asar-extract.js asar-pack.js full-patch.js; do
    cp "$REPO_DIR/$f" "$INSTALL_DIR/$f"
done
chmod +x "$INSTALL_DIR/patch.sh" "$INSTALL_DIR/restore.sh"
echo "✅ Files copied to $INSTALL_DIR"

# Install @electron/fuses locally (avoids npx which hangs on older npm versions)
echo "⏳ Installing @electron/fuses (required to disable ASAR integrity check)..."
cd "$INSTALL_DIR" && npm install @electron/fuses@1.8.0 --save-exact --no-audit --no-fund 2>/dev/null
cd "$REPO_DIR"
echo "✅ @electron/fuses installed"

# Generate launchd plist with correct absolute path
# (launchd does not support $HOME in plist files — path is filled at install time)
sed "s|__INSTALL_DIR__|$INSTALL_DIR|g" \
    "$REPO_DIR/launchd/com.claude.rtl.patcher.plist.template" \
    > "$PLIST_DEST"
echo "✅ launchd plist installed → $PLIST_DEST"

echo ""
echo "--- Applying patch (Claude must be closed) ---"
echo ""

# Apply the patch — waits for Claude to close naturally, never force-kills
bash "$INSTALL_DIR/patch.sh"

echo ""

# Load launchd agent — auto-repatches after Claude updates
launchctl unload "$PLIST_DEST" 2>/dev/null || true
launchctl load "$PLIST_DEST"
echo "✅ launchd watcher active (auto-repatch after Claude updates)"

echo ""
echo "==================================================="
echo "  Installation complete!"
echo "==================================================="
echo ""
echo "  Emergency restore:  bash ~/claude-desktop-patch/restore.sh"
echo "  View logs:          tail -f /tmp/claude-patcher.log"
echo "  Uninstall:          bash \"$REPO_DIR/uninstall.sh\""
echo ""
