import { describe, expect, it } from "vitest";
import { toNetworkStatus } from "./network-status";

const reading = (change: Partial<Parameters<typeof toNetworkStatus>[0]>) => ({
  type: "wifi",
  isConnected: true,
  isInternetReachable: true,
  details: { isConnectionExpensive: false },
  ...change,
});

describe("toNetworkStatus", () => {
  it("treats cellular as metered even when the platform does not flag it", () => {
    expect(toNetworkStatus(reading({ type: "cellular", details: null }))).toEqual({
      online: true,
      metered: true,
    });
  });

  it("treats a Wi-Fi network billed by volume as metered", () => {
    const status = toNetworkStatus(reading({ details: { isConnectionExpensive: true } }));
    expect(status.metered).toBe(true);
  });

  it("counts an unknown reachability as online and a known unreachable one as offline", () => {
    expect(toNetworkStatus(reading({ isInternetReachable: null })).online).toBe(true);
    expect(toNetworkStatus(reading({ isInternetReachable: false })).online).toBe(false);
  });
});
