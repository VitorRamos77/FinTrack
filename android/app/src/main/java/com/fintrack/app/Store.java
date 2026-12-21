package com.fintrack.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Configuração e fila local de notificações a enviar. Tudo em SharedPreferences privadas do app
 * (backup desligado no manifesto, para o token não ir parar no backup do Google).
 */
final class Store {
    static final Set<String> PACOTES_PADRAO = new HashSet<>(Arrays.asList(
            "br.com.intermedium",   // Inter
            "br.com.bb.android",    // Banco do Brasil
            "com.samsung.android.spay" // Samsung Wallet (compras por aproximação; o filtro por cartão fica no servidor)
    ));
    private static final int MAX_FILA = 500;
    private static final int MAX_VISTOS = 60;

    private static final String PREFS = "fintrack";
    private static final String K_ENDPOINT = "endpoint";
    private static final String K_APIKEY = "apikey";
    private static final String K_TOKEN = "token";
    private static final String K_PACOTES = "pacotes";
    private static final String K_FILA = "fila";
    private static final String K_VISTOS = "vistos";
    private static final String K_ULTIMA_CAPTURA = "ultima_captura";
    private static final String K_ULTIMO_ENVIO = "ultimo_envio";
    private static final String K_ULTIMO_ERRO = "ultimo_erro";

    private static final Object LOCK = new Object();

    private Store() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void configurar(Context c, String endpoint, String apiKey, String token) {
        prefs(c).edit().putString(K_ENDPOINT, endpoint).putString(K_APIKEY, apiKey).putString(K_TOKEN, token).apply();
    }

    static void limparConfiguracao(Context c) {
        prefs(c).edit().remove(K_ENDPOINT).remove(K_APIKEY).remove(K_TOKEN).apply();
    }

    static String endpoint(Context c) { return prefs(c).getString(K_ENDPOINT, null); }
    static String apiKey(Context c) { return prefs(c).getString(K_APIKEY, null); }
    static String token(Context c) { return prefs(c).getString(K_TOKEN, null); }
    static boolean configurado(Context c) { return endpoint(c) != null && token(c) != null; }

    static Set<String> pacotes(Context c) {
        return new HashSet<>(prefs(c).getStringSet(K_PACOTES, PACOTES_PADRAO));
    }

    static void definirPacotes(Context c, Set<String> pacotes) {
        prefs(c).edit().putStringSet(K_PACOTES, new HashSet<>(pacotes)).apply();
    }

    /** Só o nome dos apps que notificaram (nunca o conteúdo), para ajudar a achar o pacote certo do banco. */
    static void registrarVisto(Context c, String pacote) {
        synchronized (LOCK) {
            try {
                JSONArray atual = new JSONArray(prefs(c).getString(K_VISTOS, "[]"));
                JSONArray novo = new JSONArray();
                novo.put(pacote);
                for (int i = 0; i < atual.length() && novo.length() < MAX_VISTOS; i++) {
                    String p = atual.getString(i);
                    if (!p.equals(pacote)) novo.put(p);
                }
                prefs(c).edit().putString(K_VISTOS, novo.toString()).apply();
            } catch (JSONException ignored) {
                prefs(c).edit().remove(K_VISTOS).apply();
            }
        }
    }

    static JSONArray vistos(Context c) {
        try {
            return new JSONArray(prefs(c).getString(K_VISTOS, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static void enfileirar(Context c, JSONObject item) {
        synchronized (LOCK) {
            JSONArray fila = fila(c);
            fila.put(item);
            while (fila.length() > MAX_FILA) fila.remove(0);
            prefs(c).edit()
                    .putString(K_FILA, fila.toString())
                    .putLong(K_ULTIMA_CAPTURA, System.currentTimeMillis())
                    .apply();
        }
    }

    static JSONArray fila(Context c) {
        synchronized (LOCK) {
            try {
                return new JSONArray(prefs(c).getString(K_FILA, "[]"));
            } catch (JSONException e) {
                return new JSONArray();
            }
        }
    }

    /** Remove da fila os itens já enviados (pela chave), preservando o que chegou durante o envio. */
    static void removerEnviados(Context c, Set<String> chaves) {
        synchronized (LOCK) {
            JSONArray fila = fila(c);
            JSONArray resto = new JSONArray();
            for (int i = 0; i < fila.length(); i++) {
                JSONObject it = fila.optJSONObject(i);
                if (it != null && !chaves.contains(it.optString("chave"))) resto.put(it);
            }
            prefs(c).edit()
                    .putString(K_FILA, resto.toString())
                    .putLong(K_ULTIMO_ENVIO, System.currentTimeMillis())
                    .remove(K_ULTIMO_ERRO)
                    .apply();
        }
    }

    static void registrarErro(Context c, String erro) { prefs(c).edit().putString(K_ULTIMO_ERRO, erro).apply(); }
    static String ultimoErro(Context c) { return prefs(c).getString(K_ULTIMO_ERRO, null); }
    static long ultimaCaptura(Context c) { return prefs(c).getLong(K_ULTIMA_CAPTURA, 0); }
    static long ultimoEnvio(Context c) { return prefs(c).getLong(K_ULTIMO_ENVIO, 0); }
}
