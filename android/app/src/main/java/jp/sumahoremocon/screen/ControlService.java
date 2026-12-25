package jp.sumahoremocon.screen;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.webkit.WebView;

/**
 * ユーザー補助のサービス。
 * ・操作する側から届いたタップ・スワイプ・戻る・ホームを、この携帯で行う
 * ・つなぐための見えない小さなページ（受付）を動かし続ける
 * ・画面をつけたままにして、自動ロックがかからないようにする
 * ・Android 11 以上では、画面共有の許可がなくても画面を写せる（予備の映し方）
 */
public class ControlService extends AccessibilityService {
    static volatile ControlService instance;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView engine;
    private PowerManager.WakeLock awake;
    private boolean shooting = false;
    private int shotGap = 1000;

    @Override
    protected void onServiceConnected() {
        instance = this;
        Log2.add("ユーザー補助（遠隔のタップ操作）がオンになりました");
        applyAwake();
        if (Prefs.flag(this, "listening", false)) startEngine();
        // Android 9 以下で「今後表示しない」を選んだときは、再起動のあと画面共有を自動で頼み直す
        if (Prefs.flag(this, "autoProjection", false) && !CaptureService.running) {
            main.postDelayed(() -> {
                try {
                    Intent i = new Intent(this, MainActivity.class);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    i.putExtra(MainActivity.EXTRA_AUTO, true);
                    startActivity(i);
                } catch (Exception e) {
                    Log2.add("画面共有の頼み直しを開けませんでした");
                }
            }, 3000);
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {}

    @Override
    public void onInterrupt() {}

    @Override
    public boolean onUnbind(Intent intent) {
        stopEngine();
        releaseAwake();
        instance = null;
        return super.onUnbind(intent);
    }

    /* ---------- 受付のページ（見えない小さな窓の中で動かす） ---------- */

    void startEngine() {
        main.post(() -> {
            if (engine != null) return;
            try {
                WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
                WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                        1, 1,
                        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                        PixelFormat.TRANSLUCENT);
                lp.gravity = Gravity.TOP | Gravity.START;
                WebView w = new WebView(this);
                Web.setup(w, this, new Bridge(this));
                wm.addView(w, lp);
                w.loadUrl(Web.BASE + "engine.html");
                engine = w;
                Log2.add("受付を始めました");
            } catch (Exception e) {
                Log2.add("受付を始められませんでした：" + e.getClass().getSimpleName());
            }
        });
    }

    void stopEngine() {
        main.post(() -> {
            if (engine == null) return;
            try {
                engine.loadUrl("about:blank");
                ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(engine);
                engine.destroy();
            } catch (Exception ignored) {}
            engine = null;
            FrameStore.active = false;
            Log2.add("受付を止めました");
        });
    }

    boolean engineOn() { return engine != null; }

    /* ---------- 画面をつけたままにする ---------- */

    @SuppressWarnings("deprecation")
    void applyAwake() {
        if (Prefs.flag(this, "keepAwake", true)) {
            if (awake == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                awake = pm.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "sumaho:awake");
                awake.setReferenceCounted(false);
            }
            if (!awake.isHeld()) awake.acquire();
        } else {
            releaseAwake();
        }
    }

    private void releaseAwake() {
        if (awake != null && awake.isHeld()) awake.release();
    }

    @SuppressWarnings("deprecation")
    void wake() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock w = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "sumaho:wake");
        w.acquire(5000);
    }

    boolean locked() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isKeyguardLocked();
    }

    boolean screenOn() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isInteractive();
    }

    /* ---------- タップ・スワイプ・ボタン ---------- */

    int[] size() {
        DisplayMetrics m = new DisplayMetrics();
        ((WindowManager) getSystemService(WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(m);
        return new int[]{m.widthPixels, m.heightPixels};
    }

    private float px(double n, int max) { return (float) Math.max(0, Math.min(max - 1, n * max)); }

    boolean swipe(double x1, double y1, double x2, double y2, long ms) {
        int[] s = size();
        Path p = new Path();
        p.moveTo(px(x1, s[0]), px(y1, s[1]));
        p.lineTo(px(x2, s[0]), px(y2, s[1]));
        long d = Math.max(1, Math.min(ms, 5000));
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(p, 0, d))
                .build();
        return dispatchGesture(g, null, null);
    }

    boolean tap(double x, double y) { return swipe(x, y, x, y, 60); }

    boolean longPress(double x, double y) { return swipe(x, y, x, y, 800); }

    boolean key(String k) {
        switch (k) {
            case "back": return performGlobalAction(GLOBAL_ACTION_BACK);
            case "home": return performGlobalAction(GLOBAL_ACTION_HOME);
            case "recents": return performGlobalAction(GLOBAL_ACTION_RECENTS);
            case "notifications": return performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS);
            case "quick": return performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS);
            case "lock": return Build.VERSION.SDK_INT >= 28 && performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN);
            default: return false;
        }
    }

    /** 選ばれている入力欄の後ろに文字を足す。 */
    boolean typeText(String s) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        AccessibilityNodeInfo f = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (f == null || !f.isEditable()) return false;
        CharSequence now = f.getText();
        String base = now == null ? "" : now.toString();
        if (Build.VERSION.SDK_INT >= 26 && f.isShowingHintText()) base = "";
        Bundle b = new Bundle();
        b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, base + s);
        return f.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b);
    }

    boolean launch(String pkg) {
        Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) return false;
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        startActivity(i);
        return true;
    }

    /* ---------- 予備の映し方：ユーザー補助の画面撮影（Android 11 以上） ---------- */

    void startShots() {
        if (Build.VERSION.SDK_INT < 30 || shooting) return;
        shooting = true;
        shotGap = 1000;
        main.post(this::shoot);
    }

    void stopShots() { shooting = false; }

    private void shoot() {
        if (Build.VERSION.SDK_INT < 30) return;
        if (!shooting || !FrameStore.active || CaptureService.running) { shooting = false; return; }
        takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
            @Override
            public void onSuccess(ScreenshotResult r) {
                try {
                    Bitmap hw = Bitmap.wrapHardwareBuffer(r.getHardwareBuffer(), r.getColorSpace());
                    if (hw != null) {
                        Bitmap sw = hw.copy(Bitmap.Config.ARGB_8888, false);
                        hw.recycle();
                        Jpeg.store(sw, "screenshot");
                        sw.recycle();
                    }
                    r.getHardwareBuffer().close();
                } catch (Exception ignored) {}
                shotGap = Math.max(400, shotGap - 100);
                main.postDelayed(ControlService.this::shoot, shotGap);
            }

            @Override
            public void onFailure(int code) {
                shotGap = Math.min(3000, shotGap + 300);
                main.postDelayed(ControlService.this::shoot, shotGap);
            }
        });
    }
}
