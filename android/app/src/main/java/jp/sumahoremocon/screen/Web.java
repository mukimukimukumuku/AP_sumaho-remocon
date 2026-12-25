package jp.sumahoremocon.screen;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * アプリの中のページを https のアドレスで開くための仕組み。
 * https で開くと、ページの中で直通の通信（WebRTC）や暗号が使えます。
 */
final class Web {
    private Web() {}

    static final String HOST = "appassets.androidplatform.net";
    static final String BASE = "https://" + HOST + "/assets/";

    @SuppressLint("SetJavaScriptEnabled")
    static void setup(WebView w, Context c, Object bridge) {
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        w.addJavascriptInterface(bridge, "Native");
        w.setWebViewClient(new Client(c.getApplicationContext()));
    }

    static final class Client extends WebViewClient {
        private final Context app;

        Client(Context app) { this.app = app; }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath() == null ? "" : u.getPath();
            if (path.equals("/frame.jpg")) return frame();
            if (path.startsWith("/assets/")) return asset(path.substring("/assets/".length()));
            return notFound();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            // アプリの中のページ以外へは移動しない
            return !HOST.equals(req.getUrl().getHost());
        }

        private WebResourceResponse frame() {
            byte[] b = FrameStore.get();
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("X-Frame-Seq", String.valueOf(FrameStore.seq()));
            if (b == null) {
                return new WebResourceResponse("image/jpeg", null, 204, "No Content", h, new ByteArrayInputStream(new byte[0]));
            }
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new ByteArrayInputStream(b));
        }

        private WebResourceResponse asset(String name) {
            if (name.contains("..")) return notFound();
            try {
                AssetManager am = app.getAssets();
                InputStream in = am.open(name);
                return new WebResourceResponse(mime(name), "utf-8", in);
            } catch (Exception e) {
                return notFound();
            }
        }

        private WebResourceResponse notFound() {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
        }

        private static String mime(String n) {
            if (n.endsWith(".html")) return "text/html";
            if (n.endsWith(".js")) return "application/javascript";
            if (n.endsWith(".css")) return "text/css";
            if (n.endsWith(".png")) return "image/png";
            return "application/octet-stream";
        }
    }

    static String device() {
        return Build.MANUFACTURER + " " + Build.MODEL + "（Android " + Build.VERSION.RELEASE + "）";
    }
}
