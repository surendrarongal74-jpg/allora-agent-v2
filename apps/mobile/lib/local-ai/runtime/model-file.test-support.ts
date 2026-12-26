import type { Catalog } from "../catalog/catalog-types";
import type { ModelFileSource, OpenModelFile } from "./model-file";

/** A GGUF header written by hand: what the file check reads, and nothing it does not. */
export type GgufSpec = {
  version?: number;
  architecture?: string;
  contextLength?: number;
  /** Each tensor's dimensions; every tensor is f32, laid out one after another. */
  tensors?: number[][];
};

/** The header bytes, and the size a complete file with that header has. */
export function ggufHeader(spec: GgufSpec = {}): { bytes: Uint8Array; completeBytes: number } {
  const { version = 3, architecture = "test", contextLength = 131_072 } = spec;
  const tensors = spec.tensors ?? [[64, 64]];
  const parts: number[] = [];
  const u32 = (value: number) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, value, true);
    parts.push(...new Uint8Array(view.buffer));
  };
  const u64 = (value: number) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigUint64(0, BigInt(value), true);
    parts.push(...new Uint8Array(view.buffer));
  };
  const string = (value: string) => {
    const encoded = new TextEncoder().encode(value);
    u64(encoded.length);
    parts.push(...encoded);
  };

  parts.push(...new TextEncoder().encode("GGUF"));
  u32(version);
  u64(tensors.length);
  u64(3);
  string("general.architecture");
  u32(8);
  string(architecture);
  string(`${architecture}.context_length`);
  u32(4);
  u32(contextLength);
  string("tokenizer.ggml.tokens");
  u32(9);
  u32(8);
  u64(2);
  string("<s>");
  string("</s>");

  let offset = 0;
  for (const [index, dims] of tensors.entries()) {
    string(`blk.${index}.weight`);
    u32(dims.length);
    for (const dim of dims) u64(dim);
    u32(0);
    u64(offset);
    const bytes = dims.reduce((a, b) => a * b, 1) * 4;
    offset += Math.ceil(bytes / 32) * 32;
  }
  const dataOffset = Math.ceil(parts.length / 32) * 32;
  return { bytes: new Uint8Array(parts), completeBytes: dataOffset + offset };
}

/** Files in memory. A file may claim to be larger than its bytes: reads past them return zeros. */
export function memoryFiles(
  files: Record<string, { bytes: Uint8Array; size?: number }>,
): OpenModelFile & { closed: () => number } {
  let closed = 0;
  const open = async (path: string): Promise<ModelFileSource | null> => {
    const file = files[path];
    if (!file) return null;
    const size = file.size ?? file.bytes.length;
    return {
      size,
      async read(offset, length) {
        const out = new Uint8Array(Math.max(0, Math.min(length, size - offset)));
        out.set(file.bytes.subarray(offset, offset + out.length));
        return out;
      },
      close: () => {
        closed += 1;
      },
    };
  };
  return Object.assign(open, { closed: () => closed });
}

/** Every path opens as a complete, valid model of the size asked for, so loads get past the file check. */
export function validModelFiles(sizeOf: (path: string) => number = () => 0): OpenModelFile {
  const { bytes, completeBytes } = ggufHeader();
  return (path) =>
    memoryFiles({ [path]: { bytes, size: Math.max(sizeOf(path), completeBytes) } })(path);
}

/** Every catalogue model opens as a valid file of the size the catalogue gives. */
export function catalogModelFiles(catalog: Catalog): OpenModelFile {
  return validModelFiles(
    (path) => catalog.models.find((model) => path.endsWith(`/${model.id}`))?.weights.sizeBytes ?? 0,
  );
}
