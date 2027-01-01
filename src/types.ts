// The shapes the core sends. They mirror crates/impel-core/src/store.rs and app.rs.

export interface Settings {
  onboarded: boolean;
  name: string;
  engine: string;
  reach: 'pages' | 'report' | 'book';
  length: number;
  warmth: number;
  initiative: number;
  instructions: string;
  learn: boolean;
  keepWarm: boolean;
  pitch: 'low' | 'mid' | 'bright';
  theme: 'system' | 'light' | 'dark';
}

export interface Model {
  id: string;
  name: string;
  about: string;
  base: string;
  bytes: number;
  blades: number;
  needs: number;
  installed: boolean;
  /** Bytes fetched so far, while a download is running. */
  got: number | null;
}

export interface Project { id: number; name: string; instructions: string; ownMemory: boolean }
export interface Thread { id: number; projectId: number | null; title: string; updated: number; turns: number; last: string }
export interface FileRef { id: number; name: string; kind: Kind; size: number }
export type Kind = 'pic' | 'doc' | 'data';
export interface Trace { ms: number; memories: string[]; sources: string[]; tools: string[]; notes: string[]; learned: { id: number; text: string } | null }
export interface Turn { id: number; ask: string; files: FileRef[]; chips: string[]; answer: string; status: 'writing' | 'done' | 'stopped' | 'failed'; trace: Trace }
export interface Memory { id: number; group: string; text: string; source: string; uses: number; projectId: number | null }
export interface Item extends FileRef { mime: string; file: string; madeBy: 'you' | 'impel'; threadId: number | null; projectId: number | null; readable: boolean }
export interface Task { id: number; name: string; ask: string; days: number; time: string; enabled: boolean; threadId: number | null }
export interface Extension { id: number; kind: 'skill' | 'mcp' | 'plugin'; key: string; name: string; about: string; body: string; enabled: boolean; builtin: boolean }

export interface State {
  settings: Settings;
  device: string;
  phone: boolean;
  engines: Model[];
  ears: Model;
  best: string;
  projects: Project[];
  threads: Thread[];
  memories: Memory[];
  vault: Item[];
  vaultDir: string;
  tasks: Task[];
  extensions: Extension[];
  busy: number | null;
}

export type News =
  | { type: 'changed' }
  | { type: 'token'; turnId: number; text: string }
  | { type: 'answer'; turnId: number; text: string }
  | { type: 'using'; turnId: number; name: string }
  | { type: 'approve'; id: number; turnId: number; title: string; detail: string; net: boolean }
  | { type: 'approved'; id: number }
  | { type: 'done'; threadId: number; turnId: number; alone: boolean }
  | { type: 'learned'; threadId: number; turnId: number }
  | { type: 'download'; id: string; got: number }
  | { type: 'downloaded'; id: string; error: string | null };
