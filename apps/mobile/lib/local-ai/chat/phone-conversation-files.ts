import { Directory, File, Paths } from "expo-file-system";
import type { ConversationFileIo } from "./conversation-store";

const root = () => new Directory(Paths.document, "local-ai");
const fileAt = (path: string) => new File(root(), ...path.split("/"));

/** Conversation files on the phone, beside the models, so removing local data removes them too. */
export const phoneConversationFiles: ConversationFileIo = {
  async read(path) {
    const file = fileAt(path);
    return file.exists ? file.text() : null;
  },
  async write(path, text) {
    const file = fileAt(path);
    if (!file.exists) file.create({ intermediates: true });
    file.write(text);
  },
  async remove(path) {
    const file = fileAt(path);
    if (file.exists) file.delete();
  },
  async list(folder) {
    const directory = new Directory(root(), ...folder.split("/"));
    if (!directory.exists) return [];
    return directory
      .list()
      .filter((entry) => entry instanceof File)
      .map((entry) => entry.name);
  },
};
