package jp.sumahoremocon.screen;

import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Locale;

/** 画面に出す記録（新しいものが上）。 */
final class Log2 {
    private Log2() {}

    private static final ArrayDeque<String> Q = new ArrayDeque<>();

    static synchronized void add(String s) {
        String t = new SimpleDateFormat("HH:mm", Locale.JAPAN).format(new Date());
        Q.addFirst(t + " " + s);
        while (Q.size() > 60) Q.removeLast();
    }

    static synchronized String text() {
        StringBuilder b = new StringBuilder();
        for (String s : Q) b.append(s).append('\n');
        return b.toString();
    }
}
