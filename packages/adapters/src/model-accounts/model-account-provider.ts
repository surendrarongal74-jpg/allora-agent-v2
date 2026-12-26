import type { ModelAccountStatus } from "@rakazo/core";
import type { PublikListedModel } from "../providers/model-account/publik/publik-catalog.js";

/** Where one person's model-account connection stands. */
export type ModelAccountConnection =
  | { state: "connected" }
  | { state: "sign_in"; signInUrl: string | null }
  | { state: "unreachable"; message: string };

/**
 * An optional model provider a person signs in to instead of pasting a key. It never replaces
 * ALLORA's own sign-in, and switching or dropping it changes only this connection: chats, memory,
 * preferences, agents, MCP connections and local models stay as they are.
 */
export interface ModelAccountProvider {
  describe(): { id: string; name: string; baseUrl: string };
  /** Starts or resumes the connection for this person. */
  connect(userId: string): Promise<ModelAccountConnection>;
  /** The account's state (trial, paid, disconnected) as the provider reports it now. */
  status(userId: string): Promise<ModelAccountStatus>;
  /** The key the router calls the provider with, server side only; null until connected. */
  keyFor(userId: string): Promise<string | null>;
  /** The models the provider serves this person now, from its live list. */
  models(userId: string): Promise<PublikListedModel[]>;
  disconnect(userId: string): Promise<void>;
  /** Usage counting for a connected person; never throws. */
  trackActive(userId: string): Promise<void>;
}
