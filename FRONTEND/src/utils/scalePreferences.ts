/**
 * Arquivo: src/utils/scalePreferences.ts
 * Objetivo: guarda localmente o layout de etiqueta e o estado da integração de balança.
 * Entradas esperadas: preferências do operador; sincroniza com a API quando disponível.
 */
import {
  DEFAULT_SCALE_EAN_CONFIG,
  normalizeScaleEanConfig,
  type ScaleEanConfig,
} from "@/domain/scales/ean13ScaleParser";

const STORAGE_KEY = "horuspdv.scaleEanConfig.v2";

export type ScalePreferences = ScaleEanConfig & {
  departmentDefault: number;
  adapter: "file" | "mgv7" | "mgv-cloud" | "none";
};

export const DEFAULT_SCALE_PREFERENCES: ScalePreferences = {
  ...DEFAULT_SCALE_EAN_CONFIG,
  departmentDefault: 1,
  adapter: "file",
};

export function readScalePreferences(): ScalePreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SCALE_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<ScalePreferences>;
    const ean = normalizeScaleEanConfig(parsed);
    const departmentDefault = Number(parsed.departmentDefault);
    const adapter =
      parsed.adapter === "mgv7" || parsed.adapter === "mgv-cloud" || parsed.adapter === "none"
        ? parsed.adapter
        : "file";
    return {
      ...ean,
      departmentDefault:
        Number.isFinite(departmentDefault) && departmentDefault >= 1 && departmentDefault <= 99
          ? Math.floor(departmentDefault)
          : 1,
      adapter,
    };
  } catch {
    return { ...DEFAULT_SCALE_PREFERENCES };
  }
}

export function writeScalePreferences(next: ScalePreferences) {
  const normalized: ScalePreferences = {
    ...normalizeScaleEanConfig(next),
    departmentDefault: Math.min(99, Math.max(1, Math.floor(next.departmentDefault || 1))),
    adapter:
      next.adapter === "mgv7" || next.adapter === "mgv-cloud" || next.adapter === "none"
        ? next.adapter
        : "file",
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  window.dispatchEvent(new CustomEvent("horuspdv-scale-preferences", { detail: normalized }));
  return normalized;
}
