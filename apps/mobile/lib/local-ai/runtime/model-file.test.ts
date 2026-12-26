import { describe, expect, test } from "vitest";
import { InvalidModelFile, inspectModelFile } from "./model-file";
import { ggufHeader, memoryFiles } from "./model-file.test-support";

const PATH = "file:///models/test.gguf";

function fileOf(bytes: Uint8Array, size?: number) {
  return memoryFiles({ [PATH]: { bytes, size } });
}

async function reasonFor(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(InvalidModelFile);
  return (error as InvalidModelFile).reason;
}

describe("inspectModelFile", () => {
  test("reads a complete GGUF file, its architecture and trained context", async () => {
    const { bytes, completeBytes } = ggufHeader({ architecture: "llama", contextLength: 8192 });
    const open = fileOf(bytes, completeBytes);

    const summary = await inspectModelFile(open, PATH, { expectedBytes: completeBytes });

    expect(summary).toMatchObject({
      version: 3,
      tensorCount: 1,
      architecture: "llama",
      trainedContextTokens: 8192,
      fileBytes: completeBytes,
    });
    expect(summary.minimumBytes).toBeLessThanOrEqual(completeBytes);
    expect(open.closed()).toBe(1);
  });

  test("refuses a file that is not GGUF", async () => {
    const bytes = new TextEncoder().encode("PK\u0003\u0004 this is a zip, not a model, padded out");
    expect(await reasonFor(inspectModelFile(fileOf(bytes), PATH))).toBe("not_gguf");
  });

  test("refuses a GGUF version the runtime cannot read", async () => {
    const { bytes, completeBytes } = ggufHeader({ version: 1 });
    expect(await reasonFor(inspectModelFile(fileOf(bytes, completeBytes), PATH))).toBe(
      "unsupported_version",
    );
  });

  test("refuses a file that stops before its last tensor", async () => {
    const { bytes, completeBytes } = ggufHeader({
      tensors: [
        [256, 256],
        [256, 256],
      ],
    });
    const partial = completeBytes - 256 * 256 * 4;
    expect(await reasonFor(inspectModelFile(fileOf(bytes, partial), PATH))).toBe("truncated");
  });

  test("refuses a file cut off inside its header", async () => {
    const { bytes } = ggufHeader();
    expect(await reasonFor(inspectModelFile(fileOf(bytes.subarray(0, 40)), PATH))).toBe(
      "truncated",
    );
  });

  test("refuses a file whose size differs from the catalogue's, and closes it", async () => {
    const { bytes, completeBytes } = ggufHeader();
    const open = fileOf(bytes, completeBytes);
    expect(
      await reasonFor(inspectModelFile(open, PATH, { expectedBytes: completeBytes + 1 })),
    ).toBe("size_mismatch");
    expect(open.closed()).toBe(1);
  });

  test("refuses a download still in progress and a missing file", async () => {
    const { bytes } = ggufHeader();
    expect(await reasonFor(inspectModelFile(fileOf(bytes), `${PATH}.part`))).toBe(
      "partial_download",
    );
    expect(await reasonFor(inspectModelFile(fileOf(bytes), "file:///models/other.gguf"))).toBe(
      "missing",
    );
  });
});
