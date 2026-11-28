"""cap add android এর পর চালানো হয়: পারমিশন, ফোরগ্রাউন্ড সার্ভিস, MainActivity বসায়।"""
import pathlib, re, shutil, sys

A = pathlib.Path("android")
man = A / "app/src/main/AndroidManifest.xml"
s = man.read_text(encoding="utf-8")

for p in ["INTERNET", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_SPECIAL_USE", "WAKE_LOCK",
          "POST_NOTIFICATIONS", "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS"]:
    if 'android.permission.%s"' % p not in s:
        s = s.replace("</manifest>", '    <uses-permission android:name="android.permission.%s" />\n</manifest>' % p)

if "usesCleartextTraffic" not in s:
    s = s.replace("<application", '<application android:usesCleartextTraffic="true"', 1)

svc = '''    <service android:name=".KeepAliveService" android:exported="false" android:foregroundServiceType="specialUse">
      <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="WhatsApp order forwarding"/>
    </service>
'''
if "KeepAliveService" not in s:
    s = s.replace("</application>", svc + "  </application>", 1)
man.write_text(s, encoding="utf-8")

pkg = A / "app/src/main/java/com/boostplus/forwarder"
pkg.mkdir(parents=True, exist_ok=True)
src = next((d for d in ["java", "android-patch/java", "."] if pathlib.Path(d, "KeepAliveService.java").exists()), None)
if not src:
    sys.exit("KeepAliveService.java/MainActivity.java খুঁজে পাওয়া যায়নি (java/ ফোল্ডারে রাখুন)")
for f in ["MainActivity.java", "KeepAliveService.java"]:
    shutil.copy(pathlib.Path(src, f), pkg / f)

vg = A / "variables.gradle"
if vg.exists():
    t = vg.read_text(encoding="utf-8")
    t = re.sub(r"minSdkVersion\s*=\s*\d+", "minSdkVersion = 24", t)
    vg.write_text(t, encoding="utf-8")
print("patch ok")
