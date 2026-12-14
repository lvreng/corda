#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK_BASE="${CORDA_ANDROID_BASE:-$HOME/.local/share/corda-android-sdk}"

if [ -x "$SDK_BASE/jdk21/current/bin/java" ]; then
  export JAVA_HOME="$SDK_BASE/jdk21/current"
elif [ -x "$SDK_BASE/jdk/current/bin/java" ]; then
  export JAVA_HOME="$SDK_BASE/jdk/current"
fi

export ANDROID_HOME="${ANDROID_HOME:-$SDK_BASE/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

# Provision persistent local release keystore (mode 600, never stored inside repo)
KS_DIR="$HOME/.config/corda"
KS_PATH="$KS_DIR/corda-release.jks"
KS_PASS_FILE="$KS_DIR/corda-release.pass"
mkdir -p "$KS_DIR"
chmod 700 "$KS_DIR"

if [ ! -f "$KS_PATH" ] || [ ! -f "$KS_PASS_FILE" ]; then
  rm -f "$KS_PATH" "$KS_PASS_FILE"
  KS_PASS="$(openssl rand -hex 16)"
  printf '%s' "$KS_PASS" > "$KS_PASS_FILE"
  chmod 600 "$KS_PASS_FILE"
  keytool -genkeypair -v \
    -keystore "$KS_PATH" \
    -storepass "$KS_PASS" \
    -keypass "$KS_PASS" \
    -alias corda \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Corda Mobile, OU=Corda, O=Corda, L=Local, S=Local, C=CN" >/dev/null 2>&1
  chmod 600 "$KS_PATH"
fi

export CORDA_KEYSTORE_PATH="$KS_PATH"
export CORDA_KEYSTORE_PASS="$(cat "$KS_PASS_FILE")"
export CORDA_KEY_ALIAS="corda"

# Pass proxy settings to Gradle if local HTTP_PROXY is active (bypass proxy for domestic Aliyun mirror)
GRADLE_PROXY_OPTS=(
  "-Dhttp.nonProxyHosts=localhost|127.0.0.1|*.aliyun.com"
  "-Dhttps.nonProxyHosts=localhost|127.0.0.1|*.aliyun.com"
  "-Dorg.gradle.internal.http.connectionTimeout=60000"
  "-Dorg.gradle.internal.http.socketTimeout=60000"
)
if [ -n "${HTTPS_PROXY:-}" ]; then
  PROXY_CLEAN="${HTTPS_PROXY#http://}"
  PROXY_CLEAN="${PROXY_CLEAN#https://}"
  PROXY_HOST="${PROXY_CLEAN%%:*}"
  PROXY_PORT="${PROXY_CLEAN##*:}"
  if [ -n "$PROXY_HOST" ] && [ -n "$PROXY_PORT" ]; then
    GRADLE_PROXY_OPTS+=(
      "-Dhttp.proxyHost=${PROXY_HOST}"
      "-Dhttp.proxyPort=${PROXY_PORT}"
      "-Dhttps.proxyHost=${PROXY_HOST}"
      "-Dhttps.proxyPort=${PROXY_PORT}"
    )
  fi
fi

echo "=== 1. Building Corda Native Mobile Web Bundle ==="
cd "$ROOT_DIR/web"
VITE_CORDA_NATIVE=1 npx vite build

echo "=== 2. Syncing Capacitor Android Assets ==="
npx cap sync android

echo "=== 3. Compiling Signed Release APK (Gradle assembleRelease) ==="
cd "$ROOT_DIR/web/android"
chmod +x ./gradlew
./gradlew assembleRelease "${GRADLE_PROXY_OPTS[@]}" --no-daemon

APK_SRC="$ROOT_DIR/web/android/app/build/outputs/apk/release/app-release.apk"
mkdir -p "$ROOT_DIR/dist"
APK_OUT="$ROOT_DIR/dist/Corda-Mobile.apk"
cp -f "$APK_SRC" "$APK_OUT"

echo "=== 4. Verifying APK Signature ==="
APKSIGNER="$(find "$ANDROID_HOME/build-tools" -name apksigner | sort -V | tail -n 1)"
if [ -n "$APKSIGNER" ]; then
  "$APKSIGNER" verify --print-certs "$APK_OUT"
fi

ls -lh "$APK_OUT"
echo "CORDA_ANDROID_APK_BUILT_OK=$APK_OUT"
