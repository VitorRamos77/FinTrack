package com.fintrack.app;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Recebe do Android cada notificação publicada. Só as dos apps de banco da lista vão para a fila;
 * das outras, guarda apenas o nome do app (para a tela de "apps vistos"), nunca o conteúdo.
 */
public class BankNotificationListener extends NotificationListenerService {

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        String pacote = sbn.getPackageName();
        if (pacote == null || pacote.equals(getPackageName())) return;

        Store.registrarVisto(this, pacote);
        if (!Store.pacotes(this).contains(pacote)) return;

        Notification n = sbn.getNotification();
        if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

        Bundle extras = n.extras;
        String titulo = texto(extras, Notification.EXTRA_TITLE);
        String texto = texto(extras, Notification.EXTRA_TEXT);
        String grande = texto(extras, Notification.EXTRA_BIG_TEXT);
        if (titulo == null && texto == null && grande == null) return;

        // Mesmo texto republicado pelo app (atualização da mesma notificação) gera a mesma chave.
        String conteudo = (titulo == null ? "" : titulo) + "|" + (grande != null ? grande : texto);
        String chave = pacote + "|" + sbn.getPostTime() / 60000 + "|" + Integer.toHexString(conteudo.hashCode());

        try {
            JSONObject item = new JSONObject();
            item.put("pacote", pacote);
            item.put("titulo", titulo == null ? JSONObject.NULL : titulo);
            item.put("texto", texto == null ? JSONObject.NULL : texto);
            item.put("texto_grande", grande == null ? JSONObject.NULL : grande);
            item.put("postada_em", sbn.getPostTime());
            item.put("chave", chave);
            Store.enfileirar(this, item);
            SendWorker.agendar(this);
        } catch (JSONException ignored) {
            // JSONObject.put só falha com chave nula: não acontece aqui.
        }
    }

    private static String texto(Bundle extras, String chave) {
        if (extras == null) return null;
        CharSequence cs = extras.getCharSequence(chave);
        if (cs == null) return null;
        String s = cs.toString().trim();
        return s.isEmpty() ? null : s;
    }
}
