import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { queryClient } from "../../query/query";
import type { ModelState } from "../engine/model-state";
import type { PhoneModels } from "../engine/phone-engine";
import { openPhoneModels } from "../engine/phone-engine";
import type { ModelListRow } from "../policy/model-list";
import { listModels } from "../policy/model-list";
import { selectModel } from "../policy/select-model";

export type PhoneModelRow = ModelListRow & { state: ModelState };

/** The engine lives as long as the app: opening it reads the phone and recovers from a crash once. */
export const phoneModelsQuery = {
  queryKey: ["local-ai", "phone-models"] as const,
  queryFn: openPhoneModels,
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  retry: false,
};

/** This phone's models, recommended first, each with its live state. */
export function usePhoneModels() {
  const { data, error } = useQuery(phoneModelsQuery, queryClient);
  const phone: PhoneModels | null = data ?? null;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!phone) return () => undefined;
      const unsubscribe = phone.engine.subscribe(listener);
      return () => {
        unsubscribe();
      };
    },
    [phone],
  );
  // Redraws on every state change; the rows below are read fresh each time.
  useSyncExternalStore(subscribe, () => phone?.engine.revision ?? -1);
  const rows: PhoneModelRow[] = phone
    ? listModels(
        phone.profile,
        phone.catalog,
        selectModel(phone.profile, phone.catalog, phone.engine.history()),
      ).map((row) => ({ ...row, state: phone.engine.stateOf(row.model.id) }))
    : [];
  return { phone, opening: data === undefined && !error, error, rows };
}

/** Opens a new engine, after local data was removed and the old one is spent. */
export function reopenPhoneModels(): Promise<void> {
  return queryClient.resetQueries({ queryKey: phoneModelsQuery.queryKey });
}
