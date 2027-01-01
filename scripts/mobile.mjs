// Runs Tauri for a phone with the few things it does not set up by itself.
//
//   node scripts/mobile.mjs ios|android init|dev|build [more arguments for tauri]

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(import.meta.url), '../..');
const [, , os, what = 'init', ...rest] = process.argv;
const env = { ...process.env };
const quit = (why) => {
  console.error(`\n${why}\n`);
  process.exit(1);
};

if (os === 'android') {
  env.ANDROID_HOME ??= [join(homedir(), 'Library/Android/sdk'), join(homedir(), 'Android/Sdk'), join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')].find(existsSync);
  if (!env.ANDROID_HOME) quit('The Android SDK was not found. Install Android Studio, or set ANDROID_HOME.');
  const ndks = join(env.ANDROID_HOME, 'ndk');
  env.NDK_HOME ??= existsSync(ndks) ? readdirSync(ndks).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((v) => join(ndks, v)).pop() : undefined;
  if (!env.NDK_HOME) quit('The Android NDK was not found. In Android Studio: Settings, Languages & Frameworks, Android SDK, SDK Tools, NDK (Side by side).');
  // Tauri looks for NDK_HOME; llama.cpp's build looks for these.
  env.ANDROID_NDK ??= env.NDK_HOME;
  env.ANDROID_PLATFORM ??= 'android-28';
} else if (os === 'ios') {
  if (process.platform !== 'darwin') quit('An iPhone app can only be built on a Mac with Xcode.');
} else quit('Say which phone: ios or android.');

const r = spawnSync('npx', ['tauri', os, what, ...rest], { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
if (r.status) process.exit(r.status);
if (what === 'init') (os === 'android' ? manifest : entitlements)();

/** Permissions, the phone's own voice, and no copies of private chats in Google's backup. */
function manifest() {
  const file = join(root, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml');
  let xml = readFileSync(file, 'utf8');
  if (xml.includes('RECORD_AUDIO')) return;
  const internet = '<uses-permission android:name="android.permission.INTERNET" />';
  const add = ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'POST_NOTIFICATIONS'].map((p) => `    <uses-permission android:name="android.permission.${p}" />`).join('\n');
  const parts = [
    [internet, `${internet}\n${add}\n    <uses-feature android:name="android.hardware.microphone" android:required="false" />\n\n    <queries>\n        <intent>\n            <action android:name="android.intent.action.TTS_SERVICE" />\n        </intent>\n    </queries>`],
    ['<application', '<application\n        android:allowBackup="false"\n        android:fullBackupContent="false"'],
  ];
  for (const [from, to] of parts) {
    if (!xml.includes(from)) quit(`${file} is not laid out as expected. Add this by hand:\n${to}`);
    xml = xml.replace(from, to);
  }
  writeFileSync(file, xml);
  console.log('Added the microphone, notifications and voice to the Android manifest, and turned off cloud backup.');
}

/** Lets the larger engine use more of a recent iPhone's memory. */
function entitlements() {
  const apple = join(root, 'src-tauri/gen/apple');
  const dir = readdirSync(apple).find((d) => d.endsWith('_iOS'));
  const file = dir && join(apple, dir, `${dir}.entitlements`);
  if (!file || !existsSync(file)) quit('The iOS project has no entitlements file. Add com.apple.developer.kernel.increased-memory-limit in Xcode.');
  const xml = readFileSync(file, 'utf8');
  if (xml.includes('increased-memory-limit')) return;
  const row = '\t<key>com.apple.developer.kernel.increased-memory-limit</key>\n\t<true/>\n';
  writeFileSync(file, xml.includes('<dict/>') ? xml.replace('<dict/>', `<dict>\n${row}</dict>`) : xml.replace('</dict>', `${row}</dict>`));
  console.log('Asked for the larger memory limit on iPhone.');
}
