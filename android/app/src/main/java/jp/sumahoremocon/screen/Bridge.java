package jp.sumahoremocon.screen;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Collections;
import java.util.List;

/** ページ（JavaScript）からアプリの機能を呼ぶための窓口。 */
public class Bridge {
    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());

    Bridge(Context ctx) { this.ctx = ctx; }

    private static ControlService cs() { return ControlService.instance; }

    @JavascriptInterface
    public String status() {
        try {
            ControlService c = cs();
            JSONObject o = new JSONObject();
            o.put("control", c != null);
            o.put("engine", c != null && c.engineOn());
            o.put("projection", CaptureService.running);
            o.put("shotOk", Build.VERSION.SDK_INT >= 30);
            o.put("source", FrameStore.source);
            o.put("active", FrameStore.active);
            o.put("listening", Prefs.flag(ctx, "listening", false));
            o.put("keepAwake", Prefs.flag(ctx, "keepAwake", true));
            o.put("autoProjection", Prefs.flag(ctx, "autoProjection", false));
            o.put("tailnetOnly", Prefs.flag(ctx, "tailnetOnly", false));
            o.put("locked", c != null && c.locked());
            o.put("screenOn", c == null || c.screenOn());
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("device", Web.device());
            if (c != null) { int[] s = c.size(); o.put("w", s[0]); o.put("h", s[1]); }
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String creds() {
        try {
            JSONObject o = new JSONObject();
            o.put("room", Prefs.room(ctx));
            o.put("pass", Prefs.pass(ctx));
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    @JavascriptInterface
    public void renew() {
        Prefs.renew(ctx);
        Log2.add("部屋番号と合言葉を作り直しました");
        restartEngine();
    }

    @JavascriptInterface
    public String log() { return Log2.text(); }

    @JavascriptInterface
    public void note(String s) { if (s != null && s.length() < 300) Log2.add(s); }

    @JavascriptInterface
    public void setFlag(String key, boolean v) {
        if (!key.matches("listening|keepAwake|autoProjection|tailnetOnly")) return;
        Prefs.setFlag(ctx, key, v);
        ControlService c = cs();
        if (c == null) return;
        if (key.equals("listening")) { if (v) c.startEngine(); else c.stopEngine(); }
        if (key.equals("keepAwake")) main.post(c::applyAwake);
        if (key.equals("tailnetOnly")) restartEngine();
    }

    private void restartEngine() {
        ControlService c = cs();
        if (c == null || !Prefs.flag(ctx, "listening", false)) return;
        c.stopEngine();
        main.postDelayed(c::startEngine, 500);
    }

    /* 画面を送るか止めるか（操作する側がつながったら true） */
    @JavascriptInterface
    public void setActive(boolean on, int fps) {
        FrameStore.fps = Math.max(1, Math.min(fps, 15));
        FrameStore.active = on;
        ControlService c = cs();
        if (c == null) return;
        if (on && !CaptureService.running) c.startShots();
        if (!on) c.stopShots();
    }

    @JavascriptInterface
    public boolean tap(double x, double y) { ControlService c = cs(); return c != null && c.tap(x, y); }

    @JavascriptInterface
    public boolean longPress(double x, double y) { ControlService c = cs(); return c != null && c.longPress(x, y); }

    @JavascriptInterface
    public boolean swipe(double x1, double y1, double x2, double y2, int ms) { ControlService c = cs(); return c != null && c.swipe(x1, y1, x2, y2, ms); }

    @JavascriptInterface
    public boolean key(String k) { ControlService c = cs(); return c != null && k != null && c.key(k); }

    @JavascriptInterface
    public boolean text(String s) { ControlService c = cs(); return c != null && s != null && s.length() <= 2000 && c.typeText(s); }

    @JavascriptInterface
    public void wake() { ControlService c = cs(); if (c != null) c.wake(); }

    @JavascriptInterface
    public boolean launch(String pkg) {
        ControlService c = cs();
        try { return c != null && pkg != null && c.launch(pkg); } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public String apps() {
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(i, 0);
            Collections.sort(list, new ResolveInfo.DisplayNameComparator(pm));
            JSONArray a = new JSONArray();
            for (ResolveInfo r : list) {
                String pkg = r.activityInfo.packageName;
                if (pkg.equals(ctx.getPackageName())) continue;
                JSONObject o = new JSONObject();
                o.put("pkg", pkg);
                o.put("name", String.valueOf(r.loadLabel(pm)));
                a.put(o);
            }
            return a.toString();
        } catch (Exception e) { return "[]"; }
    }

    /* ---------- 設定画面を開く（古い携帯の画面で押すもの） ---------- */

    @JavascriptInterface
    public void openAccessibility() { open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }

    @JavascriptInterface
    public void openBattery() {
        if (Build.VERSION.SDK_INT >= 23) open(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    }

    @JavascriptInterface
    public void openSecurity() { open(new Intent(Settings.ACTION_SECURITY_SETTINGS)); }

    @JavascriptInterface
    public void startProjection() {
        main.post(() -> {
            if (ctx instanceof MainActivity) ((MainActivity) ctx).askProjection();
        });
    }

    @JavascriptInterface
    public void stopProjection() {
        Intent i = new Intent(ctx, CaptureService.class).setAction(CaptureService.ACTION_STOP);
        ctx.startService(i);
    }

    private void open(Intent i) {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { ctx.startActivity(i); } catch (Exception e) {
            try { ctx.startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        }
    }
}
