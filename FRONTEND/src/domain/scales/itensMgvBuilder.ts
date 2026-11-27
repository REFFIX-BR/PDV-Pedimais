/**
 * Arquivo: src/domain/scales/itensMgvBuilder.ts
 * Objetivo: monta linhas do Itensmgv.txt (versão 4) para importação no MGV.
 * Entradas esperadas: itens com PLU, preço, tipo de venda e departamento já validados.
 * Fonte do layout: documentação Toledo MGV7 — Arquivos de Cadastro.
 */

export type ItensMgvSaleType = 0 | 1 | 2 | 3 | 4 | 5;

export type ItensMgvItem = {
  department: number;
  saleType: ItensMgvSaleType;
  plu: string;
  /** Preço em reais (ex.: 10.9). */
  price: number;
  validityDays?: number;
  description1: string;
  description2?: string;
};

function onlyDigits(value: string) {
  return value.replace(/\D/g, "");
}

function padLeft(value: string, size: number, fill = "0") {
  const text = value.slice(0, size);
  return text.padStart(size, fill);
}

function padRight(value: string, size: number, fill = " ") {
  const text = value.slice(0, size);
  return text.padEnd(size, fill);
}

function priceToField(price: number) {
  const cents = Math.round(Math.max(0, price) * 100);
  return padLeft(String(Math.min(cents, 999999)), 6);
}

/**
 * Gera uma linha Itensmgv.txt v4 com campos opcionais zerados/espaçados de forma segura.
 */
export function buildItensMgvLine(item: ItensMgvItem): string {
  const department = padLeft(String(Math.min(Math.max(item.department, 1), 99)), 2);
  const saleType = String(item.saleType).slice(0, 1);
  const plu = padLeft(onlyDigits(item.plu) || "0", 6);
  const price = priceToField(item.price);
  const validity = padLeft(String(Math.min(Math.max(item.validityDays ?? 0, 0), 999)), 3);
  const d1 = padRight((item.description1 || "").toUpperCase(), 25);
  const d2 = padRight((item.description2 || "").toUpperCase(), 25);

  // Campos opcionais documentados — preenchimento neutro para não inventar associações.
  const infoExtra = "000000";
  const image = "0000";
  const nutrition = "000000";
  const printValidity = "0";
  const printPackDate = "0";
  const supplier = "0000";
  const lot = padRight("", 12, " ");
  const specialEan = padLeft("0", 11);
  const useFlag = "0";
  const sound = "0000";
  const tare = "0000";
  const fraction = "0000";
  const extra1 = "0000";
  const extra2 = "0000";
  const conserv = "0000";
  const ean12 = padLeft("0", 12);
  const glaze = "000000";

  const head =
    department +
    saleType +
    plu +
    price +
    validity +
    d1 +
    d2 +
    infoExtra +
    image +
    nutrition +
    printValidity +
    printPackDate +
    supplier +
    lot +
    specialEan +
    useFlag +
    sound +
    tare +
    fraction +
    extra1 +
    extra2 +
    conserv +
    ean12 +
    glaze;

  // Segmentos adicionais da versão 4 com valores neutros.
  const mid = `|${padLeft("0", 2)}|${padRight("", 35)}${padRight("", 35)}${padLeft("0", 6)}${padLeft("0", 6)}${padLeft("0", 6)}${padLeft("0", 6)}0|`;
  const recipes = padLeft("0", 4);
  const st = "0";
  const bna = "";
  const g1 = padLeft("0", 12);
  const pg = padLeft("0", 4);
  const promoPrice = padLeft("0", 6);
  const tttt = padLeft("0", 4);
  const ind = "0";
  const pm = padLeft("0", 5);

  return `${head}${mid}${recipes}|${st}|${bna}|${g1}${pg}${promoPrice}${tttt}${ind}${pm}`;
}

export function buildItensMgvFile(items: ItensMgvItem[]): string {
  return items.map(buildItensMgvLine).join("\r\n") + (items.length ? "\r\n" : "");
}
