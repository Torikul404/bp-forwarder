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

# ---------- অ্যাপের শিরোনামে বিল্ড নম্বর (কোন সংস্করণ ফোনে আছে বোঝার জন্য) ----------
import os
ih = pathlib.Path("www/index.html")
ih.write_text(ih.read_text(encoding="utf-8").replace("__BUILD__", "#" + os.environ.get("GITHUB_RUN_NUMBER", "dev")), encoding="utf-8")

# ---------- স্থির সাইন-ইন কি (যেন নতুন APK পুরনোটার উপরেই আপডেট হয়) ----------
# কি ফাইলটা রেপোতে থাকে না; workflow GitHub Secret (KEYSTORE_BASE64) থেকে forwarder.keystore বানিয়ে দেয়
ks_src = pathlib.Path("forwarder.keystore")
if not ks_src.exists():
    sys.exit("forwarder.keystore নেই — GitHub Secrets এ KEYSTORE_BASE64 ও KEYSTORE_PASSWORD দিন")
shutil.copy(ks_src, A / "app/forwarder.keystore")
bg = A / "app/build.gradle"
g = bg.read_text(encoding="utf-8")
if "signingConfigs" not in g:
    g = re.sub(r"android\s*\{", """android {
    signingConfigs {
        forwarder {
            storeFile file("forwarder.keystore")
            storePassword System.getenv("KEYSTORE_PASSWORD")
            keyAlias "forwarder"
            keyPassword System.getenv("KEYSTORE_PASSWORD")
        }
    }""", g, count=1)
    g = re.sub(r"buildTypes\s*\{", """buildTypes {
        debug {
            signingConfig signingConfigs.forwarder
        }""", g, count=1)
    # প্রতিবার বিল্ড নম্বর বাড়ে, নাহলে ফোন "আপডেট" হিসেবে নেয় না
    g = re.sub(r"versionCode\s+\d+", 'versionCode Integer.parseInt(System.getenv("GITHUB_RUN_NUMBER") ?: "1")', g, count=1)
    bg.write_text(g, encoding="utf-8")
    assert "signingConfigs.forwarder" in g and "GITHUB_RUN_NUMBER" in g, "build.gradle প্যাচ হয়নি"
    print("--- build.gradle (প্যাচের পর) ---"); print(g)

# ---------- লোগো: রুটের icon.png থেকে সব সাইজ নিজে বানায় ----------
from PIL import Image, ImageDraw
icon = Image.open("icon.png").convert("RGBA")
bgc = icon.getpixel((0, 0))[:3]
res = A / "app/src/main/res"
for d in res.glob("mipmap-*"):
    for f in list(d.glob("ic_launcher*")):
        f.unlink()
def mask(s, round_):
    m = Image.new("L", (s * 4, s * 4), 0); md = ImageDraw.Draw(m)
    if round_: md.ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
    else: md.rounded_rectangle((0, 0, s * 4 - 1, s * 4 - 1), radius=int(s * 4 * 0.22), fill=255)
    return m.resize((s, s), Image.LANCZOS)
for n, k in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    dd = res / ("mipmap-" + n); dd.mkdir(parents=True, exist_ok=True)
    s = int(48 * k)
    for name, rd in (("ic_launcher.png", False), ("ic_launcher_round.png", True)):
        r = icon.resize((s, s), Image.LANCZOS); r.putalpha(mask(s, rd)); r.save(dd / name)
    f = int(108 * k); layer = Image.new("RGBA", (f, f), bgc + (255,))
    inner = int(f * 72 / 108); layer.paste(icon.resize((inner, inner), Image.LANCZOS), ((f - inner) // 2, (f - inner) // 2))
    layer.save(dd / "bp_icon_fg.png")
(res / "mipmap-anydpi-v26").mkdir(parents=True, exist_ok=True)
adaptive = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/bp_icon_bg"/>
    <foreground android:drawable="@mipmap/bp_icon_fg"/>
</adaptive-icon>
"""
for n in ("ic_launcher.xml", "ic_launcher_round.xml"):
    (res / "mipmap-anydpi-v26" / n).write_text(adaptive, encoding="utf-8")
(res / "values").mkdir(parents=True, exist_ok=True)
(res / "values/bp_colors.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="bp_icon_bg">#%02X%02X%02X</color></resources>\n' % bgc, encoding="utf-8")
print("patch ok")
