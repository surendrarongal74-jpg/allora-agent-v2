import { File, FileMode } from "expo-file-system";
import type { OpenModelFile } from "../runtime/model-file";

/** Opens a model file on the phone for the pre-load check. Paths are `file://` URIs. */
export const openExpoModelFile: OpenModelFile = async (path) => {
  const file = new File(path);
  if (!file.exists) return null;
  const handle = file.open(FileMode.ReadOnly);
  return {
    size: handle.size ?? file.size,
    async read(offset, length) {
      handle.offset = offset;
      return handle.readBytes(length);
    },
    close: () => handle.close(),
  };
};
