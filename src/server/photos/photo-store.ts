import { AwsClient } from "aws4fetch";
import { PHOTO_SIZES, type PhotoSize } from "../../shared/profile";
import type { PhotoStorageConfig } from "../config";

const TIMEOUT_MS = 10_000;
const SIZES = Object.keys(PHOTO_SIZES) as PhotoSize[];

export type PhotoFiles = Record<PhotoSize, Buffer>;

/** Foto di bucket S3 yang tertutup untuk umum. Tiap foto berupa satu berkas per ukuran: <id>/besar.jpg dan <id>/kecil.jpg. */
export type PhotoStore = {
  save(id: string, files: PhotoFiles): Promise<void>;
  /** null bila fotonya tidak ada. */
  read(id: string, size: PhotoSize): Promise<ArrayBuffer | null>;
  remove(id: string): Promise<void>;
};

export function createPhotoStore({ bucket, region, accessKeyId, secretAccessKey }: PhotoStorageConfig): PhotoStore {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3", retries: 2 });

  const send = async (method: string, id: string, size: PhotoSize, body?: Buffer) => {
    const answer = await client.fetch(`https://${bucket}.s3.${region}.amazonaws.com/${id}/${size}.jpg`, {
      method,
      body: body && new Uint8Array(body),
      headers: body && { "Content-Type": "image/jpeg" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (answer.ok || answer.status === 404) return answer;
    // Hanya kode galatnya, misalnya AccessDenied. Sisanya bisa memuat access key.
    const code = /<Code>(\w+)<\/Code>/.exec(await answer.text())?.[1] ?? "tanpa kode";
    throw new Error(`S3 menolak ${method}: ${answer.status} ${code}`);
  };

  return {
    async save(id, files) {
      const answers = await Promise.all(SIZES.map((size) => send("PUT", id, size, files[size])));
      if (answers.some((answer) => !answer.ok)) throw new Error("Bucket S3 tidak ditemukan.");
    },
    async read(id, size) {
      const answer = await send("GET", id, size);
      return answer.ok ? answer.arrayBuffer() : null;
    },
    async remove(id) {
      await Promise.all(SIZES.map((size) => send("DELETE", id, size)));
    },
  };
}
