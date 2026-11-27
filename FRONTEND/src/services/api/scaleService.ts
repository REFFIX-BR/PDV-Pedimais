/**
 * Arquivo: src/services/api/scaleService.ts
 * Objetivo: chama a API de configuração e vínculos PLU da balança.
 */
import { apiRequest } from "./apiClient";

const SCALE_API_URL = import.meta.env.VITE_SCALE_API_URL ?? "http://localhost:5260/api/Scale";

export type ScaleConfigDto = {
  companyId: string;
  enabled: boolean;
  adapter: string;
  prefix: string;
  pluDigits: number;
  payloadDigits: number;
  payloadMode: string;
  departmentDefault: number;
  updatedAt?: string;
};

export type ScalePluLinkDto = {
  id: string;
  companyId: string;
  productId: string;
  productCode: string;
  plu: string;
  description: string;
  saleType: number;
  active: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: string;
  updatedAt?: string;
};

export type ScaleSyncLogDto = {
  id: string;
  operation: string;
  productCode: string;
  plu: string;
  result: string;
  message: string;
  durationMs: number;
  createdAt: string;
};

export const scaleService = {
  async getConfig() {
    const response = await apiRequest<ScaleConfigDto>(`${SCALE_API_URL}/config`);
    return response.data;
  },
  async saveConfig(payload: {
    enabled: boolean;
    adapter: string;
    prefix: string;
    pluDigits: number;
    payloadDigits: number;
    payloadMode: string;
    departmentDefault: number;
  }) {
    const response = await apiRequest<ScaleConfigDto>(`${SCALE_API_URL}/config`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return response.data;
  },
  async listLinks() {
    const response = await apiRequest<ScalePluLinkDto[]>(`${SCALE_API_URL}/links`);
    return response.data ?? [];
  },
  async upsertLink(payload: {
    productId: string;
    productCode: string;
    plu: string;
    description: string;
    saleType: number;
    active: boolean;
  }) {
    const response = await apiRequest<ScalePluLinkDto>(`${SCALE_API_URL}/links`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return response.data;
  },
  async deleteLink(id: string) {
    await apiRequest(`${SCALE_API_URL}/links/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async listLogs(limit = 30) {
    const response = await apiRequest<ScaleSyncLogDto[]>(`${SCALE_API_URL}/logs?limit=${limit}`);
    return response.data ?? [];
  },
  async logExport(itemCount: number, durationMs: number) {
    await apiRequest(`${SCALE_API_URL}/export/log`, {
      method: "POST",
      body: JSON.stringify({ itemCount, durationMs }),
    });
  },
};
