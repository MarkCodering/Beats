//! The shell around Impel's core: a window, a folder to keep things in, and a voice.

#[cfg(target_os = "ios")]
mod backup;
mod voice;

use impel_core::{App, Config, Engine, Error, Form};
use serde_json::Value;
use tauri::{Emitter, Manager, State};

/// The one door between the interface and the core. Runs off the main thread, because some calls
/// read files or wait for the engine.
#[tauri::command]
async fn call(app: State<'_, App>, cmd: String, args: Value) -> Result<Value, Error> {
    let app = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || app.call(&cmd, &args)).await.map_err(|_| Error::say("Something went wrong inside Impel. Try that again."))?
}

#[cfg(feature = "engines")]
fn engine() -> Box<dyn Engine> {
    Box::new(impel_core::Llama::default())
}

#[cfg(not(feature = "engines"))]
fn engine() -> Box<dyn Engine> {
    struct None;
    impl Engine for None {
        fn load(&self, _: &std::path::Path, _: u32) -> Result<(), Error> {
            Err(Error::say("This build has no engine in it."))
        }
        fn unload(&self) {}
        fn count(&self, _: &str) -> Result<usize, Error> {
            Ok(0)
        }
        fn generate(&self, _: &str, _: impel_core::Options, _: Box<dyn FnMut(&str) -> bool + Send>) -> Result<impel_core::Stats, Error> {
            Ok(Default::default())
        }
    }
    Box::new(None)
}

fn device() -> &'static str {
    if cfg!(target_os = "ios") {
        "this iPhone"
    } else if cfg!(target_os = "android") {
        "this phone"
    } else if cfg!(target_os = "macos") {
        "this Mac"
    } else {
        "this PC"
    }
}

/// If the device will not say, assume a modest one, so that the smallest engine is suggested.
fn memory_gb() -> f32 {
    sysinfo::System::new().map_or(4., |mut s| {
        s.refresh_memory();
        s.total_memory() as f32 / (1u64 << 30) as f32
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![call, voice::warm_up, voice::speak, voice::hush, voice::speaking])
        .setup(|t| {
            let handle = t.handle().clone();
            let dir = t.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            // “It stays on this iPhone” has to include iCloud. Android’s side of this is in scripts/mobile.mjs.
            #[cfg(target_os = "ios")]
            backup::leave_out(&dir)?;
            let config = Config {
                dir,
                form: if cfg!(mobile) { Form::Phone } else { Form::Computer },
                device: device().into(),
                memory_gb: memory_gb(),
            };
            let app = App::open(config, engine(), Box::new(move |news| drop(handle.emit("news", news))))?;
            t.asset_protocol_scope().allow_directory(app.vault_dir(), false)?;
            t.manage(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Impel could not start");
}
