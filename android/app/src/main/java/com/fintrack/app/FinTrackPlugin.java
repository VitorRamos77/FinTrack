package com.fintrack.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import android.Manifest;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Ponte entre o site (JavaScript) e a parte nativa: permissão, configuração e estado da captura. */
@CapacitorPlugin(
        name = "FinTrack",
        permissions = @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "avisos"))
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
        r.put("permissaoAvisos", AvisosWorker.podeNotificar(c));
        r.put("biometriaDisponivel", BiometricManager.from(c).canAuthenticate(autenticadores())
                == BiometricManager.BIOMETRIC_SUCCESS);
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
        AvisosWorker.agendarPeriodico(getContext());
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

    /** Android 13+: pede a permissão para o FinTrack mostrar avisos (alertas, lembretes, resumos). */
    @PluginMethod
    public void pedirPermissaoAvisos(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("avisos") == PermissionState.GRANTED) {
            avisosResultado(call);
            return;
        }
        requestPermissionForAlias("avisos", call, "avisosCallback");
    }

    @PermissionCallback
    private void avisosCallback(PluginCall call) {
        avisosResultado(call);
    }

    private void avisosResultado(PluginCall call) {
        AvisosWorker.criarCanal(getContext());
        JSObject r = new JSObject();
        r.put("permitido", AvisosWorker.podeNotificar(getContext()));
        call.resolve(r);
    }

    /** Busca avisos pendentes agora (além da checagem automática a cada 15 min). */
    @PluginMethod
    public void buscarAvisos(PluginCall call) {
        AvisosWorker.buscarAgora(getContext());
        call.resolve();
    }

    private static int autenticadores() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                : BiometricManager.Authenticators.BIOMETRIC_WEAK;
    }

    /** Pede a digital (ou o PIN/padrão da tela, no Android 11+). Resolve {ok: true|false, erro?}. */
    @PluginMethod
    public void autenticar(PluginCall call) {
        FragmentActivity act = getActivity();
        if (act == null) {
            call.reject("Sem tela ativa");
            return;
        }
        String titulo = call.getString("titulo", "Desbloquear o FinTrack");
        act.runOnUiThread(() -> {
            BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(titulo)
                    .setAllowedAuthenticators(autenticadores());
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) info.setNegativeButtonText("Cancelar");
            BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@androidx.annotation.NonNull BiometricPrompt.AuthenticationResult result) {
                            JSObject r = new JSObject();
                            r.put("ok", true);
                            call.resolve(r);
                        }

                        @Override
                        public void onAuthenticationError(int code, @androidx.annotation.NonNull CharSequence msg) {
                            JSObject r = new JSObject();
                            r.put("ok", false);
                            r.put("erro", msg.toString());
                            call.resolve(r);
                        }
                    });
            try {
                prompt.authenticate(info.build());
            } catch (Exception e) {
                JSObject r = new JSObject();
                r.put("ok", false);
                r.put("erro", e.getMessage());
                call.resolve(r);
            }
        });
    }
}
