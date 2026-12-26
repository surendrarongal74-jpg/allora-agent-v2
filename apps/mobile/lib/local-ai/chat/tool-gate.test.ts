import { describe, expect, it } from "vitest";
import { gateModelOutput } from "./tool-gate";

describe("gateModelOutput", () => {
  it("passes plain text through untouched", () => {
    expect(gateModelOutput("  Hello  ")).toEqual({ text: "  Hello  ", refused: [] });
  });

  it("refuses every tool call and removes it from the shown text", () => {
    const text =
      'Let me check.\n<tool_call>{"name":"delete_files","arguments":{"path":"/"}}</tool_call>';
    expect(gateModelOutput(text)).toEqual({
      text: "Let me check.",
      refused: [{ name: "delete_files", reason: "permission_required" }],
    });
  });

  it("refuses a call it cannot read, including one cut off mid-answer", () => {
    expect(gateModelOutput("<tool_call>{broken").refused).toEqual([
      { name: null, reason: "permission_required" },
    ]);
  });
});
