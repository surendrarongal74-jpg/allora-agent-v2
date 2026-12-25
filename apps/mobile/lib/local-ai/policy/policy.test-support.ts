import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import { classifyDevice } from "../device/classify-device";
import { android, ios } from "../device/device.test-support";

/** Phones the selection tests reason about, each classified the way the app would. */
export const phone = {
  android4: () => classifyDevice(android(3.6, 1)),
  android6: () => classifyDevice(android(5.6, 2)),
  android8: () => classifyDevice(android(7.4, 3)),
  android16: () => classifyDevice(android(15, 8)),
  /** 12 GB of RAM, but a chip that caps it at class C. */
  tensor12: () => classifyDevice(android(11.2, 5, "Tensor G4")),
  iphone12: (availableGb = 3.17) => classifyDevice(ios(11.45, availableGb)),
  unreadable: () => classifyDevice({ platform: "android", osVersion: "", totalRamBytes: 0 }),
};

/** The bundled catalogue with one model changed. */
export function withModel(id: string, change: (model: CatalogModel) => CatalogModel): Catalog {
  const changed = change(getModel(bundledCatalog, id));
  return {
    ...bundledCatalog,
    models: bundledCatalog.models.map((m) => (m.id === id ? changed : m)),
  };
}
