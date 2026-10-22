package com.dribblemind.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Native features for Dribble Mind: continuous English speech recognition (offline when the
 * phone supports it), text-to-speech, screen control, Bluetooth headset mic, data file, sharing.
 */
@CapacitorPlugin(
    name = "DribbleNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth")
    }
)
public class DribbleNativePlugin extends Plugin {

    private static final String DATA_FILE = "dm-data.json";

    private final Handler main = new Handler(Looper.getMainLooper());

    /* ------------------------------------------------------------------ */
    /* Speech recognition state (touched on the main thread only)         */
    /* ------------------------------------------------------------------ */
    private SpeechRecognizer recognizer;
    private String engine = "none";
    private boolean wantListening = false;
    private boolean listening = false;
    private boolean pausedForTts = false;
    private boolean pausedForLifecycle = false;
    private boolean preferOnDevice = true;
    private boolean onDeviceFailed = false;
    private boolean preferOffline = true;
    private boolean muteBeep = false;
    private boolean muted = false;
    private int sid = 0;
    private int errorStreak = 0;
    private ArrayList<String> lastPartial = null;
    private final Runnable restartRunnable = this::startSession;
    private final Runnable unmuteRunnable = this::unmuteNow;

    /* ------------------------------------------------------------------ */
    /* Text to speech                                                      */
    /* ------------------------------------------------------------------ */
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsFailed = false;
    private boolean ttsLangOk = false;
    private int ttsCounter = 0;
    private String activeTtsId = null;
    private final Map<String, PluginCall> ttsCalls = new HashMap<>();
    private final List<PluginCall> pendingSpeak = new ArrayList<>();

    /* ------------------------------------------------------------------ */
    /* Bluetooth headset                                                   */
    /* ------------------------------------------------------------------ */
    private boolean btActive = false;
    private String btName = "";

    @Override
    public void load() {
        main.post(this::initTts);
    }

    /* ================================================================== */
    /* Speech recognition                                                  */
    /* ================================================================== */

