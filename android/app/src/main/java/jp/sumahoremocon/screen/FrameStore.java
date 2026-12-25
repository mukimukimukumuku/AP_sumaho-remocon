package jp.sumahoremocon.screen;

/** 古い携帯の画面の最新の1コマ（JPEG）と、いまの状態を持つ場所。 */
final class FrameStore {
    private FrameStore() {}

    private static byte[] jpeg = null;
    private static int seq = 0;
    /** 操作する側がつながっていて、画面を送ってよいとき true。 */
    static volatile boolean active = false;
    /** 1秒あたりのコマ数の目安。 */
    static volatile int fps = 8;
    /** "projection"（画面共有）か "screenshot"（ユーザー補助の画面撮影）か "none"。 */
    static volatile String source = "none";
    /** 最後に送ったコマの大きさ。 */
    static volatile int frameW = 0, frameH = 0;

    static synchronized void put(byte[] data, int w, int h, String from) {
        jpeg = data;
        seq++;
        frameW = w;
        frameH = h;
        source = from;
    }

    static synchronized byte[] get() { return jpeg; }

    static synchronized int seq() { return seq; }

    static synchronized void clear() {
        jpeg = null;
        source = "none";
    }

    /** 長いほうの辺をこの大きさまで縮める（通信量を抑えるため）。 */
    static int maxSide() { return 960; }
}
