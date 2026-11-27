/**
 * Arquivo: src/domain/scales/ean13ScaleParser.ts
 * Objetivo: interpreta EAN-13 de etiquetas de balança (Prix) de forma configurável.
 * Entradas esperadas: código bipado e layout da loja (prefixo, dígitos de PLU e carga).
 */

export type ScaleEanPayloadMode = "value" | "weight";

export type ScaleEanConfig = {
  enabled: boolean;
  prefix: string;
  pluDigits: 4 | 5 | 6;
  payloadDigits: 5 | 6 | 7;
  payloadMode: ScaleEanPayloadMode;
};

export type ScaleEanParseOk = {
  ok: true;
  raw: string;
  prefix: string;
  plu: string;
  pluNormalized: string;
  payloadRaw: string;
  checkDigit: string;
  valueCents?: number;
  weightKg?: number;
};

export type ScaleEanParseFail = {
  ok: false;
  reason: string;
};

export type ScaleEanParseResult = ScaleEanParseOk | ScaleEanParseFail;

/**
 * Layout confirmado na etiqueta Prix da padaria:
 * 2 + PLU(6) + valor em centavos(5) + DV — ex.: 2000002038276 = PLU 2, R$ 38,27.
 */
export const DEFAULT_SCALE_EAN_CONFIG: ScaleEanConfig = {
  enabled: true,
  prefix: "2",
  pluDigits: 6,
  payloadDigits: 5,
  payloadMode: "value",
};

export function normalizeScaleEanConfig(
  partial?: Partial<ScaleEanConfig> | null,
): ScaleEanConfig {
  const prefix = String(partial?.prefix ?? DEFAULT_SCALE_EAN_CONFIG.prefix).replace(/\D/g, "").slice(0, 1) || "2";
  const pluDigits = ([4, 5, 6] as const).includes(partial?.pluDigits as 4 | 5 | 6)
    ? (partial!.pluDigits as 4 | 5 | 6)
    : DEFAULT_SCALE_EAN_CONFIG.pluDigits;
  const payloadDigits = ([5, 6, 7] as const).includes(partial?.payloadDigits as 5 | 6 | 7)
    ? (partial!.payloadDigits as 5 | 6 | 7)
    : DEFAULT_SCALE_EAN_CONFIG.payloadDigits;
  const payloadMode = partial?.payloadMode === "weight" ? "weight" : "value";
  return {
    // Sem chave explícita, mantém ligado (etiqueta Prix no caixa).
    enabled: partial?.enabled ?? DEFAULT_SCALE_EAN_CONFIG.enabled,
    prefix,
    pluDigits,
    payloadDigits,
    payloadMode,
  };
}

export function ean13CheckDigit(first12: string): string {
  const digits = first12.replace(/\D/g, "");
  if (digits.length !== 12) return "";
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(digits[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

export function isValidEan13(code: string): boolean {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 13) return false;
  return ean13CheckDigit(digits.slice(0, 12)) === digits[12];
}

export function looksLikeScaleEan(code: string, config: ScaleEanConfig): boolean {
  if (!config.enabled) return false;
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 13) return false;
  if (!digits.startsWith(config.prefix)) return false;
  const bodyLen = config.pluDigits + config.payloadDigits;
  return 1 + bodyLen + 1 === 13;
}

export function parseScaleEan13(code: string, config: ScaleEanConfig): ScaleEanParseResult {
  if (!config.enabled) {
    return { ok: false, reason: "Integração de balança desativada." };
  }

  const digits = code.replace(/\D/g, "");
  if (digits.length !== 13) {
    return { ok: false, reason: "Etiqueta de balança deve ter 13 dígitos." };
  }

  if (!digits.startsWith(config.prefix)) {
    return { ok: false, reason: `Prefixo esperado ${config.prefix}.` };
  }

  const expectedBody = config.pluDigits + config.payloadDigits;
  if (1 + expectedBody + 1 !== 13) {
    return { ok: false, reason: "Layout de etiqueta inconsistente (PLU + carga)." };
  }

  if (!isValidEan13(digits)) {
    return { ok: false, reason: "Dígito verificador da etiqueta inválido." };
  }

  const plu = digits.slice(1, 1 + config.pluDigits);
  const payloadRaw = digits.slice(1 + config.pluDigits, 1 + config.pluDigits + config.payloadDigits);
  const checkDigit = digits[12];
  const pluNormalized = plu.replace(/^0+/, "") || "0";

  if (config.payloadMode === "value") {
    const valueCents = Number(payloadRaw);
    if (!Number.isFinite(valueCents) || valueCents <= 0) {
      return { ok: false, reason: "Valor da etiqueta inválido." };
    }
    return {
      ok: true,
      raw: digits,
      prefix: config.prefix,
      plu,
      pluNormalized,
      payloadRaw,
      checkDigit,
      valueCents,
    };
  }

  const grams = Number(payloadRaw);
  if (!Number.isFinite(grams) || grams <= 0) {
    return { ok: false, reason: "Peso da etiqueta inválido." };
  }
  const weightKg = Math.round(grams) / 1000;
  if (weightKg <= 0) {
    return { ok: false, reason: "Peso da etiqueta inválido." };
  }
  return {
    ok: true,
    raw: digits,
    prefix: config.prefix,
    plu,
    pluNormalized,
    payloadRaw,
    checkDigit,
    weightKg,
  };
}

export function quantityFromScaleLabel(
  parsed: ScaleEanParseOk,
  salePrice: number,
): { quantityKg: number; error?: string } {
  if (parsed.weightKg != null) {
    return { quantityKg: parsed.weightKg };
  }
  if (parsed.valueCents == null) {
    return { quantityKg: 0, error: "Etiqueta sem peso nem valor." };
  }
  if (!Number.isFinite(salePrice) || salePrice <= 0) {
    return { quantityKg: 0, error: "Preço do produto inválido para calcular o peso." };
  }
  const total = parsed.valueCents / 100;
  const quantityKg = Math.round((total / salePrice) * 1000) / 1000;
  if (quantityKg <= 0) {
    return { quantityKg: 0, error: "Peso calculado inválido." };
  }
  return { quantityKg };
}

export function findProductByPlu<T extends { code: string; barcode?: string }>(
  products: T[],
  pluNormalized: string,
  linkedProductCodes: string[] = [],
): T | "ambiguous" | null {
  const wanted = pluNormalized.replace(/\D/g, "").replace(/^0+/, "") || "0";
  const linked = new Set(
    linkedProductCodes.map((code) => code.replace(/\D/g, "").replace(/^0+/, "") || "0"),
  );

  const byLink = products.filter((item) => {
    const code = item.code.replace(/\D/g, "").replace(/^0+/, "") || "0";
    return linked.has(code);
  });
  if (byLink.length === 1) return byLink[0];
  if (byLink.length > 1) return "ambiguous";

  const byCode = products.filter((item) => {
    const code = item.code.replace(/\D/g, "").replace(/^0+/, "") || "0";
    const barcode = (item.barcode || "").replace(/\D/g, "").replace(/^0+/, "") || "";
    return code === wanted || barcode === wanted;
  });
  if (byCode.length === 1) return byCode[0];
  if (byCode.length > 1) return "ambiguous";
  return null;
}
