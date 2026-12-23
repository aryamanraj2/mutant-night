#!/bin/sh
# Builds "Mutant Night.app" into apps/notch/build. It reads the run directory this repo writes to:
#   open "apps/notch/build/Mutant Night.app"
#   NIGHT_RUNS_DIR=/some/other/dir open "apps/notch/build/Mutant Night.app"
set -eu
cd "$(dirname "$0")"
repo=$(cd ../.. && pwd)
swift build -c release --disable-sandbox
app="build/Mutant Night.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources"
cp "$(swift build -c release --disable-sandbox --show-bin-path)/Notch" "$app/MacOS/Notch"
node -e 'console.log(JSON.stringify({ node: process.execPath, repo: process.argv[1], runs: process.argv[1] + "/runs" }))' "$repo" > "$app/Resources/settings.json"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Notch</string>
<key>CFBundleIdentifier</key><string>dev.mutantnight.notch</string>
<key>CFBundleName</key><string>Mutant Night</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "build/Mutant Night.app"
echo "Built $(pwd)/build/Mutant Night.app"
