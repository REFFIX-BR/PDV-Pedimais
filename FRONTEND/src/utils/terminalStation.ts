/**
 * Arquivo: src/utils/terminalStation.ts
 * Objetivo: identifica o computador local e obtém o código do caixa (PDV01, PDV02…) na empresa.
 * Entradas esperadas: companyId autenticado; persiste machineId e terminalCode no localStorage.
 */
import { cashRegisterService } from "@/services/api/cashRegisterService";

const MACHINE_KEY = "horuspdv.machineId";
const terminalKey = (companyId: string) => `horuspdv.terminalCode.${companyId}`;

function createMachineId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateMachineId(): string {
  try {
    const stored = window.localStorage.getItem(MACHINE_KEY)?.trim();
    if (stored) return stored;
    const created = createMachineId();
    window.localStorage.setItem(MACHINE_KEY, created);
    return created;
  } catch {
    return createMachineId();
  }
}

export function readCachedTerminalCode(companyId: string): string {
  if (!companyId) return "";
  try {
    return window.localStorage.getItem(terminalKey(companyId))?.trim() || "";
  } catch {
    return "";
  }
}

export function cacheTerminalCode(companyId: string, terminalCode: string) {
  if (!companyId || !terminalCode) return;
  try {
    window.localStorage.setItem(terminalKey(companyId), terminalCode);
  } catch {
    // Mantém só em memória se o navegador bloquear storage.
  }
}

export async function ensureTerminalStation(companyId: string): Promise<{
  machineId: string;
  terminalCode: string;
}> {
  const machineId = getOrCreateMachineId();
  if (!companyId) {
    return { machineId, terminalCode: readCachedTerminalCode(companyId) };
  }

  const claimed = await cashRegisterService.claimTerminal(machineId);
  const terminalCode = claimed?.terminalCode?.trim() || readCachedTerminalCode(companyId);
  if (terminalCode) cacheTerminalCode(companyId, terminalCode);
  return { machineId, terminalCode };
}
