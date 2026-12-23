#!/bin/zsh
# Builds the app file: zsh scripts/apk.sh  (needed when something native or the version changes; else scripts/push-update.sh)
# 1 GB of metaspace: with the 512 MB of the generated project the compile of expo-updates runs out (24 Dec 2026).
# Compiled C++ is kept by ccache (brew install ccache) and Gradle's finished steps by its build cache, both in CACHE.
set -e -o pipefail
cd ${0:a:h}/..
CACHE=${PANDA_CACHE:-/Volumes/T7S/.panda-build}; mkdir -p $CACHE/ccache $CACHE/gradle
export JAVA_HOME=${JAVA_HOME:-/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home} ANDROID_HOME=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}
if command -v ccache >/dev/null; then
  export CCACHE_DIR=$CACHE/ccache CCACHE_MAXSIZE=3G CMAKE_C_COMPILER_LAUNCHER=ccache CMAKE_CXX_COMPILER_LAUNCHER=ccache
  export CCACHE_SLOPPINESS=pch_defines,time_macros,include_file_mtime,include_file_ctime
  ccache -z >/dev/null
fi
print -r -- "settingsEvaluated { s -> s.buildCache.local.directory = new File('$CACHE/gradle') }" > $CACHE/cache.init.gradle
python3 -c 'import json,re; p="src/lib/version.ts"; s=open(p).read(); open(p,"w").write(re.sub(r"\"\d+\.\d+\.\d+\"", "\"%s\"" % json.load(open("app.json"))["expo"]["version"], s))'
npx expo prebuild -p android --no-install 2>&1 | tail -3
START=$SECONDS
(cd android && ./gradlew assembleRelease "-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=1g" --build-cache -I $CACHE/cache.init.gradle -PreactNativeArchitectures=arm64-v8a --max-workers=4 --console=plain 2>&1 | tail -15)
echo "gradle: $((SECONDS - START)) s"; command -v ccache >/dev/null && ccache -s | head -8
F=android/app/build/outputs/apk/release/app-release.apk
ls -la $F; grep version android/app/build/outputs/apk/release/output-metadata.json
unzip -p $F assets/fingerprint > scripts/runtime.txt; echo "runtime $(cat scripts/runtime.txt)"
