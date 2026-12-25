import type { DeviceClass } from "../device/device-types";
import type { Catalog, CatalogClass, CatalogFile, CatalogModel } from "./catalog-types";

export const findModel = (catalog: Catalog, id: string): CatalogModel | undefined =>
  catalog.models.find((m) => m.id === id);

/** A model id `parseCatalog` has already checked. */
export function getModel(catalog: Catalog, id: string): CatalogModel {
  const model = findModel(catalog, id);
  if (!model) throw new Error(`Model ${id} is not in the catalogue`);
  return model;
}

/** `parseCatalog` guarantees every class exists. */
export function getClass(catalog: Catalog, id: DeviceClass): CatalogClass {
  const cls = catalog.classes.find((c) => c.id === id);
  if (!cls) throw new Error(`Class ${id} is not in the catalogue`);
  return cls;
}

/** Revoked by id or by the hash of its weights. */
export function isRevoked(catalog: Catalog, model: CatalogModel): boolean {
  return catalog.revoked.includes(model.id) || catalog.revoked.includes(model.weights.sha256);
}

/** Direct download address of a file at its pinned revision. */
export function fileUrl(file: CatalogFile): string {
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  return `https://huggingface.co/${file.repo}/resolve/${file.revision}/${path}`;
}

/** A local file name that stays unique across repositories that reuse a file name. */
export function localFileName(file: CatalogFile): string {
  return `${file.repo.replace("/", "__")}__${file.path.replaceAll("/", "__")}`;
}
