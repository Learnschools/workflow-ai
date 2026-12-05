#!/usr/bin/env bash
# Runs inside the emulator job: installs the APK, launches it, takes screenshots and collects logs.
set -x
OUT=device-results; mkdir -p $OUT
APK=android/app/build/outputs/apk/full/release/app-full-release.apk
LITE=android/app/build/outputs/apk/lite/release/app-lite-release.apk
adb logcat -c
adb install -r "$APK" > $OUT/install.txt 2>&1; echo "exit=$?" >> $OUT/install.txt
adb shell pm grant com.workflowai.organizer android.permission.POST_NOTIFICATIONS || true
adb shell am start -W -n com.workflowai.organizer/com.workflowai.app.MainActivity > $OUT/launch.txt 2>&1
sleep 12
adb exec-out screencap -p > $OUT/1-start.png
# Fill the first screen: tap name field area, type, then tap start button (coordinates for 1080x2400 not assumed: use input via JS is not possible, so use keyboard)
adb shell input tap 540 1100; adb shell input text "Enock"; adb shell input keyevent 111
sleep 2; adb exec-out screencap -p > $OUT/2-name.png
adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" > $OUT/focus.txt
adb shell pidof com.workflowai.organizer > $OUT/pid.txt
# Grant notification access and post a fake email-like notification from the shell to exercise the listener
adb shell cmd notification allow_listener com.workflowai.organizer/com.workflowai.app.NotifListener || true
adb shell cmd notification post -S bigtext -t "Thabo Molefe" testtag "Please send me the board pack by Friday 10am" || true
sleep 3
adb shell am force-stop com.workflowai.organizer; adb shell am start -W -n com.workflowai.organizer/com.workflowai.app.MainActivity >> $OUT/launch.txt 2>&1
sleep 10; adb exec-out screencap -p > $OUT/3-relaunch.png
# Lite edition: replaces the full one (same app id and key), must install and launch
adb install -r "$LITE" > $OUT/install-lite.txt 2>&1; echo "exit=$?" >> $OUT/install-lite.txt
adb shell pm clear com.workflowai.organizer || true
adb shell am start -W -n com.workflowai.organizer/com.workflowai.app.MainActivity >> $OUT/launch.txt 2>&1
sleep 10; adb exec-out screencap -p > $OUT/4-lite.png
adb logcat -d > $OUT/logcat-full.txt
grep -E "AndroidRuntime|FATAL|chromium|Console|WorkFlow|workflowai" $OUT/logcat-full.txt | tail -300 > $OUT/logcat-app.txt
exit 0
