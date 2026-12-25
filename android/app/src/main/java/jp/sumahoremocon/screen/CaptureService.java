package jp.sumahoremocon.screen;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import java.nio.ByteBuffer;

/**
 * 画面共有（MediaProjection）で古い携帯の画面を写し続けるサービス。
 * 一度許可したら、遠隔の接続が切れても止めず、電源が切れるか「止める」を押すまで続けます。
 */
public class CaptureService extends Service {
    static final String EXTRA_CODE = "code";
    static final String EXTRA_DATA = "data";
    static final String ACTION_STOP = "jp.sumahoremocon.screen.STOP";
    private static final String CH = "capture";

    static volatile boolean running = false;

    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private HandlerThread thread;
    private long last = 0;

    @Override
    public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        if (intent == null || projection != null) return START_NOT_STICKY;
        int code = intent.getIntExtra(EXTRA_CODE, 0);
        Intent data = intent.getParcelableExtra(EXTRA_DATA);
        if (data == null) { stopSelf(); return START_NOT_STICKY; }
        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        try {
            projection = mpm.getMediaProjection(code, data);
        } catch (Exception e) {
            projection = null;
        }
        if (projection == null) { Log2.add("画面共有を始められませんでした"); stopSelf(); return START_NOT_STICKY; }
        thread = new HandlerThread("capture");
        thread.start();
        Handler h = new Handler(thread.getLooper());
        projection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                Log2.add("画面共有が止まりました");
                stopSelf();
            }
        }, h);
        DisplayMetrics m = new DisplayMetrics();
        ((WindowManager) getSystemService(WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(m);
        int w = m.widthPixels, hh = m.heightPixels;
        float k = Math.min(1f, (float) FrameStore.maxSide() / Math.max(w, hh));
        int vw = Math.max(2, Math.round(w * k) / 2 * 2), vh = Math.max(2, Math.round(hh * k) / 2 * 2);
        reader = ImageReader.newInstance(vw, vh, PixelFormat.RGBA_8888, 2);
        reader.setOnImageAvailableListener(this::onImage, h);
        display = projection.createVirtualDisplay("sumaho", vw, vh, m.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, h);
        running = true;
        Log2.add("画面共有を始めました（" + vw + "×" + vh + "）");
        return START_NOT_STICKY;
    }

    private void onImage(ImageReader r) {
        Image img = null;
        try {
            img = r.acquireLatestImage();
            if (img == null) return;
            long now = SystemClock.uptimeMillis();
            if (!FrameStore.active || now - last < 1000 / Math.max(1, FrameStore.fps)) return;
            last = now;
            Image.Plane p = img.getPlanes()[0];
            ByteBuffer buf = p.getBuffer();
            int pixel = p.getPixelStride(), row = p.getRowStride();
            int w = img.getWidth(), h = img.getHeight();
            int padW = w + (row - pixel * w) / pixel;
            Bitmap full = Bitmap.createBitmap(padW, h, Bitmap.Config.ARGB_8888);
            full.copyPixelsFromBuffer(buf);
            Bitmap crop = padW == w ? full : Bitmap.createBitmap(full, 0, 0, w, h);
            Jpeg.store(crop, "projection");
            if (crop != full) crop.recycle();
            full.recycle();
        } catch (Exception e) {
            // 1コマ落としても次のコマで続ける
        } finally {
            if (img != null) img.close();
        }
    }

    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH, "画面の共有", NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        Notification n = b.setContentTitle("スマホリモコン：画面を共有しています")
                .setContentText("遠隔から見られる状態です。止めるときはアプリを開いて「画面の共有を止める」")
                .setSmallIcon(android.R.drawable.ic_menu_share)
                .setOngoing(true)
                .setContentIntent(pi)
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(1, n);
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if ("projection".equals(FrameStore.source)) FrameStore.clear();
        try { if (display != null) display.release(); } catch (Exception ignored) {}
        try { if (reader != null) reader.close(); } catch (Exception ignored) {}
        try { if (projection != null) projection.stop(); } catch (Exception ignored) {}
        if (thread != null) thread.quitSafely();
        projection = null;
        super.onDestroy();
    }
}
