#!/bin/bash
# Puts Stemroom.app on the desktop: a double click starts the server and opens it in the browser, quitting the app stops it.
#     webui/make_mac_app.sh [folder for the app]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
app="${1:-$HOME/Desktop}/Stemroom.app"
if [ -e "$app" ]; then echo "$app already exists, move it away first" >&2; exit 1; fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/app.applescript" <<'SCRIPT'
property root : "@ROOT@"
property address : "http://localhost:7861"
property server : ""

on answers()
	try
		do shell script "/usr/bin/curl -s -m 2 " & address & " | /usr/bin/grep -q '<title>Stemroom'"
		return true
	end try
	return false
end answers

on openPage()
	if not answers() then
		set server to do shell script "cd " & quoted form of root & " && mkdir -p logs && { if [ -d notes-trial ]; then export NOTES_HOME=\"$PWD/notes-trial\"; fi; LANG=en_US.UTF-8 PORT=7861 nohup .venv/bin/python webui/server.py > logs/stemroom.log 2>&1 < /dev/null & echo $!; }"
		repeat 120 times
			if answers() then exit repeat
			delay 0.5
		end repeat
		if not answers() then
			display alert "Stemroom не запустился" message "Подробности в файле " & root & "/logs/stemroom.log"
			return
		end if
	end if
	open location address
end openPage

on run
	set server to ""
	openPage()
end run

on reopen
	openPage()
end reopen

on quit
	if server is not "" then
		try
			do shell script "/bin/ps -p " & server & " -o command= | /usr/bin/grep -q webui/server.py && /bin/kill " & server
		end try
		set server to ""
	end if
	continue quit
end quit
SCRIPT
quoted="$(printf '%s' "$root" | sed 's/[\\"]/\\&/g; s/[&|\\]/\\&/g')"
sed -i '' "s|@ROOT@|$quoted|" "$tmp/app.applescript"
osacompile -s -o "$app" "$tmp/app.applescript"

cat > "$tmp/icon.js" <<'SCRIPT'
ObjC.import("AppKit")
function run([target]) {
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, 1024, 1024, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep))
  $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.34, 0.3, 0.78, 1).setFill
  $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(100, 100, 824, 824), 185, 185).fill
  const drum = $("🥁"), look = $({ NSFont: $.NSFont.systemFontOfSize(520) }), size = drum.sizeWithAttributes(look)
  drum.drawAtPointWithAttributes($.NSMakePoint(512 - size.width / 2, 512 - size.height / 2), look)
  rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(target, true)
}
SCRIPT
osascript -l JavaScript "$tmp/icon.js" "$tmp/icon.png"
mkdir "$tmp/icon.iconset"
for size in 16 32 128 256 512; do
  sips -z $size $size "$tmp/icon.png" --out "$tmp/icon.iconset/icon_${size}x$size.png" > /dev/null
  sips -z $((size * 2)) $((size * 2)) "$tmp/icon.png" --out "$tmp/icon.iconset/icon_${size}x$size@2x.png" > /dev/null
done
iconutil -c icns "$tmp/icon.iconset" -o "$app/Contents/Resources/applet.icns"
rm -f "$app/Contents/Resources/Assets.car"
plutil -remove CFBundleIconName "$app/Contents/Info.plist" > /dev/null 2>&1 || true
plutil -replace CFBundleIdentifier -string local.stemroom "$app/Contents/Info.plist"
plutil -replace NSDocumentsFolderUsageDescription -string "Программа и ваши записи лежат в папке «Документы»." "$app/Contents/Info.plist"
codesign --force --sign - "$app"
echo "$app"
