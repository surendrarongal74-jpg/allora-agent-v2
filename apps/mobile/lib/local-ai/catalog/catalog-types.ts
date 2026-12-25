import { z } from "zod";
import { DEVICE_CLASSES } from "../device/device-types";

/**
 * The model catalogue: which models exist, what they cost in memory, and which one each device class
 * gets. Plain JSON so the defaults can change without touching the selection code. The memory each class
 * needs lives in `device/device-policy.ts`; the catalogue refers to classes by id.
 */
export const CATALOG_SCHEMA_VERSION = 1;

const deviceClass = z.enum(DEVICE_CLASSES);
const bytes = z.number().int().nonnegative();
const tokens = z.number().int().positive();
const perPlatform = z.object({ ios: bytes, android: bytes });

export const catalogFileSchema = z.object({
  /** Hugging Face repository, "owner/name". */
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  path: z.string().min(1),
  /** Pinned commit, so a re-upload cannot change what was measured. */
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  sizeBytes: bytes.positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  quant: z.string().min(1),
});

export const licenceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.url(),
  /** False for source-available licences; the model list says so before download. */
  openSource: z.boolean(),
  notice: z.string().optional(),
});

export const catalogModelSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  family: z.string().min(1),
  params: z.string().min(1),
  summary: z.string().min(1),
  licence: licenceSchema,
  /** The device class this model is sized for. */
  tier: deviceClass,
  /** `default` models make up the ladder; `alternative` models are only picked by hand. */
  role: z.enum(["default", "alternative"]),
  weights: catalogFileSchema,
  context: z.object({ trained: tokens, default: tokens, max: tokens }),
  capabilities: z.object({ tools: z.boolean(), vision: z.boolean(), thinking: z.boolean() }),
  /** Languages the model's card states it supports, as BCP 47 tags. Absent when the card names none. */
  languages: z.array(z.string().min(1)).optional(),
  memory: z.object({
    /** Key/value cache cost of one context token. */
    kvBytesPerToken: bytes,
    /** Buffers and runtime overhead that do not grow with context. */
    fixedBytes: bytes,
    /** Smallest measured available memory the model may be picked automatically with. */
    minMeasuredAvailableBytes: perPlatform,
    basis: z.enum(["device-measured", "gguf-upper-bound", "estimate"]),
  }),
});

export const catalogClassSchema = z.object({
  id: deviceClass,
  /** The RAM printed on the box for phones of this class; for copy only, never for decisions. */
  marketedRamGb: z.number().positive(),
  defaultModel: z.string().min(1),
  contextSize: tokens,
  upgrade: z
    .object({
      modelId: z.string().min(1),
      /** `offer`: shown as an optional better model. `auto`: replaces the default. */
      mode: z.enum(["offer", "auto"]),
      /** Extra floor on the measured reading before the upgrade applies. */
      minMeasuredAvailableBytes: perPlatform.partial().optional(),
    })
    .optional(),
});

export const catalogSchema = z.object({
  schemaVersion: z.literal(CATALOG_SCHEMA_VERSION),
  /** Grows with every change; a copy with a lower serial is older. */
  serial: z.number().int().positive(),
  policy: z.object({
    minContextSize: tokens,
    preferredMinContextSize: tokens,
    /** Runtime overhead on Android, where weights and working memory share one pool. */
    androidOverheadFactor: z.number().min(1),
    /** Below this measured speed a model is not picked automatically again (AntiChat: 8 tokens/s). */
    speedFloorTokPerSec: z.number().positive().default(8),
    /** Seconds of generation measured after a load before the speed is judged (AntiChat: 5 s). */
    calibrationSeconds: z.number().positive().default(5),
  }),
  /** Default models, largest first. Stepping down walks this list. */
  ladder: z.array(z.string().min(1)).min(1),
  classes: z.array(catalogClassSchema),
  models: z.array(catalogModelSchema).min(1),
  /** Model ids or weight hashes that must no longer be offered. */
  revoked: z.array(z.string()),
});

export type CatalogFile = z.infer<typeof catalogFileSchema>;
export type Licence = z.infer<typeof licenceSchema>;
export type CatalogModel = z.infer<typeof catalogModelSchema>;
export type CatalogClass = z.infer<typeof catalogClassSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
