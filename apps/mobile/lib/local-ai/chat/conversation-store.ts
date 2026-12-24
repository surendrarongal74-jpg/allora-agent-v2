import { z } from "zod";
import { sha256Hex } from "./sha256";

/**
 * Local conversations stay on this phone, one JSON file each under
 * `<documents>/local-ai/conversations/<sha256(accountId)>/<conversationId>.json`. Hashing the account
 * keeps each account's chats in its own folder without writing its id to disk.
 */

export const conversationMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  createdAt: z.number().int().nonnegative(),
  /** The answer was stopped, by the user or a timeout, before the model finished. */
  stopped: z.boolean().optional(),
});

const conversationId = z.string().regex(/^[\w-]{1,128}$/);

export const conversationSchema = z.object({
  id: conversationId,
  modelId: z.string().min(1).nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  /** The user allowed this conversation to go to the cloud when the phone cannot answer it. */
  cloudConsent: z.boolean(),
  messages: z.array(conversationMessageSchema),
});

export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export type Conversation = z.infer<typeof conversationSchema>;

/** File access under `<documents>/local-ai/`, by path relative to it; tests give their own. */
export type ConversationFileIo = {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** File names directly inside the folder; empty when it does not exist. */
  list(folder: string): Promise<string[]>;
};

export type ConversationStore = {
  list(): Promise<Conversation[]>;
  get(id: string): Promise<Conversation | null>;
  save(conversation: Conversation): Promise<void>;
  remove(id: string): Promise<void>;
};

export const conversationsFolder = (accountId: string): string =>
  `conversations/${sha256Hex(accountId)}`;

/** The conversations of one account. Another account's store never sees them. */
export function openConversationStore(
  io: ConversationFileIo,
  accountId: string,
): ConversationStore {
  const folder = conversationsFolder(accountId);
  const pathOf = (id: string) => `${folder}/${conversationId.parse(id)}.json`;

  async function read(id: string): Promise<Conversation | null> {
    const text = await io.read(pathOf(id));
    if (text === null) return null;
    return parseConversation(text, id);
  }

  return {
    async list() {
      const names = await io.list(folder);
      const ids = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
      const found = await Promise.all(
        ids.filter((id) => conversationId.safeParse(id).success).map(read),
      );
      return found
        .filter((conversation) => conversation !== null)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get: (id) => (conversationId.safeParse(id).success ? read(id) : Promise.resolve(null)),
    async save(conversation) {
      const valid = conversationSchema.parse(conversation);
      await io.write(pathOf(valid.id), JSON.stringify(valid));
    },
    async remove(id) {
      await io.remove(pathOf(id));
    },
  };
}

/** A damaged or foreign file is left out rather than shown or trusted. */
function parseConversation(text: string, id: string): Conversation | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const parsed = conversationSchema.safeParse(raw);
  return parsed.success && parsed.data.id === id ? parsed.data : null;
}

export function newConversation(id: string, now: number): Conversation {
  return { id, modelId: null, createdAt: now, updatedAt: now, cloudConsent: false, messages: [] };
}
