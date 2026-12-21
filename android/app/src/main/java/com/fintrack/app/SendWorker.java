package com.fintrack.app;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/** Envia a fila para a função receber-notificacoes. Sem internet, o WorkManager tenta de novo depois. */
public class SendWorker extends Worker {
    private static final String NOME = "fintrack-envio";
    private static final int LOTE = 100;

    public SendWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static void agendar(Context c) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SendWorker.class)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        // APPEND_OR_REPLACE: se já houver um envio rodando, outro roda logo depois e pega o que chegou.
        WorkManager.getInstance(c).enqueueUniqueWork(NOME, ExistingWorkPolicy.APPEND_OR_REPLACE, req);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        if (!Store.configurado(c)) return Result.success(); // envia quando o aparelho for configurado

        JSONArray fila = Store.fila(c);
        if (fila.length() == 0) return Result.success();

        JSONArray lote = new JSONArray();
        Set<String> chaves = new HashSet<>();
        for (int i = 0; i < fila.length() && lote.length() < LOTE; i++) {
            JSONObject it = fila.optJSONObject(i);
            if (it == null) continue;
            lote.put(it);
            chaves.add(it.optString("chave"));
        }

        try {
            JSONObject body = new JSONObject().put("itens", lote);
            HttpURLConnection con = (HttpURLConnection) new URL(Store.endpoint(c)).openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(15000);
            con.setReadTimeout(20000);
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            con.setRequestProperty("x-device-token", Store.token(c));
            String apiKey = Store.apiKey(c);
            if (apiKey != null) con.setRequestProperty("apikey", apiKey);
            try (OutputStream os = con.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = con.getResponseCode();
            if (code >= 200 && code < 300) {
                Store.removerEnviados(c, chaves);
                AvisosWorker.buscarAgora(c); // a compra pode ter gerado um alerta (ex.: orçamento estourado)
                if (Store.fila(c).length() > 0) agendar(c); // sobrou fila: próximo lote
                return Result.success();
            }
            String resposta = ler(con.getErrorStream());
            Store.registrarErro(c, "HTTP " + code + ": " + resposta);
            // 401 = aparelho não cadastrado: não adianta insistir até configurar de novo.
            return code == 401 ? Result.failure() : Result.retry();
        } catch (Exception e) {
            Store.registrarErro(c, e.getClass().getSimpleName() + ": " + e.getMessage());
            return Result.retry();
        }
    }

    private static String ler(InputStream in) {
        if (in == null) return "";
        try (InputStream is = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[1024];
            int n;
            while ((n = is.read(buf)) > 0 && out.size() < 2000) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }
}
