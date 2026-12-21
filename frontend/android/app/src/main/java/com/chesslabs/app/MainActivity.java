package com.chesslabs.app;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private TextToSpeech nativeTts;
    private volatile boolean ttsReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        setTheme(R.style.AppTheme_NoActionBar);
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.WHITE));

        // Initialize native Android TextToSpeech so voice works reliably in WebView
        try {
            nativeTts = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS && nativeTts != null) {
                    int langResult = nativeTts.setLanguage(Locale.US);
                    ttsReady = (langResult != TextToSpeech.LANG_MISSING_DATA
                        && langResult != TextToSpeech.LANG_NOT_SUPPORTED);
                } else {
                    ttsReady = false;
                }
            });
        } catch (Throwable ignored) {
            ttsReady = false;
        }

        // Attach lightweight JS bridge for TTS fallback in Capacitor WebView
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.addJavascriptInterface(new NativeTtsBridge(), "ChessLabNativeTTS");
        }

        // Pad the WebView container by real status-bar / display-cutout / nav-bar insets
        // so the Android clock, notification icons, and battery pill never overlap the app header.
        View root = findViewById(android.R.id.content);
        if (root != null) {
            root.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(root);
        }
    }

    @Override
    public void onDestroy() {
        if (nativeTts != null) {
            try {
                nativeTts.stop();
                nativeTts.shutdown();
            } catch (Throwable ignored) {
                // ignore shutdown error
            }
            nativeTts = null;
        }
        ttsReady = false;
        super.onDestroy();
    }

    private final class NativeTtsBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return nativeTts != null && ttsReady;
        }

        @JavascriptInterface
        public void stop() {
            runOnUiThread(() -> {
                if (nativeTts != null) {
                    try {
                        nativeTts.stop();
                    } catch (Throwable ignored) {
                        // ignore
                    }
                }
            });
        }

        @JavascriptInterface
        public void speak(String text, float volume, float rate, float pitch) {
            if (text == null || text.trim().isEmpty()) return;
            runOnUiThread(() -> {
                if (nativeTts == null || !ttsReady) return;
                try {
                    float safeRate = Math.max(0.5f, Math.min(2.0f, rate));
                    float safePitch = Math.max(0.5f, Math.min(2.0f, pitch));
                    float safeVol = Math.max(0.0f, Math.min(1.0f, volume));
                    nativeTts.setSpeechRate(safeRate);
                    nativeTts.setPitch(safePitch);
                    Bundle params = new Bundle();
                    params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, safeVol);
                    nativeTts.speak(
                        text,
                        TextToSpeech.QUEUE_FLUSH,
                        params,
                        "chesslab_" + System.currentTimeMillis()
                    );
                } catch (Throwable ignored) {
                    // ignore TTS failures
                }
            });
        }
    }
}
