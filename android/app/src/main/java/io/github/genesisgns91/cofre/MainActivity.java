package io.github.genesisgns91.cofre;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;

/**
 * Casca do Cofre: abre o mesmo site (BuildConfig.SITE_URL) numa WebView.
 * Quando o site é atualizado, o app mostra a versão nova sozinho.
 * A ponte "CofreAndroid" (classe Ponte) dá ao site o que o navegador não tem:
 * login Google pelo navegador, ditado por voz, salvar arquivo e o leitor de notificações.
 */
public class MainActivity extends Activity {
    static final int REQ_ARQUIVO = 1, REQ_VOZ = 2, REQ_SALVAR = 3;

    WebView web;
    private ValueCallback<Uri[]> arquivoCallback;
    private byte[] salvarConteudo;
    private boolean paginaPronta;
    private String textoCompartilhado;

    @Override
    protected void onCreate(Bundle salvo) {
        super.onCreate(salvo);
        getWindow().setStatusBarColor(Color.parseColor("#10121b"));
        getWindow().setNavigationBarColor(Color.parseColor("#10121b"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#10121b"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " CofreAndroid/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Ponte(this), "CofreAndroid");
        web.setWebViewClient(new Cliente());
        web.setWebChromeClient(new Chrome());

        if (salvo != null && web.restoreState(salvo) != null) {
            paginaPronta = true;
        } else {
            web.loadUrl(BuildConfig.SITE_URL);
        }
        tratarIntent(getIntent());
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        tratarIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        js("window.cofreAndroidVoltou&&window.cofreAndroidVoltou()");
        Envio.enviarPendentes(this);
    }

    @Override
    protected void onPause() {
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    /** Botão voltar: primeiro fecha a janela aberta no Cofre; se não houver, volta a página ou sai. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.cofreVoltar&&window.cofreVoltar())?'1':'0'", r -> {
            if ("\"1\"".equals(r)) return;
            if (web.canGoBack()) web.goBack();
            else MainActivity.super.onBackPressed();
        });
    }

    private void tratarIntent(Intent i) {
        if (i == null) return;
        Uri d = i.getData();
        if (Intent.ACTION_VIEW.equals(i.getAction()) && d != null && "cofre".equals(d.getScheme())) {
            // Volta do login Google feito no navegador (página ?app-login=1 do site)
            String token = i.getStringExtra("idToken");
            String estado = i.getStringExtra("estado");
            if (token == null) token = d.getQueryParameter("idToken");
            if (estado == null) estado = d.getQueryParameter("estado");
            String esperado = Dados.prefs(this).getString("estadoLogin", "");
            if (token != null && !esperado.isEmpty() && esperado.equals(estado)) {
                Dados.prefs(this).edit().putString("loginPendente", token).remove("estadoLogin").apply();
                js("window.cofreAndroidLogin&&window.cofreAndroidLogin()");
            } else if (token != null) {
                Toast.makeText(this, "Login não reconhecido. Toque em Entrar de novo.", Toast.LENGTH_LONG).show();
            }
            i.setData(null);
        } else if (Intent.ACTION_SEND.equals(i.getAction())) {
            String t = i.getStringExtra(Intent.EXTRA_TEXT);
            if (t != null && !t.trim().isEmpty()) {
                textoCompartilhado = t;
                entregarCompartilhado();
            }
            i.setAction(null);
        }
    }

    private void entregarCompartilhado() {
        if (textoCompartilhado == null || !paginaPronta) return;
        String t = textoCompartilhado;
        textoCompartilhado = null;
        js("window.cofreAndroidTexto&&window.cofreAndroidTexto(" + JSONObject.quote(t) + ")");
    }

    void js(String codigo) {
        runOnUiThread(() -> web.evaluateJavascript(codigo, null));
    }

    void abrirFora(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Nenhum app para abrir este endereço.", Toast.LENGTH_SHORT).show();
        }
    }

    boolean ouvir() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
                .putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale seus gastos");
        try {
            startActivityForResult(i, REQ_VOZ);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        }
    }

    void salvarArquivo(String nome, String tipo, String conteudo) {
        salvarConteudo = conteudo.getBytes(StandardCharsets.UTF_8);
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(tipo == null || tipo.isEmpty() ? "application/octet-stream" : tipo)
                .putExtra(Intent.EXTRA_TITLE, nome);
        try {
            startActivityForResult(i, REQ_SALVAR);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Não há onde salvar o arquivo neste aparelho.", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_ARQUIVO) {
            if (arquivoCallback != null) {
                arquivoCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
                arquivoCallback = null;
            }
        } else if (req == REQ_VOZ) {
            String texto = "";
            if (res == RESULT_OK && data != null) {
                ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (r != null && !r.isEmpty()) texto = r.get(0);
            }
            js("window.cofreVozResultado&&window.cofreVozResultado(" + JSONObject.quote(texto) + ")");
        } else if (req == REQ_SALVAR) {
            if (res == RESULT_OK && data != null && data.getData() != null && salvarConteudo != null) {
                try (OutputStream o = getContentResolver().openOutputStream(data.getData())) {
                    o.write(salvarConteudo);
                    Toast.makeText(this, "Arquivo salvo.", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(this, "Não consegui salvar: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            }
            salvarConteudo = null;
        }
    }

    private class Cliente extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            Uri u = req.getUrl();
            Uri site = Uri.parse(BuildConfig.SITE_URL);
            String esquema = u.getScheme() == null ? "" : u.getScheme();
            boolean mesmoSite = site.getHost() != null && site.getHost().equals(u.getHost())
                    && u.getPath() != null && u.getPath().startsWith(site.getPath() == null ? "/" : site.getPath());
            if (mesmoSite) return false;
            if (esquema.equals("http") || esquema.equals("https") || esquema.equals("mailto") || esquema.equals("tel")) {
                abrirFora(u);
                return true;
            }
            if (esquema.equals("intent")) {
                try {
                    startActivity(Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME));
                } catch (Exception ignorado) { }
                return true;
            }
            return false;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            paginaPronta = true;
            entregarCompartilhado();
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError erro) {
            if (!req.isForMainFrame()) return;
            String html = "<html><body style='background:#10121b;color:#e8eaf2;font-family:sans-serif;"
                    + "display:flex;flex-direction:column;align-items:center;justify-content:center;height:90vh;text-align:center'>"
                    + "<h2>Sem conexão</h2><p>Não consegui abrir o Cofre. Confira a internet.</p>"
                    + "<button style='padding:12px 22px;border-radius:12px;border:0;background:#6d7cff;color:#fff;font-size:16px' "
                    + "onclick=\"location.href='" + BuildConfig.SITE_URL + "'\">Tentar de novo</button></body></html>";
            v.loadDataWithBaseURL(BuildConfig.SITE_URL, html, "text/html", "utf-8", BuildConfig.SITE_URL);
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (arquivoCallback != null) arquivoCallback.onReceiveValue(null);
            arquivoCallback = cb;
            Intent i = p.createIntent();
            i.addCategory(Intent.CATEGORY_OPENABLE);
            if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            // O site pede tipos como ".ofx"; o seletor do Android não entende extensões, então mostra todos.
            boolean soExtensoes = false;
            for (String t : p.getAcceptTypes()) if (t.startsWith(".")) soExtensoes = true;
            if (soExtensoes) i.setType("*/*");
            try {
                startActivityForResult(Intent.createChooser(i, "Escolher arquivo"), REQ_ARQUIVO);
            } catch (ActivityNotFoundException e) {
                arquivoCallback = null;
                return false;
            }
            return true;
        }
    }
}
