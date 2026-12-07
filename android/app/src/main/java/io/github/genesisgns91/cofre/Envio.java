package io.github.genesisgns91.cofre;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Guarda as notificações dos bancos numa fila no aparelho e envia para o Firestore da pessoa,
 * em users/{uid}/notificacoes. O site do Cofre lê essa coleção, interpreta com as regras de cada
 * banco e põe tudo na caixa "A conferir". Sem internet, a fila espera e é enviada depois.
 *
 * Fala direto com o Firebase pela API REST, com a mesma sessão do login do site:
 * nenhum servidor intermediário, nenhum app de terceiros.
 */
final class Envio {
    private Envio() { }

    private static final ExecutorService FILA = Executors.newSingleThreadExecutor();
    private static final int MAX_PENDENTES = 300;
    private static String idToken;
    private static long idTokenExpira;

    /* ---------- configuração recebida do site ---------- */

    static void configurar(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            SharedPreferences.Editor e = Dados.prefs(c).edit();
            String uid = o.optString("uid", "");
            if (!uid.equals(Dados.prefs(c).getString("uid", ""))) {
                synchronized (Envio.class) { idToken = null; }
            }
            e.putString("uid", uid);
            e.putString("refreshToken", o.optString("refreshToken", ""));
            e.putString("apiKey", o.optString("apiKey", ""));
            e.putString("projectId", o.optString("projectId", ""));
            e.putString("site", o.optString("site", BuildConfig.SITE_URL));
            JSONArray apps = o.optJSONArray("apps");
            if (apps != null) e.putString("apps", apps.toString());
            e.apply();
        } catch (Exception ignorado) { }
        enviarPendentes(c);
    }

    static void sair(Context c) {
        Dados.prefs(c).edit().remove("uid").remove("refreshToken").apply();
        synchronized (Envio.class) { idToken = null; }
    }

    static Set<String> apps(Context c) {
        Set<String> s = new HashSet<>();
        try {
            JSONArray a = new JSONArray(Dados.prefs(c).getString("apps", "[]"));
            for (int i = 0; i < a.length(); i++) s.add(a.getString(i));
        } catch (Exception ignorado) { }
        return s;
    }

    static JSONObject status(Context c, boolean permissao) {
        SharedPreferences p = Dados.prefs(c);
        JSONObject o = new JSONObject();
        try {
            o.put("versao", BuildConfig.VERSION_NAME);
            o.put("permissao", permissao);
            o.put("logado", !p.getString("uid", "").isEmpty());
            o.put("apps", apps(c).size());
            o.put("pendentes", new JSONArray(p.getString("pendentes", "[]")).length());
            o.put("ultimoEnvio", p.getLong("ultimoEnvio", 0));
            o.put("ultimaLeitura", p.getLong("ultimaLeitura", 0));
            o.put("ultimoErro", p.getString("ultimoErro", ""));
        } catch (Exception ignorado) { }
        return o;
    }

    /* ---------- fila ---------- */

    /** Guarda uma notificação na fila (sem repetir a mesma em 15 minutos) e tenta enviar. */
    static void registrar(Context c, String app, String pacote, String titulo, String texto, long quando, boolean teste) {
        String chave = hash(pacote + "|" + titulo + "|" + texto + (teste ? "|" + quando : ""));
        synchronized (Envio.class) {
            SharedPreferences p = Dados.prefs(c);
            try {
                JSONObject recentes = new JSONObject(p.getString("recentes", "{}"));
                long agora = System.currentTimeMillis();
                for (Iterator<String> it = recentes.keys(); it.hasNext(); ) {
                    if (agora - recentes.optLong(it.next()) > 24 * 3600_000L) it.remove();
                }
                if (agora - recentes.optLong(chave, 0) < 15 * 60_000L) return;
                recentes.put(chave, agora);

                JSONArray pend = new JSONArray(p.getString("pendentes", "[]"));
                String id = hash(chave + "|" + quando).substring(0, 24);
                pend.put(new JSONObject()
                        .put("id", id).put("app", app).put("pacote", pacote)
                        .put("title", titulo).put("text", texto)
                        .put("recebidoEm", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT).format(new Date(quando)))
                        .put("criadoEm", quando));
                while (pend.length() > MAX_PENDENTES) pend.remove(0);
                p.edit().putString("recentes", recentes.toString()).putString("pendentes", pend.toString())
                        .putLong("ultimaLeitura", agora).apply();
            } catch (Exception ignorado) { }
        }
        enviarPendentes(c);
    }

    static void enviarPendentes(Context c) {
        final Context app = c.getApplicationContext();
        FILA.execute(() -> enviarAgora(app));
    }

    private static void enviarAgora(Context c) {
        SharedPreferences p = Dados.prefs(c);
        String uid = p.getString("uid", ""), projeto = p.getString("projectId", "");
        JSONArray pend;
        try { pend = new JSONArray(p.getString("pendentes", "[]")); } catch (Exception e) { return; }
        if (pend.length() == 0 || uid.isEmpty() || projeto.isEmpty()) return;
        Set<String> enviados = new HashSet<>();
        try {
            String token = token(c);
            for (int i = 0; i < pend.length(); i++) {
                JSONObject n = pend.getJSONObject(i);
                String url = "https://firestore.googleapis.com/v1/projects/" + projeto
                        + "/databases/(default)/documents/users/" + uid + "/notificacoes?documentId=" + n.getString("id");
                JSONObject campos = new JSONObject()
                        .put("app", str(n.optString("app")))
                        .put("pacote", str(n.optString("pacote")))
                        .put("title", str(n.optString("title")))
                        .put("text", str(n.optString("text")))
                        .put("recebidoEm", str(n.optString("recebidoEm")))
                        .put("criadoEm", new JSONObject().put("integerValue", String.valueOf(n.optLong("criadoEm"))));
                Resposta r = http("POST", url, "application/json", new JSONObject().put("fields", campos).toString(), token);
                if (r.codigo == 401) {
                    synchronized (Envio.class) { idToken = null; }
                    token = token(c);
                    r = http("POST", url, "application/json", new JSONObject().put("fields", campos).toString(), token);
                }
                // 409 = já foi enviada antes (mesmo id): pode tirar da fila
                if (r.codigo == 200 || r.codigo == 409) enviados.add(n.getString("id"));
                else throw new Exception("Firestore respondeu " + r.codigo + ": " + r.corpo);
            }
            p.edit().putString("ultimoErro", "").putLong("ultimoEnvio", System.currentTimeMillis()).apply();
        } catch (Exception e) {
            p.edit().putString("ultimoErro", String.valueOf(e.getMessage())).apply();
        } finally {
            if (!enviados.isEmpty()) {
                synchronized (Envio.class) {
                    try {
                        JSONArray atual = new JSONArray(p.getString("pendentes", "[]")), resto = new JSONArray();
                        for (int i = 0; i < atual.length(); i++) {
                            JSONObject n = atual.getJSONObject(i);
                            if (!enviados.contains(n.optString("id"))) resto.put(n);
                        }
                        p.edit().putString("pendentes", resto.toString()).apply();
                    } catch (Exception ignorado) { }
                }
            }
        }
    }

    /** Troca o refresh token da sessão do site por um token de acesso de 1 hora (API do Firebase Auth). */
    private static String token(Context c) throws Exception {
        synchronized (Envio.class) {
            if (idToken != null && System.currentTimeMillis() < idTokenExpira) return idToken;
        }
        SharedPreferences p = Dados.prefs(c);
        String rt = p.getString("refreshToken", ""), chave = p.getString("apiKey", "");
        if (rt.isEmpty() || chave.isEmpty()) throw new Exception("Abra o Cofre e entre na sua conta.");
        Resposta r = http("POST", "https://securetoken.googleapis.com/v1/token?key=" + chave,
                "application/x-www-form-urlencoded",
                "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(rt, "UTF-8"), null);
        if (r.codigo != 200) throw new Exception("Sessão expirada (" + r.codigo + "). Abra o Cofre e entre de novo.");
        JSONObject o = new JSONObject(r.corpo);
        synchronized (Envio.class) {
            idToken = o.getString("id_token");
            idTokenExpira = System.currentTimeMillis() + (Long.parseLong(o.optString("expires_in", "3600")) - 300) * 1000L;
            if (o.has("refresh_token")) p.edit().putString("refreshToken", o.getString("refresh_token")).apply();
            return idToken;
        }
    }

    /* ---------- utilitários ---------- */

    private static JSONObject str(String v) throws Exception {
        return new JSONObject().put("stringValue", v == null ? "" : v);
    }

    private static final class Resposta {
        int codigo;
        String corpo;
    }

    private static Resposta http(String metodo, String url, String tipo, String corpo, String bearer) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(20000);
        h.setRequestMethod(metodo);
        h.setRequestProperty("Content-Type", tipo);
        // Se a chave do Firebase estiver restrita a sites, ela aceita pedidos que dizem vir do site do Cofre.
        h.setRequestProperty("Referer", BuildConfig.SITE_URL);
        if (bearer != null) h.setRequestProperty("Authorization", "Bearer " + bearer);
        if (corpo != null) {
            h.setDoOutput(true);
            try (OutputStream o = h.getOutputStream()) { o.write(corpo.getBytes(StandardCharsets.UTF_8)); }
        }
        Resposta r = new Resposta();
        r.codigo = h.getResponseCode();
        InputStream in = r.codigo < 400 ? h.getInputStream() : h.getErrorStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in != null) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            in.close();
        }
        r.corpo = b.toString("UTF-8");
        if (r.corpo.length() > 300) r.corpo = r.corpo.substring(0, 300);
        h.disconnect();
        return r;
    }

    private static String hash(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte x : d) sb.append(String.format(Locale.ROOT, "%02x", x));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }
}
