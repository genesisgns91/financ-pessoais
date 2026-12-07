package io.github.genesisgns91.cofre;

import android.content.Context;
import android.content.SharedPreferences;

/** Preferências privadas do app (só este app lê). */
final class Dados {
    private Dados() { }

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences("cofre", Context.MODE_PRIVATE);
    }
}
