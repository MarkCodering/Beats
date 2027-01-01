# Impel

An assistant that lives on your phone. No account, no subscription and, after one download, no connection.

Rust does the work and TypeScript draws it, on iOS and Android first, then macOS, Windows and Linux.

## Run it on a phone

You need Node 22, Rust (`rustup`), and Xcode for iPhone or Android Studio with its NDK for Android.

```sh
npm install

# iPhone, on a Mac
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
brew install cocoapods cmake
npm run ios:init
npm run ios            # simulator, or a connected iPhone

# Android
rustup target add aarch64-linux-android
npm run android:init
npm run android        # emulator, or a connected phone
```

A real iPhone needs signing: set `APPLE_DEVELOPMENT_TEAM` to your team ID, or choose the team in Xcode with
`npm run ios -- --open`. The first build compiles llama.cpp and takes several minutes.

`npm run desktop` runs it on the computer you are on. For release builds, use `ios:build`, `android:build` and `desktop:build`.

## Work on the interface without a phone

```sh
npm run core    # the real Rust core behind a local server, with prepared answers
npm run dev     # then open http://localhost:1420/?plat=ios (or android, macos, windows)
```

Leave out `--actor` in the `core` script to use a real engine there too.

`npm run check` runs the type-check and every test.

## How it is put together

| Where | What |
| --- | --- |
| `crates/impel-core` | The app without a screen: engine, memory, Vault, schedule, tools, MCP, speech to text, storage |
| `src-tauri` | The Tauri 2 shell for every platform, and Android's spoken voice |
| `src` | The interface, in TypeScript and Preact, on the Beats design system |
| `crates/impel-dev` | The local server above. Not part of the app |

The interface talks to the core through one command, `call(name, args)`, and hears back through one event, `news`.
`crates/impel-core/src/app.rs` lists every name.

**Engines** (`catalog.rs`): Qwen 3.5 in three sizes, run by llama.cpp with Metal on Apple devices, and Whisper base for
hearing, run by Candle. Each is a single download from Hugging Face, resumed if it is interrupted; the large files are checked against a pinned SHA-256. To change an
engine, edit its entry. The core writes prompts as ChatML, so an engine that expects something else also needs a change in `prompt.rs`.

## What leaves the device

Nothing you write, say or add, except when you ask for it:

- installing an engine downloads files from Hugging Face;
- the Web page plugin and MCP servers are only offered to the engine when you add them with `@`, and each use shows what will be sent and waits for a yes.

Chats are left out of iCloud and Google cloud backups. That also means a lost phone is a lost history; there is no export yet.

## Known limits

- **Pictures** are kept in the Vault but the engine cannot see them, and says so. llama.cpp can do this for Qwen 3.5 with a further 670 MB file.
- **Making pictures** means vector drawings that the language model writes as SVG, not photographs.
- **Scheduled tasks on a phone** start when the app is opened; a notification arrives on time. Neither system lets an app run a model in the background.
- **Scanned PDFs** have no text to read. There is no OCR.
- Interface text is in English. Answers follow the language you write in.

## Licences of what is included

Archivo (SIL Open Font License 1.1), Phosphor Icons (MIT), llama.cpp (MIT), Candle (Apache 2.0 or MIT). Qwen 3.5 and Whisper
weights (Apache 2.0) are downloaded by the person using the app, not shipped with it.
