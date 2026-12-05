#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" ]]; then
  printf 'Set ANDROID_HOME to an SDK with platform 35 and build-tools 35.0.0.\n' >&2
  exit 1
fi
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
output="$PWD/build"
mkdir -p "$output"
stage="$(mktemp -d "$output/stage.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/classes" "$stage/dex" "$stage/assets"
cp ../../LICENSE ../../NOTICE "$stage/assets/"
"$tools/aapt2" compile --dir res -o "$stage/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -A "$stage/assets" -o "$stage/resources.apk" "$stage/resources.zip"
javac -encoding UTF-8 --release 11 -classpath "$platform" -d "$stage/classes" src/com/designdesk/mobile/*.java
jar --create --file "$stage/classes.jar" -C "$stage/classes" .
"$tools/d8" --lib "$platform" --min-api 28 --output "$stage/dex" "$stage/classes.jar"
jar --update --file "$stage/resources.apk" -C "$stage/dex" classes.dex
"$tools/zipalign" -f 4 "$stage/resources.apk" "$stage/aligned.apk"
key="$output/debug.keystore"
if [[ ! -e "$key" ]]; then
  (umask 077 && keytool -genkeypair -keystore "$key" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=DesignDesk Debug')
fi
"$tools/apksigner" sign --ks "$key" --ks-pass pass:android --key-pass pass:android \
  --out "$stage/designdesk-debug.apk" "$stage/aligned.apk"
"$tools/apksigner" verify "$stage/designdesk-debug.apk"
mv -- "$stage/designdesk-debug.apk" "$output/designdesk-debug.apk"
printf '%s\n' "$output/designdesk-debug.apk"
