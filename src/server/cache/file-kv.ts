import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Pengganti Cloudflare KV: satu berkas per kunci di CACHE_DIR, jadi data sheet terakhir tetap ada
 * setelah server dimulai ulang. Hanya bagian yang dipakai src/worker: get, put, dan delete.
 *
 * - Ditulis ke berkas sementara lalu diganti namanya, supaya berkas tidak pernah terisi setengah.
 * - Akses ke kunci yang sama diantrekan: Windows menolak mengganti berkas yang sedang dibaca.
 * - Satu folder hanya untuk satu proses server.
 */

type Entry = { value: string; expiresAt: number | null };

const SUFFIX = ".json";
const TEMP_SUFFIX = ".tmp";

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

function parseEntry(text: string): Entry | null {
  try {
    const entry = JSON.parse(text) as Partial<Entry> | null;
    if (typeof entry?.value !== "string") return null;
    return { value: entry.value, expiresAt: typeof entry.expiresAt === "number" ? entry.expiresAt : null };
  } catch {
    return null;
  }
}

const isExpired = (entry: Entry) => entry.expiresAt !== null && entry.expiresAt <= Date.now();

export class FileKv {
  readonly #queues = new Map<string, Promise<unknown>>();

  private constructor(private readonly dir: string) {}

  /** Siapkan folder dan bersihkan sisa lama. Gagal bila foldernya tidak bisa ditulis. */
  static async open(dir: string): Promise<FileKv> {
    await mkdir(dir, { recursive: true });
    const kv = new FileKv(dir);
    for (const name of await readdir(dir)) {
      if (name.endsWith(TEMP_SUFFIX)) await rm(join(dir, name), { force: true });
    }
    await kv.removeExpired();
    return kv;
  }

  async get(key: string, type: "json"): Promise<unknown>;
  async get(key: string, type?: "text"): Promise<string | null>;
  async get(key: string, type: "json" | "text" = "text"): Promise<unknown> {
    const file = this.#fileFor(key);
    const entry = await this.#inTurn(file, () => this.#read(file));
    if (!entry || isExpired(entry)) return null;
    return type === "json" ? JSON.parse(entry.value) : entry.value;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    const file = this.#fileFor(key);
    const expiresAt = options.expirationTtl === undefined ? null : Date.now() + options.expirationTtl * 1000;
    await this.#inTurn(file, () => this.#write(file, { value, expiresAt }));
  }

  async delete(key: string): Promise<void> {
    const file = this.#fileFor(key);
    await this.#inTurn(file, () => rm(join(this.dir, file), { force: true }));
  }

  /** Hapus berkas yang masa berlakunya habis. Tanpa ini hitungan salah sandi menumpuk selamanya. */
  async removeExpired(): Promise<void> {
    for (const file of await readdir(this.dir)) {
      if (!file.endsWith(SUFFIX)) continue;
      await this.#inTurn(file, async () => {
        const entry = await this.#read(file);
        if (entry && isExpired(entry)) await rm(join(this.dir, file), { force: true });
      });
    }
  }

  // Kunci memuat ":" yang tidak boleh ada di nama berkas Windows.
  #fileFor(key: string): string {
    return encodeURIComponent(key).replaceAll("*", "%2A") + SUFFIX;
  }

  async #read(file: string): Promise<Entry | null> {
    let text;
    try {
      text = await readFile(join(this.dir, file), "utf8");
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    const entry = parseEntry(text);
    // Berkas rusak dianggap kosong: sheet akan dibaca ulang dan berkasnya ditimpa.
    if (!entry) console.error(`Berkas cache rusak dan diabaikan: ${file}`);
    return entry;
  }

  async #write(file: string, entry: Entry): Promise<void> {
    const target = join(this.dir, file);
    const temp = `${target}.${randomUUID()}${TEMP_SUFFIX}`;
    try {
      const handle = await open(temp, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify(entry), "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async #inTurn<T>(file: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(file) ?? Promise.resolve();
    const current = previous.then(work, work);
    this.#queues.set(file, current);
    try {
      return await current;
    } finally {
      if (this.#queues.get(file) === current) this.#queues.delete(file);
    }
  }
}
