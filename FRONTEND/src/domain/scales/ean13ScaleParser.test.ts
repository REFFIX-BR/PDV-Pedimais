/**
 * Testes do parser de etiqueta de balança (Node test runner).
 * Rode: node --experimental-strip-types --test FRONTEND/src/domain/scales/ean13ScaleParser.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SCALE_EAN_CONFIG,
  ean13CheckDigit,
  findProductByPlu,
  isValidEan13,
  looksLikeScaleEan,
  normalizeScaleEanConfig,
  parseScaleEan13,
  quantityFromScaleLabel,
} from "./ean13ScaleParser.ts";

function buildEan(prefix: string, plu: string, payload: string) {
  const body = `${prefix}${plu}${payload}`;
  assert.equal(body.length, 12);
  return `${body}${ean13CheckDigit(body)}`;
}

describe("ean13ScaleParser", () => {
  it("calcula dígito verificador EAN-13", () => {
    assert.equal(ean13CheckDigit("789100010010"), "3");
  });

  it("desativado não parece etiqueta de balança", () => {
    const cfg = normalizeScaleEanConfig({ ...DEFAULT_SCALE_EAN_CONFIG, enabled: false });
    assert.equal(looksLikeScaleEan("2000002038276", cfg), false);
  });

  it("lê a etiqueta real do pão francês (valor → kg)", () => {
    const cfg = normalizeScaleEanConfig({
      enabled: true,
      prefix: "2",
      pluDigits: 6,
      payloadDigits: 5,
      payloadMode: "value",
    });
    const parsed = parseScaleEan13("2000002038276", cfg);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.pluNormalized, "2");
    assert.equal(parsed.valueCents, 3827);
    assert.equal(quantityFromScaleLabel(parsed, 17.9).quantityKg, 2.138);
  });

  it("interpreta layout 2+6+5 valor (legado padaria)", () => {
    const cfg = normalizeScaleEanConfig({
      enabled: true,
      prefix: "2",
      pluDigits: 6,
      payloadDigits: 5,
      payloadMode: "value",
    });
    const code = buildEan("2", "000017", "01090");
    assert.equal(isValidEan13(code), true);
    assert.equal(looksLikeScaleEan(code, cfg), true);
    const parsed = parseScaleEan13(code, cfg);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.pluNormalized, "17");
    assert.equal(parsed.valueCents, 1090);
    const qty = quantityFromScaleLabel(parsed, 10.9);
    assert.equal(qty.quantityKg, 1);
  });

  it("interpreta layout 2+4+7 valor", () => {
    const cfg = normalizeScaleEanConfig({
      enabled: true,
      prefix: "2",
      pluDigits: 4,
      payloadDigits: 7,
      payloadMode: "value",
    });
    const code = buildEan("2", "0017", "0001090");
    const parsed = parseScaleEan13(code, cfg);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.pluNormalized, "17");
    assert.equal(parsed.valueCents, 1090);
  });

  it("interpreta peso em gramas", () => {
    const cfg = normalizeScaleEanConfig({
      enabled: true,
      prefix: "2",
      pluDigits: 6,
      payloadDigits: 5,
      payloadMode: "weight",
    });
    const code = buildEan("2", "000002", "00500");
    const parsed = parseScaleEan13(code, cfg);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.weightKg, 0.5);
  });

  it("rejeita dígito verificador inválido", () => {
    const cfg = normalizeScaleEanConfig({ enabled: true, pluDigits: 6, payloadDigits: 5 });
    const bad = "2000017010900";
    const parsed = parseScaleEan13(bad, cfg);
    assert.equal(parsed.ok, false);
  });

  it("localiza produto pelo PLU do código", () => {
    const products = [
      { code: "000017", barcode: "" },
      { code: "1001", barcode: "7891000100103" },
    ];
    assert.equal(findProductByPlu(products, "17")?.code, "000017");
    assert.equal(findProductByPlu(products, "999"), null);
  });
});
