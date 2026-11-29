package com.boostplus.forwarder;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // পারমিশনের পপ-আপ শুধু প্রথমবার; পরে আর বিরক্ত করবে না
        SharedPreferences sp = getSharedPreferences("bp_prefs", MODE_PRIVATE);
        if (!sp.getBoolean("asked_notif", false)) {
            sp.edit().putBoolean("asked_notif", true).apply();
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
            }
        }
        Intent svc = new Intent(this, KeepAliveService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(svc); else startService(svc);
        } catch (Exception e) { /* পরের বার অ্যাপ খুললে আবার চেষ্টা হবে */ }
        if (!sp.getBoolean("asked_battery", false)) {
            sp.edit().putBoolean("asked_battery", true).apply();
            try {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (Build.VERSION.SDK_INT >= 23 && pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                    Intent b = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    b.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(b);
                }
            } catch (Exception e) { /* ব্যাটারি সেটিংস হাতে দিন */ }
        }
    }
}
