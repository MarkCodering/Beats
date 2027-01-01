// Getting files from the phone or computer into the Vault.

import { say } from './store';
import { call } from './core';
import type { Item } from './types';

const PART = 384 * 1024;
let count = 0;

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Sends one file in pieces, so that a long video does not have to fit in memory at once. */
export async function addFile(file: File, projectId: number | null = null): Promise<Item> {
  const id = `${Date.now()}-${++count}`;
  for (let at = 0, part = 0; ; at += PART, part++) {
    const data = base64(new Uint8Array(await file.slice(at, at + PART).arrayBuffer()));
    const last = at + PART >= file.size;
    const item = await call<Item | null>('upload', { id, part, data, last, name: file.name || 'Untitled', mime: file.type, projectId });
    if (last) return item!;
  }
}

export async function addFiles(list: Iterable<File>, projectId: number | null = null): Promise<Item[]> {
  const out: Item[] = [];
  for (const f of list) {
    try {
      out.push(await addFile(f, projectId));
    } catch (e) {
      say(e);
    }
  }
  return out;
}

/** 16 kHz sound as the core wants it. */
export function hearing(pcm: Float32Array): string {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = Math.max(-1, Math.min(1, pcm[i])) * 32767;
  return base64(new Uint8Array(out.buffer));
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
