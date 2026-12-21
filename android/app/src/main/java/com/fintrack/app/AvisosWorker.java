package com.fintrack.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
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
import java.util.concurrent.TimeUnit;

/**
 * Busca no servidor os avisos pendentes (alertas de orçamento, lembretes, resumos) e mostra como
 * notificação do Android. Roda a cada 15 min e logo depois de cada envio de notificações.
 */
public class AvisosWorker extends Worker {
    static final String CANAL = "avisos";
    private static final String PERIODICO = "fintrack-avisos-periodico";
    private static final String AGORA = "fintrack-avisos-agora";

    public AvisosWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    private static Constraints rede() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    }

    static void agendarPeriodico(Context c) {
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(AvisosWorker.class, 15, TimeUnit.MINUTES)
                .setConstraints(rede())
                .build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(PERIODICO, ExistingPeriodicWorkPolicy.KEEP, req);
    }

    static void buscarAgora(Context c) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(AvisosWorker.class)
                .setConstraints(rede())
                .setInitialDelay(5, TimeUnit.SECONDS) // dá tempo do servidor processar o que acabou de chegar
                .build();
        WorkManager.getInstance(c).enqueueUniqueWork(AGORA, ExistingWorkPolicy.REPLACE, req);
    }

    static void criarCanal(Context c) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CANAL, "Avisos do FinTrack", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("Alertas de orçamento, lembretes de contas e resumos");
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    static boolean podeNotificar(Context c) {
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        if (!Store.configurado(c)) return Result.success();
        String endpoint = Store.endpoint(c).replace("/receber-notificacoes", "/avisos-pendentes");
        try {
            HttpURLConnection con = (HttpURLConnection) new URL(endpoint).openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(15000);
            con.setReadTimeout(20000);
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            con.setRequestProperty("x-device-token", Store.token(c));
            String apiKey = Store.apiKey(c);
            if (apiKey != null) con.setRequestProperty("apikey", apiKey);
            try (OutputStream os = con.getOutputStream()) {
                os.write("{}".getBytes(StandardCharsets.UTF_8));
            }
            if (con.getResponseCode() != 200) return Result.retry();
            JSONArray avisos = new JSONObject(ler(con.getInputStream())).optJSONArray("avisos");
            if (avisos != null) mostrar(c, avisos);
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        }
    }

    private static void mostrar(Context c, JSONArray avisos) {
        if (avisos.length() == 0 || !podeNotificar(c)) return;
        criarCanal(c);
        Intent abrir = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 0, abrir, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        for (int i = 0; i < avisos.length(); i++) {
            JSONObject a = avisos.optJSONObject(i);
            if (a == null) continue;
            String texto = a.optString("texto");
            NotificationCompat.Builder b = new NotificationCompat.Builder(c, CANAL)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(a.optString("titulo", "FinTrack"))
                    .setContentText(texto)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(texto))
                    .setContentIntent(pi)
                    .setAutoCancel(true);
            try {
                nm.notify((int) (a.optLong("id") % Integer.MAX_VALUE), b.build());
            } catch (SecurityException ignored) {
                // permissão revogada entre a checagem e o envio
            }
        }
    }

    private static String ler(InputStream in) throws Exception {
        try (InputStream is = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[2048];
            int n;
            while ((n = is.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
