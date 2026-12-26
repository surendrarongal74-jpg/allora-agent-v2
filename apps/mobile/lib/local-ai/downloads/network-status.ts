import type { NetworkStatus } from "../policy/download-policy";

/** The part of the platform network reading the download decision needs. */
export type NetworkReading = {
  type: string;
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
  details: { isConnectionExpensive?: boolean } | null;
};

/**
 * Cellular counts as metered even when the platform does not flag it, and so does a Wi-Fi network the
 * phone marks as billed by volume. An unknown reachability counts as online: the download itself then
 * says whether it can connect.
 */
export function toNetworkStatus(reading: NetworkReading): NetworkStatus {
  const online = reading.isConnected === true && reading.isInternetReachable !== false;
  const metered = reading.type === "cellular" || reading.details?.isConnectionExpensive === true;
  return { online, metered };
}

/** Reads the network now. Loaded on first use, so the module stays out of app startup. */
export async function readNetworkStatus(): Promise<NetworkStatus> {
  const { fetch } = await import("@react-native-community/netinfo");
  return toNetworkStatus(await fetch());
}
