import { Directory, File, Paths } from "expo-file-system";

/** Small values the engine keeps between launches. They stay on the phone and never sync. */
export type LocalStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

const stateDirectory = () => new Directory(Paths.document, "local-ai", "state");
const fileFor = (key: string) => new File(stateDirectory(), `${key}.json`);

/**
 * One file per key under `<documents>/local-ai/state/`, beside the models, so removing local data
 * removes it too. Writes are synchronous, so a crash journal entry is on disk before native code runs.
 */
export const fileLocalStore: LocalStore = {
  async get(key) {
    const file = fileFor(key);
    return file.exists ? file.textSync() : null;
  },

  async set(key, value) {
    const file = fileFor(key);
    if (!file.exists) file.create({ intermediates: true });
    file.writeSync(value);
  },

  async remove(key) {
    const file = fileFor(key);
    if (file.exists) file.delete();
  },
};
