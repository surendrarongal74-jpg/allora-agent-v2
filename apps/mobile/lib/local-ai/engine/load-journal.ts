import { bestEffort } from "@rakazo/logging/best-effort";
import { z } from "zod";
import type { AttemptKind } from "../policy/init-chain";
import { ATTEMPT_ORDER } from "../policy/init-chain";
import type { LocalStore } from "./local-store";

/**
 * Remembers which load setting was running, or answering, when the app last died. A native crash
 * cannot be caught, so the setting is written down before it starts and cleared when it ends: one
 * still written down at the next launch is the one that killed the app, and it is not tried again.
 */

const PENDING = "load-pending";
const CRASHES = "load-crashes";
const RUNTIME = "load-runtime";

const attemptKind = z.enum(ATTEMPT_ORDER);
const pendingSchema = z.object({ modelId: z.string(), kind: attemptKind });
const crashesSchema = z.record(z.string(), z.array(attemptKind));

export type CrashedLoad = z.infer<typeof pendingSchema>;
type Crashes = z.infer<typeof crashesSchema>;

export class LoadJournal {
  constructor(private readonly store: LocalStore) {}

  /** Never blocks a load: losing one entry only means a crash is not recognised once. */
  begin(modelId: string, kind: AttemptKind): Promise<unknown> {
    return bestEffort(
      "write the load journal",
      this.store.set(PENDING, JSON.stringify({ modelId, kind })),
    );
  }

  finish(): Promise<unknown> {
    return bestEffort("clear the load journal", this.store.remove(PENDING));
  }

  /** Call once at launch. A setting left pending crashed the app: it moves to the crash list. */
  async recoverFromCrash(): Promise<CrashedLoad | null> {
    const pending = await this.read(PENDING, pendingSchema);
    if (!pending) return null;
    const crashes = (await this.read(CRASHES, crashesSchema)) ?? {};
    crashes[pending.modelId] = [...new Set([...(crashes[pending.modelId] ?? []), pending.kind])];
    await this.write(crashes);
    await this.finish();
    return pending;
  }

  async crashedKinds(modelId: string): Promise<AttemptKind[]> {
    return (await this.read(CRASHES, crashesSchema))?.[modelId] ?? [];
  }

  /**
   * Forgets every crash when the app build or the OS changed since the last launch, since an update
   * can fix what crashed. Returns whether it did.
   */
  async resetIfChanged(runtime: string): Promise<boolean> {
    const last = await bestEffort("read the last runtime", this.store.get(RUNTIME));
    await bestEffort("save the runtime", this.store.set(RUNTIME, runtime));
    if (last === null || last === undefined || last === runtime) return false;
    await bestEffort("forget load crashes", this.store.remove(CRASHES));
    return true;
  }

  private write(crashes: Crashes): Promise<unknown> {
    return bestEffort("save load crashes", this.store.set(CRASHES, JSON.stringify(crashes)));
  }

  private async read<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const raw = await bestEffort(`read ${key}`, this.store.get(key));
    if (!raw) return null;
    try {
      const parsed = schema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch (error) {
      // A write cut short by the crash itself left nothing usable.
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  }
}
