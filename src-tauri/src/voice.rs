//! Speaking aloud on Android.
//!
//! Every other platform's web view can speak by itself, so the interface does it there and these
//! commands do nothing. Android's cannot, so Beats calls the phone's own text-to-speech.

use impel_core::Error;
use tauri::WebviewWindow;

#[tauri::command]
pub fn warm_up(window: WebviewWindow) -> Result<(), Error> {
    imp::warm_up(&window)
}

#[tauri::command]
pub fn speak(window: WebviewWindow, text: String, pitch: f32) -> Result<(), Error> {
    imp::speak(&window, text, pitch)
}

#[tauri::command]
pub fn hush(window: WebviewWindow) -> Result<(), Error> {
    imp::hush(&window)
}

#[tauri::command]
pub async fn speaking(window: WebviewWindow) -> Result<bool, Error> {
    imp::speaking(&window)
}

#[cfg(not(target_os = "android"))]
mod imp {
    use super::*;

    pub fn warm_up(_: &WebviewWindow) -> Result<(), Error> {
        Ok(())
    }
    pub fn speak(_: &WebviewWindow, _: String, _: f32) -> Result<(), Error> {
        Ok(())
    }
    pub fn hush(_: &WebviewWindow) -> Result<(), Error> {
        Ok(())
    }
    pub fn speaking(_: &WebviewWindow) -> Result<bool, Error> {
        Ok(false)
    }
}

#[cfg(target_os = "android")]
mod imp {
    use super::*;
    use jni::{
        errors::Result as Jni,
        objects::{GlobalRef, JObject, JValue},
        JNIEnv,
    };
    use std::{
        sync::{mpsc::channel, OnceLock},
        time::Duration,
    };

    /// android.speech.tts.TextToSpeech, made once and kept. It takes a moment to get ready.
    static VOICE: OnceLock<GlobalRef> = OnceLock::new();

    fn with<F>(window: &WebviewWindow, f: F) -> Result<(), Error>
    where
        F: FnOnce(&mut JNIEnv, &JObject, &GlobalRef) -> Jni<()> + Send + 'static,
    {
        window
            .with_webview(move |view| {
                view.jni_handle().exec(move |env, activity, _| {
                    let done = voice(env, activity).and_then(|v| f(env, activity, v));
                    // A Java exception left pending would crash the app at the next call.
                    if done.is_err() && env.exception_check().unwrap_or(false) {
                        let _ = env.exception_clear();
                    }
                });
            })
            .map_err(|e| Error::say(format!("The phone’s voice did not answer. ({e})")))
    }

    fn voice(env: &mut JNIEnv, activity: &JObject) -> Jni<&'static GlobalRef> {
        if let Some(v) = VOICE.get() {
            return Ok(v);
        }
        let none = JObject::null();
        let new = env.new_object(
            "android/speech/tts/TextToSpeech",
            "(Landroid/content/Context;Landroid/speech/tts/TextToSpeech$OnInitListener;)V",
            &[JValue::Object(activity), JValue::Object(&none)],
        )?;
        let new = env.new_global_ref(new)?;
        Ok(VOICE.get_or_init(|| new))
    }

    pub fn warm_up(w: &WebviewWindow) -> Result<(), Error> {
        with(w, |_, _, _| Ok(()))
    }

    pub fn speak(w: &WebviewWindow, text: String, pitch: f32) -> Result<(), Error> {
        with(w, move |env, _, voice| {
            env.call_method(voice, "setPitch", "(F)I", &[JValue::Float(pitch)])?;
            let text = env.new_string(text)?;
            let id = env.new_string("impel")?;
            let none = JObject::null();
            const QUEUE_ADD: i32 = 1;
            env.call_method(
                voice,
                "speak",
                "(Ljava/lang/CharSequence;ILandroid/os/Bundle;Ljava/lang/String;)I",
                &[JValue::Object(&text), JValue::Int(QUEUE_ADD), JValue::Object(&none), JValue::Object(&id)],
            )?;
            Ok(())
        })
    }

    pub fn hush(w: &WebviewWindow) -> Result<(), Error> {
        with(w, |env, _, voice| env.call_method(voice, "stop", "()I", &[]).map(drop))
    }

    pub fn speaking(w: &WebviewWindow) -> Result<bool, Error> {
        let (tx, rx) = channel();
        with(w, move |env, _, voice| {
            let v = env.call_method(voice, "isSpeaking", "()Z", &[])?.z()?;
            let _ = tx.send(v);
            Ok(())
        })?;
        Ok(rx.recv_timeout(Duration::from_secs(1)).unwrap_or(false))
    }
}
