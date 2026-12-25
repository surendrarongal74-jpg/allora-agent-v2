/** Runs a downloaded model on the phone. Code outside `providers/` talks only to this interface. */

export type LocalModelHandle = { readonly id: string };

export type LocalLoadOptions = {
  contextTokens: number;
  /** Layers offloaded to the GPU; 0 runs on the CPU alone. */
  gpuLayers: number;
  threads: number;
  useMmap: boolean;
};

export type LocalChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type LocalGenerateRequest = {
  messages: LocalChatMessage[];
  maxTokens: number;
  temperature: number;
  stop?: string[];
  signal: AbortSignal;
};

export type LocalGenerateResult = {
  text: string;
  /** The request's signal stopped it before the model finished. */
  stopped: boolean;
  /** Token counts, when the runtime reports them. */
  usage?: { promptTokens: number; completionTokens: number };
};

export interface LocalModelRuntime {
  load(path: string, options: LocalLoadOptions): Promise<LocalModelHandle>;
  /** Streams each piece of text to `onText` as the model writes it. */
  generate(
    handle: LocalModelHandle,
    request: LocalGenerateRequest,
    onText: (text: string) => void,
  ): Promise<LocalGenerateResult>;
  unload(handle: LocalModelHandle): Promise<void>;
}
