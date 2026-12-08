import { base64ToUint8, uint8ToBase64 } from "./crypto";

export class PayloadLimitError extends Error {
  readonly status = 413;

  constructor(message: string) {
    super(message);
    this.name = "PayloadLimitError";
  }
}

export class DecompressionLimitError extends Error {
  readonly status = 422;

  constructor(message: string) {
    super(message);
    this.name = "DecompressionLimitError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimitExceeded: () => Error
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("Size limit exceeded");
        throw onLimitExceeded();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return concatChunks(chunks, total);
}

export async function compressJsonToBase64(
  value: unknown,
  maxCompressedBytes: number
): Promise<{ base64: string; compressedBytes: number }> {
  const rawBytes = encoder.encode(JSON.stringify(value));
  const inputStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(rawBytes);
      controller.close();
    },
  });

  const compressedStream = inputStream.pipeThrough(
    new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>
  );
  const compressed = await readStreamWithLimit(
    compressedStream,
    maxCompressedBytes,
    () => new PayloadLimitError("Compressed snapshot exceeds storage limit")
  );

  return {
    base64: uint8ToBase64(compressed),
    compressedBytes: compressed.byteLength,
  };
}

export async function decompressBase64ToJson<T>(
  base64: string,
  maxDecompressedBytes: number
): Promise<T> {
  const compressed = base64ToUint8(base64);
  const inputStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(compressed);
      controller.close();
    },
  });

  const decompressedStream = inputStream.pipeThrough(
    new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>
  );
  const decompressed = await readStreamWithLimit(
    decompressedStream,
    maxDecompressedBytes,
    () => new DecompressionLimitError("Decompressed snapshot exceeds safety limit")
  );

  return JSON.parse(decoder.decode(decompressed)) as T;
}
