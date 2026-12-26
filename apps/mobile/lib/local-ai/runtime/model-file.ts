/**
 * Checks a model file before native code opens it. A file that is not GGUF, uses a version the runtime
 * cannot read, or stops before its last tensor (a partial or interrupted copy) is refused with a typed
 * error, so the runtime is never handed a file that would fail deep in native code.
 *
 * The header, metadata and tensor table are walked in pieces; the weights themselves are never read.
 */

export type InvalidModelFileReason =
  | "missing"
  | "partial_download"
  | "not_gguf"
  | "unsupported_version"
  | "corrupt_header"
  | "truncated"
  | "size_mismatch";

export class InvalidModelFile extends Error {
  constructor(
    readonly reason: InvalidModelFileReason,
    detail: string,
  ) {
    super(`Invalid model file (${reason}): ${detail}`);
    this.name = "InvalidModelFile";
  }
}

/** A model file opened for reading. */
export type ModelFileSource = {
  size: number;
  /** Up to `length` bytes from `offset`; fewer only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
};

/** Opens the file at `path`, or resolves null when there is none. */
export type OpenModelFile = (path: string) => Promise<ModelFileSource | null>;

export type ModelFileSummary = {
  version: number;
  tensorCount: number;
  metadataCount: number;
  fileBytes: number;
  /** Where the tensor data starts. */
  dataOffset: number;
  /** The smallest size a complete copy of this file can have. */
  minimumBytes: number;
  architecture?: string;
  /** The context the model was trained with, from `<architecture>.context_length`. */
  trainedContextTokens?: number;
};

/** The GGUF versions the runtime reads; version 1 was dropped long ago. */
export const SUPPORTED_GGUF_VERSIONS = [2, 3] as const;

const MAGIC = 0x46554747; // "GGUF" read as a little-endian u32.
const DEFAULT_ALIGNMENT = 32;
const MAX_DIMS = 4;
/** Far above any real model, so a corrupt count is refused before it is trusted. */
const MAX_COUNT = 10_000_000;
const MAX_STRING_BYTES = 64 * 1024 ** 2;
const WINDOW_BYTES = 1024 ** 2;

export type InspectOptions = {
  /** The size the catalogue says a complete copy has. */
  expectedBytes?: number;
};

export async function inspectModelFile(
  open: OpenModelFile,
  path: string,
  options: InspectOptions = {},
): Promise<ModelFileSummary> {
  if (path.endsWith(".part") || path.endsWith(".piece")) {
    throw new InvalidModelFile("partial_download", "the file is still being downloaded");
  }
  const source = await open(path);
  if (!source) throw new InvalidModelFile("missing", "no file at that path");
  try {
    if (options.expectedBytes !== undefined && source.size !== options.expectedBytes) {
      throw new InvalidModelFile(
        "size_mismatch",
        `${source.size} bytes on disk, ${options.expectedBytes} expected`,
      );
    }
    return await readSummary(new Cursor(source));
  } finally {
    source.close();
  }
}

async function readSummary(cursor: Cursor): Promise<ModelFileSummary> {
  const fileBytes = cursor.size;
  if (fileBytes < 24) throw new InvalidModelFile("not_gguf", `only ${fileBytes} bytes`);
  if ((await cursor.u32()) !== MAGIC) throw new InvalidModelFile("not_gguf", "wrong magic bytes");
  const version = await cursor.u32();
  if (!(SUPPORTED_GGUF_VERSIONS as readonly number[]).includes(version)) {
    throw new InvalidModelFile("unsupported_version", `GGUF version ${version}`);
  }
  const tensorCount = await cursor.count();
  const metadataCount = await cursor.count();

  let alignment = DEFAULT_ALIGNMENT;
  let architecture: string | undefined;
  const contextLengths = new Map<string, number>();
  for (let i = 0; i < metadataCount; i += 1) {
    const key = await cursor.string();
    const type = await cursor.u32();
    if (key === "general.alignment" && type === GgufType.U32) {
      alignment = await cursor.u32();
      if (alignment === 0 || alignment % 8 !== 0) {
        throw new InvalidModelFile("corrupt_header", `alignment ${alignment}`);
      }
    } else if (key === "general.architecture" && type === GgufType.STRING) {
      architecture = await cursor.string();
    } else if (
      key.endsWith(".context_length") &&
      (type === GgufType.U32 || type === GgufType.U64)
    ) {
      contextLengths.set(key, type === GgufType.U32 ? await cursor.u32() : await cursor.count());
    } else {
      await cursor.skipValue(type);
    }
  }

  let lastStart = -1;
  let lastBytes = 0;
  for (let i = 0; i < tensorCount; i += 1) {
    await cursor.string();
    const dims = await cursor.u32();
    if (dims === 0 || dims > MAX_DIMS) throw new InvalidModelFile("corrupt_header", `${dims} dims`);
    let elements = 1;
    for (let d = 0; d < dims; d += 1) elements *= await cursor.u64();
    await cursor.u32(); // Tensor type.
    const offset = await cursor.u64();
    if (offset % alignment !== 0) {
      throw new InvalidModelFile("corrupt_header", "tensor data is not aligned");
    }
    if (offset > lastStart) {
      lastStart = offset;
      // Every tensor type spends at least one bit per weight, so this never overstates its size.
      lastBytes = Math.ceil(elements / 8);
    }
  }

  const dataOffset = Math.ceil(cursor.position / alignment) * alignment;
  const minimumBytes = tensorCount > 0 ? dataOffset + lastStart + lastBytes : dataOffset;
  if (tensorCount === 0) throw new InvalidModelFile("corrupt_header", "the file holds no tensors");
  if (fileBytes < minimumBytes) {
    throw new InvalidModelFile(
      "truncated",
      `${fileBytes} bytes, but its tensors need at least ${minimumBytes}`,
    );
  }
  const trained = architecture ? contextLengths.get(`${architecture}.context_length`) : undefined;
  return {
    version,
    tensorCount,
    metadataCount,
    fileBytes,
    dataOffset,
    minimumBytes,
    architecture,
    trainedContextTokens: trained && trained > 0 ? trained : undefined,
  };
}

const GgufType = {
  U8: 0,
  I8: 1,
  U16: 2,
  I16: 3,
  U32: 4,
  I32: 5,
  F32: 6,
  BOOL: 7,
  STRING: 8,
  ARRAY: 9,
  U64: 10,
  I64: 11,
  F64: 12,
} as const;

const FIXED_SIZE: Partial<Record<number, number>> = {
  [GgufType.U8]: 1,
  [GgufType.I8]: 1,
  [GgufType.BOOL]: 1,
  [GgufType.U16]: 2,
  [GgufType.I16]: 2,
  [GgufType.U32]: 4,
  [GgufType.I32]: 4,
  [GgufType.F32]: 4,
  [GgufType.U64]: 8,
  [GgufType.I64]: 8,
  [GgufType.F64]: 8,
};

/** Reads the file front to back through a window, so only a megabyte or so is ever held. */
class Cursor {
  position = 0;
  private window: Uint8Array = new Uint8Array(0);
  private windowStart = 0;

  constructor(private readonly source: ModelFileSource) {}

  get size(): number {
    return this.source.size;
  }

  async u32(): Promise<number> {
    return new DataView((await this.take(4)).buffer).getUint32(0, true);
  }

  async u64(): Promise<number> {
    const value = new DataView((await this.take(8)).buffer).getBigUint64(0, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new InvalidModelFile("corrupt_header", "a 64-bit value is out of range");
    }
    return Number(value);
  }

  async count(): Promise<number> {
    const value = await this.u64();
    if (value > MAX_COUNT) throw new InvalidModelFile("corrupt_header", `count ${value}`);
    return value;
  }

  async string(): Promise<string> {
    const length = await this.u64();
    if (length > MAX_STRING_BYTES) {
      throw new InvalidModelFile("corrupt_header", `string of ${length} bytes`);
    }
    return new TextDecoder().decode(await this.take(length));
  }

  async skipValue(type: number): Promise<void> {
    const fixed = FIXED_SIZE[type];
    if (fixed !== undefined) return this.skip(fixed);
    if (type === GgufType.STRING) return this.skip(await this.u64());
    if (type !== GgufType.ARRAY) {
      throw new InvalidModelFile("corrupt_header", `unknown metadata type ${type}`);
    }
    const itemType = await this.u32();
    const items = await this.count();
    const itemSize = FIXED_SIZE[itemType];
    if (itemSize !== undefined) return this.skip(items * itemSize);
    for (let i = 0; i < items; i += 1) await this.skipValue(itemType);
  }

  private async skip(bytes: number): Promise<void> {
    if (this.position + bytes > this.size) this.endOfFile();
    this.position += bytes;
  }

  private async take(bytes: number): Promise<Uint8Array> {
    if (this.position + bytes > this.size) this.endOfFile();
    const offset = this.position - this.windowStart;
    if (offset < 0 || offset + bytes > this.window.length) {
      this.windowStart = this.position;
      this.window = await this.source.read(this.position, Math.max(bytes, WINDOW_BYTES));
      if (this.window.length < bytes) this.endOfFile();
    }
    const start = this.position - this.windowStart;
    this.position += bytes;
    // A copy, so DataView reads start at byte 0 of their own buffer.
    return this.window.slice(start, start + bytes);
  }

  private endOfFile(): never {
    throw new InvalidModelFile("truncated", "the file ends inside its header");
  }
}
