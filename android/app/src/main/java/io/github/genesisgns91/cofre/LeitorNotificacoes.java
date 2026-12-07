package io.github.genesisgns91.cofre;

import android.app.Notification;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.util.regex.Pattern;

/**
 * Leitor de notificações do Cofre. O Android só deixa funcionar depois que a pessoa libera
 * "Acesso a notificações" para o Cofre. Ele ignora tudo, exceto os apps escolhidos no Cofre
 * (Config → Entrada automática), e só guarda notificações que têm um valor em dinheiro.
 */
public class LeitorNotificacoes extends NotificationListenerService {
    /** Algo como 12,34 ou 1.234,56: sem valor, é aviso ou propaganda e nem sai do aparelho. */
    private static final Pattern VALOR = Pattern.compile("\\d,\\d{2}(?!\\d)");

    @Override
    public void onListenerConnected() {
        Envio.enviarPendentes(this);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pacote = sbn.getPackageName();
            if (pacote.equals(getPackageName()) || !Envio.apps(this).contains(pacote)) return;
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0 || sbn.isOngoing()) return;
            Bundle ex = n.extras;
            if (ex == null) return;
            String titulo = texto(ex.getCharSequence(Notification.EXTRA_TITLE));
            String corpo = texto(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
            if (corpo.isEmpty()) corpo = texto(ex.getCharSequence(Notification.EXTRA_TEXT));
            CharSequence[] linhas = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (corpo.isEmpty() && linhas != null) {
                StringBuilder sb = new StringBuilder();
                for (CharSequence l : linhas) sb.append(l).append('\n');
                corpo = sb.toString().trim();
            }
            if (!VALOR.matcher(titulo + " " + corpo).find()) return;
            Envio.registrar(this, nomeDoApp(pacote), pacote, titulo, corpo, sbn.getPostTime(), false);
        } catch (Exception ignorado) {
            // Nunca derrubar o serviço por causa de uma notificação estranha.
        }
    }

    private String nomeDoApp(String pacote) {
        try {
            PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pacote, 0)));
        } catch (Exception e) {
            return pacote;
        }
    }

    private static String texto(CharSequence c) {
        return c == null ? "" : c.toString().trim();
    }
}
