package jp.sumahoremocon.screen;

import android.content.Context;
import android.content.SharedPreferences;

import java.security.SecureRandom;

/** 部屋番号・合言葉と、設定の保存場所。 */
final class Prefs {
    private Prefs() {}

    private static final String ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final SecureRandom RNG = new SecureRandom();

    static SharedPreferences sp(Context c) {
        return c.getApplicationContext().getSharedPreferences("sumaho", Context.MODE_PRIVATE);
    }

    static String rand(int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(ABC.charAt(RNG.nextInt(ABC.length())));
        return b.toString();
    }

    static synchronized String room(Context c) {
        String r = sp(c).getString("room", null);
        if (r == null) { renew(c); r = sp(c).getString("room", ""); }
        return r;
    }

    static synchronized String pass(Context c) {
        String p = sp(c).getString("pass", null);
        if (p == null) { renew(c); p = sp(c).getString("pass", ""); }
        return p;
    }

    static synchronized void renew(Context c) {
        sp(c).edit().putString("room", rand(8)).putString("pass", rand(8)).apply();
    }

    static boolean flag(Context c, String key, boolean def) { return sp(c).getBoolean(key, def); }

    static void setFlag(Context c, String key, boolean v) { sp(c).edit().putBoolean(key, v).apply(); }
}
