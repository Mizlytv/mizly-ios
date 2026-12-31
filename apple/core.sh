#!/bin/bash
# Makes Mizly itself into something Swift can call: bash apple/core.sh <folder of Mizly, with its pages built>
set -euo pipefail
to=$PWD/vendor; cd "$1"; rm -rf "$to" && mkdir -p "$to"
program=.; [ ! -d server ] || program=./server   # where it is in Mizly
make() {
  local sdk; sdk=$(xcrun --sdk $1 --show-sdk-path)
  local flags="-arch arm64 -isysroot $sdk $2"
  CGO_ENABLED=1 GOOS=ios GOARCH=arm64 CC="$(xcrun --sdk $1 -f clang)" CGO_CFLAGS="$flags" CGO_LDFLAGS="$flags" \
    go build -trimpath -buildmode=c-archive -ldflags="-s -w" -o "$to/$1/libmizly.a" $program
  mkdir -p "$to/$1/include/MizlyCore" && mv "$to/$1/libmizly.h" "$to/$1/include/MizlyCore/"
  # What Go needs from Apple comes along by itself wherever this is imported.
  echo 'module MizlyCore { header "libmizly.h" export * link "resolv" link framework "CoreFoundation" link framework "Security" }' > "$to/$1/include/MizlyCore/module.modulemap"
}
make iphoneos -miphoneos-version-min=17.4
make iphonesimulator -mios-simulator-version-min=17.4
cd "$to" && xcodebuild -create-xcframework -library iphoneos/libmizly.a -headers iphoneos/include -library iphonesimulator/libmizly.a -headers iphonesimulator/include -output MizlyCore.xcframework
