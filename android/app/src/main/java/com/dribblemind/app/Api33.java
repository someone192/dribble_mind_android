package com.dribblemind.app;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.SpeechRecognizer;
import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;
import java.util.List;

/** Android 13+ on-device recognition helpers, kept apart so older phones never load these classes. */
@RequiresApi(33)
final class Api33 {

    interface SupportResult {
        void done(boolean installed, boolean supported, boolean pending);
    }

    private Api33() {}

    private static boolean hasEnglish(List<String> langs) {
        if (langs == null) return false;
        for (String l : langs) {
            if (l != null && (l.equalsIgnoreCase("en-US") || l.toLowerCase().startsWith("en"))) return true;
        }
        return false;
    }

    static void checkSupport(Context ctx, Intent intent, Handler main, SupportResult result) {
        final boolean[] sent = { false };
        final SpeechRecognizer[] holder = { null };
        Runnable timeout = () -> {
            if (sent[0]) return;
            sent[0] = true;
            destroy(holder[0]);
            result.done(false, false, false);
        };
        try {
            SpeechRecognizer r = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx);
            holder[0] = r;
            main.postDelayed(timeout, 3000);
            r.checkRecognitionSupport(
                intent,
                ctx.getMainExecutor(),
                new RecognitionSupportCallback() {
                    @Override
                    public void onSupportResult(@NonNull RecognitionSupport s) {
                        if (sent[0]) return;
                        sent[0] = true;
                        main.removeCallbacks(timeout);
                        boolean installed = hasEnglish(s.getInstalledOnDeviceLanguages());
                        boolean supported = installed || hasEnglish(s.getSupportedOnDeviceLanguages());
                        boolean pending = hasEnglish(s.getPendingOnDeviceLanguages());
                        destroy(r);
                        result.done(installed, supported, pending);
                    }

                    @Override
                    public void onError(int error) {
                        if (sent[0]) return;
                        sent[0] = true;
                        main.removeCallbacks(timeout);
                        destroy(r);
                        result.done(false, false, false);
                    }
                }
            );
        } catch (Exception e) {
            main.removeCallbacks(timeout);
            if (!sent[0]) {
                sent[0] = true;
                destroy(holder[0]);
                result.done(false, false, false);
            }
        }
    }

    static void triggerDownload(Context ctx, Intent intent, Handler main) {
        SpeechRecognizer r = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx);
        r.triggerModelDownload(intent);
        main.postDelayed(() -> destroy(r), 5000);
    }

    private static void destroy(SpeechRecognizer r) {
        if (r == null) return;
        try {
            r.destroy();
        } catch (Exception ignored) {}
    }
}
