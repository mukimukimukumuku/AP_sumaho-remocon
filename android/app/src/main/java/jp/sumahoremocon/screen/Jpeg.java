package jp.sumahoremocon.screen;

import android.graphics.Bitmap;

import java.io.ByteArrayOutputStream;

/** 画面の絵を、送れる大きさの JPEG にする。 */
final class Jpeg {
    private Jpeg() {}

    static void store(Bitmap src, String from) {
        int w = src.getWidth(), h = src.getHeight();
        int max = FrameStore.maxSide();
        Bitmap b = src;
        if (Math.max(w, h) > max) {
            float k = (float) max / Math.max(w, h);
            b = Bitmap.createScaledBitmap(src, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
        b.compress(Bitmap.CompressFormat.JPEG, 60, out);
        FrameStore.put(out.toByteArray(), b.getWidth(), b.getHeight(), from);
        if (b != src) b.recycle();
    }
}
