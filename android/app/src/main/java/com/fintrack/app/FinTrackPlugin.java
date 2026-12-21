package com.fintrack.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Ponte entre o site (JavaScript) e a parte nativa: permissão, configuração e estado da captura. */
@CapacitorPlugin(name = "FinTrack")
public class FinTrackPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("permissao", NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.getPackageName()));
        r.put("configurado", Store.configurado(c));
        r.put("pendentes", Store.fila(c).length());
        r.put("ultimaCaptura", Store.ultimaCaptura(c));
        r.put("ultimoEnvio", Store.ultimoEnvio(c));
        r.put("ultimoErro", Store.ultimoErro(c));
        r.put("pacotes", new JSArray(Store.pacotes(c)));
        r.put("vistos", Store.vistos(c));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        r.put("semRestricaoBateria", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("androidSdk", Build.VERSION.SDK_INT);
        call.resolve(r);
    }

    @PluginMethod
    public void configurar(PluginCall call) {
        String endpoint = call.getString("endpoint");
        String token = call.getString("token");
        if (endpoint == null || token == null) {
            call.reject("endpoint e token são obrigatórios");
            return;
        }
        Store.configurar(getContext(), endpoint, call.getString("apiKey"), token);
        SendWorker.agendar(getContext());
        call.resolve();
    }

    @PluginMethod
    public void desconfigurar(PluginCall call) {
        Store.limparConfiguracao(getContext());
        call.resolve();
    }

    @PluginMethod
    public void definirPacotes(PluginCall call) {
        JSArray arr = call.getArray("pacotes");
        if (arr == null) {
            call.reject("pacotes é obrigatório");
            return;
        }
        try {
            List<String> lista = arr.toList();
            Set<String> set = new HashSet<>();
            for (String p : lista) if (p != null && !p.trim().isEmpty()) set.add(p.trim());
            Store.definirPacotes(getContext(), set);
            call.resolve();
        } catch (JSONException e) {
            call.reject("lista de pacotes inválida");
        }
    }

    @PluginMethod
    public void enviarAgora(PluginCall call) {
        SendWorker.agendar(getContext());
        call.resolve();
    }

    @PluginMethod
    public void abrirPermissao(PluginCall call) {
        Intent i;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            i.putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    new ComponentName(getContext(), BankNotificationListener.class).flattenToString());
        } else {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        }
        abrir(call, i, new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
    }

    /** Tela "Informações do app": no Android 13+ é no menu ⋮ dela que se libera "configurações restritas". */
    @PluginMethod
    public void abrirInfoDoApp(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
        abrir(call, i, null);
    }

    @PluginMethod
    public void abrirBateria(PluginCall call) {
        abrir(call, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), null);
    }

    private void abrir(PluginCall call, Intent i, Intent alternativa) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            if (alternativa != null) {
                abrir(call, alternativa, null);
            } else {
                call.reject("Não consegui abrir as configurações: " + e.getMessage());
            }
        }
    }
}
