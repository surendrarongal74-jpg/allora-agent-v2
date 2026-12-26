import bundled from "./bundled-catalog.json";
import { parseCatalog } from "./parse-catalog";

/** The catalogue shipped with the app. Ported from AntiChat's measured catalogue (see NOTICE). */
export const bundledCatalog = parseCatalog(bundled);
