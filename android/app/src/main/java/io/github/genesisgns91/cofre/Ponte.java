package io.github.genesisgns91.cofre;

import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Funções que o site chama como window.CofreAndroid.xxx() quando está dentro do app.
 * Só existe dentro do app Android; no navegador o site segue funcionando como sempre.
 */
final class Ponte {
    private final MainActivity a;

    Ponte(MainActivity a) { this.a = a; }

    @JavascriptInterface
    public String versao() { return BuildConfig.VERSION_NAME; }

    /** O Google não deixa entrar dentro de WebView: o login é feito no navegador e volta por cofre://login. */
    @JavascriptInterface
    public void entrarGoogle() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder estado = new StringBuilder();
        for (byte x : b) estado.append(String.format(Locale.ROOT, "%02x", x));
        Dados.prefs(a).edit().putString("estadoLogin", estado.toString()).apply();
        a.runOnUiThread(() -> a.abrirFora(Uri.parse(BuildConfig.SITE_URL + "?app-login=1&estado=" + estado)));
    }

    /** Entrega (uma vez) o token do Google que voltou do navegador. */
    @JavascriptInterface
    public String loginPendente() {
        String t = Dados.prefs(a).getString("loginPendente", "");
        Dados.prefs(a).edit().remove("loginPendente").apply();
        return t;
    }

    /** O site manda os dados da sessão e a lista de apps escolhidos, para o leitor de notificações. */
    @JavascriptInterface
    public void configurar(String json) {
        Envio.configurar(a, json);
    }

    @JavascriptInterface
    public void sair() {
        Envio.sair(a);
    }

    @JavascriptInterface
    public boolean temPermissaoNotificacoes() {
        String s = Settings.Secure.getString(a.getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(a.getPackageName() + "/");
    }

    @JavascriptInterface
    public void abrirPermissaoNotificacoes() {
        a.runOnUiThread(() -> {
            Intent i;
            if (Build.VERSION.SDK_INT >= 30) {
                i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                        .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                                new ComponentName(a, LeitorNotificacoes.class).flattenToString());
            } else {
                i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
            }
            try {
                a.startActivity(i);
            } catch (Exception e) {
                a.startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"));
            }
        });
    }

    /** Tela "Informações do app", onde fica o menu ⋮ → "Permitir configurações restritas" (Android 13+). */
    @JavascriptInterface
    public void abrirInfoApp() {
        a.runOnUiThread(() -> a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + a.getPackageName()))));
    }

    /** Apps instalados que aparecem na gaveta, para a pessoa escolher os bancos. */
    @JavascriptInterface
    public String listarApps() {
        PackageManager pm = a.getPackageManager();
        Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> lista = pm.queryIntentActivities(i, 0);
        Set<String> vistos = new HashSet<>();
        List<JSONObject> apps = new ArrayList<>();
        for (ResolveInfo r : lista) {
            String pacote = r.activityInfo.packageName;
            if (pacote.equals(a.getPackageName()) || !vistos.add(pacote)) continue;
            try {
                apps.add(new JSONObject().put("pacote", pacote).put("nome", String.valueOf(r.loadLabel(pm))));
            } catch (Exception ignorado) { }
        }
        apps.sort((x, y) -> x.optString("nome").compareToIgnoreCase(y.optString("nome")));
        return new JSONArray(apps).toString();
    }

    @JavascriptInterface
    public String status() {
        return Envio.status(a, temPermissaoNotificacoes()).toString();
    }

    /** Simula uma notificação de banco, passando pelo mesmo caminho das reais. */
    @JavascriptInterface
    public void enviarTeste() {
        Envio.registrar(a, "Teste do Cofre", "teste", "Cofre",
                "Compra aprovada de R$ 1,23 em TESTE DO COFRE", System.currentTimeMillis(), true);
    }

    /** Ditado por voz do Android (a WebView não tem o reconhecimento de voz do Chrome). */
    @JavascriptInterface
    public void ouvir() {
        a.runOnUiThread(() -> {
            if (!a.ouvir()) a.js("window.cofreVozResultado&&window.cofreVozResultado(null)");
        });
    }

    @JavascriptInterface
    public void salvarArquivo(String nome, String tipo, String conteudo) {
        a.runOnUiThread(() -> a.salvarArquivo(nome, tipo, conteudo));
    }

    @JavascriptInterface
    public void abrirExterno(String url) {
        a.runOnUiThread(() -> a.abrirFora(Uri.parse(url)));
    }
}