    @PluginMethod
    public void recognitionInfo(PluginCall call) {
        main.post(() -> {
            Context ctx = getContext();
            JSObject r = new JSObject();
            r.put("available", SpeechRecognizer.isRecognitionAvailable(ctx));
            boolean od = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx);
            r.put("onDevice", od);
            r.put("permission", getPermissionState("microphone").toString());
            r.put("engine", engine);
            r.put("sdk", Build.VERSION.SDK_INT);
            r.put("ttsReady", ttsReady);
            r.put("ttsLang", ttsLangOk);
            if (od && Build.VERSION.SDK_INT >= 33) {
                Api33.checkSupport(ctx, buildIntent(false), main, (installed, supported, pending) -> {
                    r.put("offlineInstalled", installed);
                    r.put("offlineSupported", supported);
                    r.put("offlinePending", pending);
                    call.resolve(r);
                });
            } else {
                call.resolve(r);
            }
        });
    }

    @PluginMethod
    public void startListening(PluginCall call) {
        preferOnDevice = call.getBoolean("preferOnDevice", true);
        muteBeep = call.getBoolean("muteBeep", false);
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        doStart(call);
    }

    @PermissionCallback
    private void micPermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doStart(call);
        } else {
            call.reject("Microphone permission was denied", "permission");
        }
    }

    private void doStart(PluginCall call) {
        main.post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.reject("No speech recognition service on this phone", "unavailable");
                return;
            }
            wantListening = true;
            errorStreak = 0;
            if (!listening) {
                main.removeCallbacks(restartRunnable);
                startSession();
            }
            JSObject r = new JSObject();
            r.put("engine", engine);
            call.resolve(r);
        });
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        main.post(() -> {
            wantListening = false;
            main.removeCallbacks(restartRunnable);
            cancelSession();
            destroyRecognizer();
            unmuteNow();
            emitState("idle", "");
            call.resolve();
        });
    }

    @PluginMethod
    public void downloadOfflineModel(PluginCall call) {
        main.post(() -> {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) {
                try {
                    Api33.triggerDownload(ctx, buildIntent(false), main);
                    JSObject r = new JSObject();
                    r.put("started", true);
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("Download could not start: " + e.getMessage(), "failed");
                }
            } else {
                call.reject("This phone has no on-device recognizer to download into", "unavailable");
            }
        });
    }

    private Intent buildIntent(boolean allowPreferOffline) {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US");
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-US");
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
        if (allowPreferOffline && preferOffline) {
            i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        }
        return i;
    }

    private void createRecognizer() {
        Context ctx = getContext();
        boolean useDevice = preferOnDevice && !onDeviceFailed && Build.VERSION.SDK_INT >= 31
            && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx);
        try {
            if (useDevice && Build.VERSION.SDK_INT >= 31) {
                recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx);
                engine = "device";
            } else {
                recognizer = SpeechRecognizer.createSpeechRecognizer(ctx);
                engine = "standard";
            }
        } catch (Exception e) {
            recognizer = null;
            engine = "none";
        }
    }

    private void startSession() {
        if (!wantListening || pausedForTts || pausedForLifecycle || listening) return;
        if (recognizer == null) createRecognizer();
        if (recognizer == null) {
            emitState("error", "unavailable");
            return;
        }
        final int mySid = ++sid;
        lastPartial = null;
        recognizer.setRecognitionListener(new Listener(mySid));
        if (muteBeep) muteForStart();
        try {
            recognizer.startListening(buildIntent(!"device".equals(engine)));
            listening = true;
        } catch (Exception e) {
            listening = false;
            unmuteNow();
            destroyRecognizer();
            scheduleRestart(600);
        }
    }

    private void cancelSession() {
        sid++; // drops callbacks from the cancelled session
        if (recognizer != null && listening) {
            try {
                recognizer.cancel();
            } catch (Exception ignored) {}
        }
        listening = false;
    }

    private void destroyRecognizer() {
        if (recognizer != null) {
            try {
                recognizer.destroy();
            } catch (Exception ignored) {}
        }
        recognizer = null;
        listening = false;
    }

    private void scheduleRestart(long delayMs) {
        main.removeCallbacks(restartRunnable);
        if (wantListening) main.postDelayed(restartRunnable, delayMs);
    }

    private class Listener implements RecognitionListener {

        private final int mySid;

        Listener(int mySid) {
            this.mySid = mySid;
        }

        private boolean stale() {
            return mySid != sid;
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (stale()) return;
            emitState("listening", engine);
            main.removeCallbacks(unmuteRunnable);
            main.postDelayed(unmuteRunnable, 350);
        }

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {}

        @Override
        public void onError(int error) {
            if (stale()) return;
            handleError(error);
        }

        @Override
        public void onResults(Bundle results) {
            if (stale()) return;
            errorStreak = 0;
            ArrayList<String> texts = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (texts == null || texts.isEmpty() || texts.get(0) == null || texts.get(0).trim().isEmpty()) texts = lastPartial;
            if (texts != null && !texts.isEmpty()) emitSpeech(texts, true, mySid);
            listening = false;
            scheduleRestart(60);
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            if (stale()) return;
            ArrayList<String> texts = partialResults == null ? null : partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (texts == null || texts.isEmpty() || texts.get(0) == null || texts.get(0).trim().isEmpty()) return;
            lastPartial = texts;
            emitSpeech(texts, false, mySid);
        }

        @Override
        public void onEvent(int eventType, Bundle params) {}
    }

    private void handleError(int error) {
        listening = false;
        unmuteNow();
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                // Normal during silence. Some engines end with NO_MATCH after partial text: keep that text.
                if (lastPartial != null) emitSpeech(lastPartial, true, sid);
                errorStreak = 0;
                scheduleRestart(60);
                break;
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                errorStreak++;
                destroyRecognizer();
                scheduleRestart(400);
                break;
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                wantListening = false;
                emitState("error", "permission");
                break;
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                errorStreak++;
                if ("device".equals(engine)) {
                    onDeviceFailed = true;
                    destroyRecognizer();
                    emitState("engine", "standard");
                    scheduleRestart(100);
                } else if (preferOffline) {
                    preferOffline = false;
                    scheduleRestart(100);
                } else {
                    emitState("error", "language");
                    scheduleRestart(3000);
                }
                break;
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER:
            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED:
            case SpeechRecognizer.ERROR_TOO_MANY_REQUESTS:
                errorStreak++;
                emitState("error", "network");
                scheduleRestart(Math.min(5000, 700L * errorStreak));
                break;
            default:
                // ERROR_CLIENT, ERROR_AUDIO and anything new: back off, rebuild after repeated failures
                errorStreak++;
                if (errorStreak > 5) {
                    destroyRecognizer();
                    emitState("error", "engine");
                }
                scheduleRestart(Math.min(4000, 200L * errorStreak));
                break;
        }
    }

    private void emitSpeech(ArrayList<String> texts, boolean isFinal, int forSid) {
        JSObject ev = new JSObject();
        JSArray alts = new JSArray();
        for (String t : texts) {
            if (t != null && !t.trim().isEmpty()) alts.put(t);
        }
        if (alts.length() == 0) return;
        ev.put("text", texts.get(0));
        ev.put("alts", alts);
        ev.put("final", isFinal);
        ev.put("utt", forSid);
        notifyListeners("speech", ev);
    }

    private void emitState(String state, String detail) {
        JSObject ev = new JSObject();
        ev.put("state", state);
        ev.put("detail", detail);
        ev.put("engine", engine);
        notifyListeners("speechState", ev);
    }

    /* The "start listening" earcon is played by the recognition service. Muting these streams for
       the short start window hides it on most phones. */
    private void muteForStart() {
        AudioManager am = audio();
        if (am == null || muted) return;
        int[] streams = { AudioManager.STREAM_MUSIC, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM };
        for (int s : streams) {
            try {
                am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0);
            } catch (Exception ignored) {}
        }
        muted = true;
        main.removeCallbacks(unmuteRunnable);
        main.postDelayed(unmuteRunnable, 1500);
    }

    private void unmuteNow() {
        main.removeCallbacks(unmuteRunnable);
        if (!muted) return;
        AudioManager am = audio();
        if (am == null) return;
        int[] streams = { AudioManager.STREAM_MUSIC, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM };
        for (int s : streams) {
            try {
                am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0);
            } catch (Exception ignored) {}
        }
        muted = false;
    }

    private AudioManager audio() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    /* ================================================================== */
    /* Text to speech                                                      */
    /* ================================================================== */

    private void initTts() {
        try {
            tts = new TextToSpeech(getContext(), status -> main.post(() -> onTtsInit(status)));
        } catch (Exception e) {
            ttsFailed = true;
        }
    }

    private void onTtsInit(int status) {
        if (status != TextToSpeech.SUCCESS || tts == null) {
            ttsFailed = true;
            for (PluginCall c : pendingSpeak) resolveSpeak(c, false);
            pendingSpeak.clear();
            return;
        }
        int lang = tts.setLanguage(Locale.US);
        ttsLangOk = lang != TextToSpeech.LANG_MISSING_DATA && lang != TextToSpeech.LANG_NOT_SUPPORTED;
        tts.setOnUtteranceProgressListener(
            new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {}

                @Override
                public void onDone(String utteranceId) {
                    main.post(() -> finishTts(utteranceId, true));
                }

                @Override
                @SuppressWarnings("deprecation")
                public void onError(String utteranceId) {
                    main.post(() -> finishTts(utteranceId, false));
                }

                @Override
                public void onError(String utteranceId, int errorCode) {
                    main.post(() -> finishTts(utteranceId, false));
                }

                @Override
                public void onStop(String utteranceId, boolean interrupted) {
                    main.post(() -> finishTts(utteranceId, false));
                }
            }
        );
        ttsReady = true;
        List<PluginCall> queued = new ArrayList<>(pendingSpeak);
        pendingSpeak.clear();
        for (PluginCall c : queued) speakNow(c);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        main.post(() -> {
            if (ttsFailed) {
                resolveSpeak(call, false);
            } else if (!ttsReady) {
                pendingSpeak.add(call);
            } else {
                speakNow(call);
            }
        });
    }

    private void speakNow(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty() || tts == null) {
            resolveSpeak(call, false);
            return;
        }
        Float rate = call.getFloat("rate", 1.0f);
        String voiceName = call.getString("voice", "");
        pauseRecognitionForTts();
        applyVoice(voiceName);
        tts.setSpeechRate(rate == null ? 1.0f : rate);
        Bundle params = new Bundle();
        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, btActive ? AudioManager.STREAM_VOICE_CALL : AudioManager.STREAM_MUSIC);
        final String id = "u" + (++ttsCounter);
        ttsCalls.put(id, call);
        activeTtsId = id;
        int res = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, id);
        if (res != TextToSpeech.SUCCESS) {
            finishTts(id, false);
            return;
        }
        // Safety net in case the engine never reports completion.
        main.postDelayed(() -> finishTts(id, false), Math.max(4000L, text.length() * 140L));
    }

    private void applyVoice(String voiceName) {
        if (voiceName == null || voiceName.isEmpty() || tts == null) return;
        try {
            Voice current = tts.getVoice();
            if (current != null && voiceName.equals(current.getName())) return;
            Set<Voice> voices = tts.getVoices();
            if (voices == null) return;
            for (Voice v : voices) {
                if (voiceName.equals(v.getName())) {
                    tts.setVoice(v);
                    return;
                }
            }
        } catch (Exception ignored) {}
    }

    private void finishTts(String id, boolean ok) {
        PluginCall c = ttsCalls.remove(id);
        if (c != null) resolveSpeak(c, ok);
        if (id != null && id.equals(activeTtsId)) {
            activeTtsId = null;
            resumeAfterTts();
        }
    }

    private void resolveSpeak(PluginCall c, boolean done) {
        JSObject r = new JSObject();
        r.put("done", done);
        c.resolve(r);
    }

    private void pauseRecognitionForTts() {
        if (!wantListening) return;
        pausedForTts = true;
        main.removeCallbacks(restartRunnable);
        cancelSession();
    }

    private void resumeAfterTts() {
        if (!pausedForTts) return;
        pausedForTts = false;
        if (wantListening) scheduleRestart(80);
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        main.post(() -> {
            try {
                if (tts != null) tts.stop();
            } catch (Exception ignored) {}
            for (PluginCall c : new ArrayList<>(ttsCalls.values())) resolveSpeak(c, false);
            ttsCalls.clear();
            activeTtsId = null;
            resumeAfterTts();
            call.resolve();
        });
    }

    @PluginMethod
    public void getVoices(PluginCall call) {
        main.post(() -> {
            JSObject r = new JSObject();
            JSArray list = new JSArray();
            String current = "";
            if (ttsReady && tts != null) {
                try {
                    Voice cv = tts.getVoice();
                    if (cv != null) current = cv.getName();
                    Set<Voice> voices = tts.getVoices();
                    if (voices != null) {
                        for (Voice v : voices) {
                            Locale l = v.getLocale();
                            if (l == null || !"en".equals(l.getLanguage())) continue;
                            JSObject o = new JSObject();
                            o.put("name", v.getName());
                            o.put("lang", l.toLanguageTag());
                            o.put("network", v.isNetworkConnectionRequired());
                            o.put("quality", v.getQuality());
                            list.put(o);
                        }
                    }
                } catch (Exception ignored) {}
            }
            r.put("voices", list);
            r.put("current", current);
            r.put("ready", ttsReady);
            r.put("langOk", ttsLangOk);
            call.resolve(r);
        });
    }

    /* ================================================================== */
    /* Screen                                                              */
    /* ================================================================== */

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = call.getBoolean("on", true);
        main.post(() -> {
            Window w = getActivity().getWindow();
            if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void setBrightness(PluginCall call) {
        Float value = call.getFloat("value", -1f);
        main.post(() -> {
            Window w = getActivity().getWindow();
            WindowManager.LayoutParams lp = w.getAttributes();
            float v = value == null ? -1f : value;
            lp.screenBrightness = v < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.01f, Math.min(1f, v));
            w.setAttributes(lp);
            call.resolve();
        });
    }

    @PluginMethod
    public void setImmersive(PluginCall call) {
        boolean on = call.getBoolean("on", true);
        main.post(() -> {
            Window w = getActivity().getWindow();
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            if (on) {
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                c.show(WindowInsetsCompat.Type.systemBars());
            }
            call.resolve();
        });
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void setSystemBars(PluginCall call) {
        String color = call.getString("color", "#0f1318");
        boolean dark = call.getBoolean("dark", true);
        main.post(() -> {
            try {
                int c = Color.parseColor(color);
                Window w = getActivity().getWindow();
                View decor = w.getDecorView();
                decor.setBackgroundColor(c);
                if (Build.VERSION.SDK_INT < 35) {
                    w.setStatusBarColor(c);
                    w.setNavigationBarColor(c);
                }
                WindowInsetsControllerCompat ctl = WindowCompat.getInsetsController(w, decor);
                ctl.setAppearanceLightStatusBars(!dark);
                ctl.setAppearanceLightNavigationBars(!dark);
            } catch (Exception ignored) {}
            call.resolve();
        });
    }

    /* ================================================================== */
    /* Bluetooth headset microphone (experimental)                         */
    /* ================================================================== */

    @PluginMethod
    public void setBluetoothMic(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        if (on && Build.VERSION.SDK_INT >= 31 && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            requestPermissionForAlias("bluetooth", call, "btPermissionCallback");
            return;
        }
        applyBluetooth(call, on);
    }

    @PermissionCallback
    private void btPermissionCallback(PluginCall call) {
        applyBluetooth(call, getPermissionState("bluetooth") == PermissionState.GRANTED);
    }

    private void applyBluetooth(PluginCall call, boolean on) {
        main.post(() -> {
            if (on) startSco();
            else stopSco();
            JSObject r = new JSObject();
            r.put("active", btActive);
            r.put("name", btName);
            call.resolve(r);
        });
    }

    @SuppressWarnings("deprecation")
    private void startSco() {
        AudioManager am = audio();
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                    int t = d.getType();
                    if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                        if (am.setCommunicationDevice(d)) {
                            btActive = true;
                            btName = String.valueOf(d.getProductName());
                            return;
                        }
                    }
                }
                am.setMode(AudioManager.MODE_NORMAL);
                btActive = false;
                btName = "";
            } else {
                if (!am.isBluetoothScoAvailableOffCall()) return;
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                am.startBluetoothSco();
                am.setBluetoothScoOn(true);
                btActive = true;
                btName = "Bluetooth headset";
            }
        } catch (Exception e) {
            btActive = false;
            btName = "";
        }
    }

    @SuppressWarnings("deprecation")
    private void stopSco() {
        AudioManager am = audio();
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                am.clearCommunicationDevice();
            } else {
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
            }
            am.setMode(AudioManager.MODE_NORMAL);
        } catch (Exception ignored) {}
        btActive = false;
        btName = "";
    }

    /* ================================================================== */
    /* Data file + sharing                                                 */
    /* ================================================================== */

    @PluginMethod
    public void readData(PluginCall call) {
        File f = new File(getContext().getFilesDir(), DATA_FILE);
        JSObject r = new JSObject();
        if (!f.exists()) {
            r.put("exists", false);
            call.resolve(r);
            return;
        }
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            r.put("exists", true);
            r.put("data", new String(bos.toByteArray(), StandardCharsets.UTF_8));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Could not read saved data: " + e.getMessage(), "io");
        }
    }

    @PluginMethod
    public void writeData(PluginCall call) {
        String data = call.getString("data", "");
        File dir = getContext().getFilesDir();
        File tmp = new File(dir, DATA_FILE + ".tmp");
        File f = new File(dir, DATA_FILE);
        try {
            writeString(tmp, data == null ? "" : data);
            if (!tmp.renameTo(f)) {
                writeString(f, data == null ? "" : data);
                tmp.delete();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save data: " + e.getMessage(), "io");
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = call.getString("filename", "dribble-mind.json");
        String data = call.getString("data", "");
        String title = call.getString("title", "Send results");
        try {
            File dir = new File(getContext().getCacheDir(), "exports");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            writeString(f, data == null ? "" : data);
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("application/json");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, name);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, title);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            main.post(() -> {
                try {
                    getActivity().startActivity(chooser);
                    call.resolve();
                } catch (Exception e) {
                    call.reject("No app can receive the file", "no_app");
                }
            });
        } catch (Exception e) {
            call.reject("Could not prepare the file: " + e.getMessage(), "io");
        }
    }

    private static void writeString(File f, String s) throws Exception {
        try (OutputStream out = new FileOutputStream(f)) {
            out.write(s.getBytes(StandardCharsets.UTF_8));
            out.flush();
        }
    }

    /* ================================================================== */
    /* System settings shortcuts                                           */
    /* ================================================================== */

    @PluginMethod
    public void openSettings(PluginCall call) {
        String which = call.getString("which", "app");
        main.post(() -> {
            Intent i;
            if ("voice".equals(which)) i = new Intent(Settings.ACTION_VOICE_INPUT_SETTINGS);
            else if ("tts".equals(which)) i = new Intent("com.android.settings.TTS_SETTINGS");
            else {
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getActivity().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getActivity().startActivity(fallback);
                    call.resolve();
                } catch (Exception e2) {
                    call.reject("Settings could not be opened", "no_app");
                }
            }
        });
    }

    /* ================================================================== */
    /* Lifecycle                                                           */
    /* ================================================================== */

    @Override
    protected void handleOnPause() {
        main.post(() -> {
            if (wantListening) {
                pausedForLifecycle = true;
                main.removeCallbacks(restartRunnable);
                cancelSession();
                unmuteNow();
            }
        });
    }

    @Override
    protected void handleOnResume() {
        main.post(() -> {
            if (pausedForLifecycle) {
                pausedForLifecycle = false;
                if (wantListening) scheduleRestart(300);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        wantListening = false;
        destroyRecognizer();
        unmuteNow();
        stopSco();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
        }
    }
}
