package jp.sumahoremocon.screen;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;

/** 古い携帯で開く、設定と状態の画面。 */
public class MainActivity extends Activity {
    static final String EXTRA_AUTO = "auto";
    private static final int REQ_PROJECTION = 7;
    private WebView web;
    private boolean auto = false;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        Web.setup(web, this, new Bridge(this));
        web.setWebChromeClient(new android.webkit.WebChromeClient());
        setContentView(web);
        web.loadUrl(Web.BASE + "setup.html");
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handle(i);
    }

    private void handle(Intent i) {
        if (i != null && i.getBooleanExtra(EXTRA_AUTO, false) && !CaptureService.running) {
            auto = true;
            Log2.add("再起動のあと、画面共有を自動で頼み直します");
            askProjection();
        }
    }

    void askProjection() {
        if (CaptureService.running) return;
        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        startActivityForResult(mpm.createScreenCaptureIntent(), REQ_PROJECTION);
    }

    @Override
    protected void onActivityResult(int req, int code, Intent data) {
        super.onActivityResult(req, code, data);
        if (req != REQ_PROJECTION) return;
        if (code != RESULT_OK || data == null) {
            Log2.add("画面共有が許可されませんでした");
            return;
        }
        Intent s = new Intent(this, CaptureService.class)
                .putExtra(CaptureService.EXTRA_CODE, code)
                .putExtra(CaptureService.EXTRA_DATA, data);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(s); else startService(s);
        if (auto) { auto = false; moveTaskToBack(true); }
    }

    @Override
    public void onBackPressed() {
        // 閉じずに後ろへ回す（受付は続ける）
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
