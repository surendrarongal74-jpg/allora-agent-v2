import type { ModelAccountStatus } from "@rakazo/core";
import type {
  ModelAccountConnection,
  ModelAccountProvider,
} from "../../../model-accounts/model-account-provider.js";
import type { PublikListedModel } from "./publik-catalog.js";
import { readPublikModels } from "./publik-catalog.js";
import type { PublikInstallConfig, PublikInstallStore } from "./publik-install.js";
import { PublikInstalls } from "./publik-install.js";
import { PUBLIK_API, readPublikWallet } from "./publik-wallet.js";

const DISCONNECTED: ModelAccountStatus = {
  state: "disconnected",
  usedPercent: null,
  prepaidRemainingPercent: null,
  resetsAt: null,
  handle: null,
  strongestTierLocked: false,
};

/** Sign in with publik as an optional model account. */
export class PublikModelAccountProvider implements ModelAccountProvider {
  private readonly installs: PublikInstalls;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly deps: {
      config: PublikInstallConfig;
      store: PublikInstallStore;
      fetch?: typeof fetch;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
      usageOptOut?: boolean;
    },
  ) {
    this.installs = new PublikInstalls(deps);
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
  }

  describe() {
    return { id: "publik", name: "publik", baseUrl: PUBLIK_API };
  }

  async connect(userId: string): Promise<ModelAccountConnection> {
    const state = await this.installs.ensureUser(userId);
    if (state.state === "claimed") {
      void this.installs.trackActive(userId, this.deps.usageOptOut);
      return { state: "connected" };
    }
    return state;
  }

  async status(userId: string): Promise<ModelAccountStatus> {
    const key = await this.installs.keyFor(userId);
    if (!key) return DISCONNECTED;
    const answer = await readPublikWallet(key, { fetch: this.fetchImpl, now: this.now() });
    if (answer.kind === "ended") {
      await this.installs.disconnect(userId);
      return DISCONNECTED;
    }
    return answer.wallet.status;
  }

  keyFor(userId: string): Promise<string | null> {
    return this.installs.keyFor(userId);
  }

  async models(userId: string): Promise<PublikListedModel[]> {
    const key = await this.installs.keyFor(userId);
    return key ? readPublikModels(key, { fetch: this.fetchImpl }) : [];
  }

  disconnect(userId: string): Promise<void> {
    return this.installs.disconnect(userId);
  }

  trackActive(userId: string): Promise<void> {
    return this.installs.trackActive(userId, this.deps.usageOptOut);
  }
}
