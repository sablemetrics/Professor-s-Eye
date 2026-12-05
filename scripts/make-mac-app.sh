#!/bin/zsh
# Builds "Professor's Eye.app" (the real app: its own window, no command line) in the project root folder from
# the current code: renders the icon (scripts/mac/icon.svg → scripts/mac/AppIcon.icns), builds the page and the app,
# packages it with electron-builder (--dir: just the .app) and copies the .app here.
# Run it again after changing the code (or the icon): the .app is a snapshot of the code when it was built.
# Data stays in the app's user data folder, the same one `npm start` uses, so rebuilding keeps it.
# Usage: scripts/make-mac-app.sh   (or npm run mac-app)
set -eu
setopt null_glob
project="${0:A:h:h}"
name="Professor's Eye"
cd "$project"
# Apps started from Finder (or VS Code's terminal) can leave this set; Electron must not run as Node.
unset ELECTRON_RUN_AS_NODE
# The icon: every size of the .icns from the SVG.
tmp=$(mktemp -d)
set="$tmp/AppIcon.iconset"
mkdir -p "$set"
sips -s format png scripts/mac/icon.svg --out "$tmp/icon.png" >/dev/null 2>&1
for s in 16 32 128 256 512; do
  sips -z $s $s "$tmp/icon.png" --out "$set/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$tmp/icon.png" --out "$set/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$set" -o scripts/mac/AppIcon.icns
rm -rf "$tmp"
npm run -s build
# Unsigned build (no developer certificate needed); signed ad hoc below so macOS accepts it.
rm -rf app/release/mac*/"$name.app"
(cd app && CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir --publish never)
built=$(ls -d app/release/mac*/"$name.app" | head -1)
rm -rf "$project/$name.app"
ditto "$built" "$project/$name.app"
codesign --force --deep --sign - "$project/$name.app" 2>/dev/null
touch "$project/$name.app" # refresh the icon in Finder
echo "Created $project/$name.app"
