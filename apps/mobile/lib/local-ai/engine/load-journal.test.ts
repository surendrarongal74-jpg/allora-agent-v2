import { describe, expect, it } from "vitest";
import { memoryStore } from "./engine.test-support";
import { LoadJournal } from "./load-journal";

describe("LoadJournal", () => {
  it("ignores an entry the crash cut short", async () => {
    const store = memoryStore();
    store.values.set("load-pending", '{"modelId":"lfm3');
    expect(await new LoadJournal(store).recoverFromCrash()).toBeNull();
  });

  it("keeps crashes on the first launch it records the runtime", async () => {
    const store = memoryStore();
    store.values.set("load-crashes", '{"lfm3-1.7b":["cpu"]}');
    const journal = new LoadJournal(store);
    expect(await journal.resetIfChanged("1.0/16")).toBe(false);
    expect(await journal.crashedKinds("lfm3-1.7b")).toEqual(["cpu"]);
  });
});
