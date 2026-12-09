import { vi } from 'vitest';
import { mockChromeStorage } from './settings-storage';
import { emptyWorkspaceSnapshot, exportWorkspaceSnapshot, replaceWorkspaceSnapshot, type WorkspaceSnapshot } from '../../lib/workspace/snapshot';

/** The workspace currently loaded in the shared database, and whose profile it belongs to. */
let present: { owner: Device; park: () => Promise<void> } | null = null;

/** One browser profile: its own storage and alarms, its own GitHub token. */
export class Device {
  private local: Record<string, unknown> = {};
  private storage?: ReturnType<typeof mockChromeStorage>;
  private workspace: WorkspaceSnapshot = emptyWorkspaceSnapshot();
  alarms = new Map<string, unknown>();
  constructor(readonly token: string) {}
  use(): void {
    if (this.storage) this.local = Object.fromEntries(this.storage.local);
    this.storage = mockChromeStorage({ local: this.local });
    Object.assign(chrome, {
      runtime: {},
      permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
      alarms: {
        get: vi.fn(async (name: string) => this.alarms.get(name)),
        create: vi.fn(async (name: string, info: unknown) => { this.alarms.set(name, info); }),
        clear: vi.fn(async (name: string) => this.alarms.delete(name)),
      },
    });
  }

  /**
   * Like use(), and also swaps in this profile's workspace. Tests share one IndexedDB, so the
   * workspace of the device being left is parked and this one's is loaded in its place.
   */
  async switchTo(): Promise<void> {
    if (present?.owner !== this) {
      await present?.park();
      await replaceWorkspaceSnapshot(this.workspace);
      present = { owner: this, park: async () => { this.workspace = await exportWorkspaceSnapshot(); } };
    }
    this.use();
  }
}
