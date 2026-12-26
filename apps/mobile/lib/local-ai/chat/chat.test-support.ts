import { vi } from "vitest";
import type { ModelFiles } from "../downloads/model-download";
import type {
  LocalGenerateRequest,
  LocalLoadOptions,
  LocalModelHandle,
  LocalModelRuntime,
} from "../runtime/local-model-runtime";
import type { ConversationFileIo } from "./conversation-store";

/** Conversation files in memory, keyed by path. */
export function memoryConversationFiles(): ConversationFileIo & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, text) {
      files.set(path, text);
    },
    async remove(path) {
      files.delete(path);
    },
    async list(folder) {
      const prefix = `${folder}/`;
      return [...files.keys()]
        .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
        .map((path) => path.slice(prefix.length));
    },
  };
}

/** Model files on a pretend phone: the installed ids, each starting with the model header. */
export function fakeModelFiles(installed: string[], header: Uint8Array = MODEL_HEADER): ModelFiles {
  const onDisk = new Set(installed);
  return {
    isInstalled: async (model) => onDisk.has(model.id),
    bytesOnDisk: async (model) => (onDisk.has(model.id) ? model.weights.sizeBytes : 0),
    weightsPath: (model) => `file:///models/${model.id}`,
    readHeader: async (_model, length) => header.slice(0, length),
    download: async () => {
      throw new Error("Chat tests never download");
    },
    remove: (modelId) => onDisk.delete(modelId),
  };
}

export const MODEL_HEADER = new Uint8Array([0x47, 0x47, 0x55, 0x46, 3, 0, 0, 0]);

/**
 * A runtime that streams `pieces` one at a time. Each piece waits on `gate` when given, so a test
 * can stop the answer halfway; an aborted signal ends it the way the native runtime does.
 */
export function scriptedRuntime(pieces: string[], gate?: () => Promise<void>) {
  const requests: LocalGenerateRequest[] = [];
  const runtime = {
    requests,
    load: vi.fn(async (path: string, _options: LocalLoadOptions) => ({ id: path })),
    unload: vi.fn(async (_handle: LocalModelHandle) => {}),
    generate: vi.fn(
      async (
        _handle: LocalModelHandle,
        request: LocalGenerateRequest,
        onText: (text: string) => void,
      ) => {
        requests.push(request);
        let text = "";
        for (const piece of pieces) {
          if (gate) await gate();
          if (request.signal.aborted) return { text, stopped: true };
          text += piece;
          onText(piece);
        }
        return { text, stopped: false };
      },
    ),
  } satisfies LocalModelRuntime & { requests: LocalGenerateRequest[] };
  return runtime;
}
