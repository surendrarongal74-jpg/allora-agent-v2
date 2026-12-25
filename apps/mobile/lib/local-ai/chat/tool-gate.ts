/**
 * Tool calls a local model writes are never run. Until the phone has a permission system for tools,
 * every call is refused and reported, and the model's text is only ever shown, never executed.
 */

export type RefusedToolCall = {
  /** The tool the model asked for, when its call could be read. */
  name: string | null;
  reason: "permission_required";
};

export type GatedOutput = {
  /** The text to show, without the tool-call blocks. */
  text: string;
  refused: RefusedToolCall[];
};

const TOOL_CALL_BLOCK = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g;

export function gateModelOutput(text: string): GatedOutput {
  const refused: RefusedToolCall[] = [];
  const shown = text.replace(TOOL_CALL_BLOCK, (_block, body: string) => {
    refused.push({ name: toolNameOf(body), reason: "permission_required" });
    return "";
  });
  return { text: refused.length > 0 ? shown.trim() : text, refused };
}

function toolNameOf(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && "name" in parsed) {
      return typeof parsed.name === "string" ? parsed.name : null;
    }
    return null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
