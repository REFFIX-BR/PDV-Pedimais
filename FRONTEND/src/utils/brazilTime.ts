/**
 * Arquivo: src/utils/brazilTime.ts
 * Objetivo: mostra no comprovante e no histórico o horário de Brasília, não o do servidor.
 * Entradas esperadas: instante ISO ou texto "dd/MM/yyyy HH:mm:ss" gravado no relógio UTC do servidor.
 */

const BRAZIL_TIME_ZONE = "America/Sao_Paulo";

const LEGACY_SERVER_CLOCK = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

export function parseServerInstant(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "-") return null;

  const legacy = trimmed.match(LEGACY_SERVER_CLOCK);
  if (legacy) {
    const [, day, month, year, hour = "0", minute = "0", second = "0"] = legacy;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatBrazilDateTime(value?: string | null, withSeconds = false) {
  if (!value) return "-";
  const date = parseServerInstant(value);
  if (!date) return value;

  const formatted = date.toLocaleString("pt-BR", {
    timeZone: BRAZIL_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hour12: false,
  });

  return formatted.replace(",", "").replace(/\s+/g, " ").trim();
}

export function splitBrazilDateTime(value: string) {
  const formatted = formatBrazilDateTime(value, true);
  const match = formatted.match(/^(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2}:\d{2})$/);
  if (!match) {
    const [date = value, time = ""] = value.split(" ");
    return { date, time };
  }

  return { date: match[1], time: match[2] };
}
