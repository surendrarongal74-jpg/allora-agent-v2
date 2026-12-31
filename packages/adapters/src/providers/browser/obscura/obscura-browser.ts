import { LightpandaBrowserProvider } from "../lightpanda/lightpanda-browser.js";

/**
 * Obscura is the default headless page engine. It speaks Chrome DevTools Protocol, so the
 * existing SSRF-checked CDP reader can use it without a second browser-control stack.
 * Mutating actions deliberately fall back to the computer visible browser until the Obscura
 * session is wired to the live-page control and screenshot pipeline.
 */
export class ObscuraBrowserProvider extends LightpandaBrowserProvider {
  describe() {
    return {
      id: "obscura",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { page: true, refs: false, keyless: true },
    };
  }
}
