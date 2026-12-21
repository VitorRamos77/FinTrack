package com.fintrack.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FinTrackPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        AvisosWorker.criarCanal(this);
        if (Store.configurado(this)) AvisosWorker.agendarPeriodico(this);
    }
}
