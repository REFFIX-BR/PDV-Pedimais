/**
 * Arquivo: src/components/SettingsPage/ScaleSettingsCard.tsx
 * Objetivo: configura a leitura de etiquetas Prix e exporta Itensmgv.txt com cautela.
 */
import { Scale } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { YesNoSegmentedControl } from "@/components/Form";
import { Toast } from "@/hooks/Dialog";
import {
  buildItensMgvFile,
  type ItensMgvItem,
  type ItensMgvSaleType,
} from "@/domain/scales/itensMgvBuilder";
import { productService, type ProductDto } from "@/services/api/productService";
import { scaleService, type ScalePluLinkDto, type ScaleSyncLogDto } from "@/services/api/scaleService";
import {
  DEFAULT_SCALE_PREFERENCES,
  readScalePreferences,
  writeScalePreferences,
  type ScalePreferences,
} from "@/utils/scalePreferences";

function parseMoney(value?: string) {
  const normalized = (value || "0").replace(/R\$\s?/gi, "").replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ScaleSettingsCard() {
  const [prefs, setPrefs] = useState<ScalePreferences>(() => readScalePreferences());
  const [links, setLinks] = useState<ScalePluLinkDto[]>([]);
  const [logs, setLogs] = useState<ScaleSyncLogDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [saving, setSaving] = useState(false);
  const [pluDraft, setPluDraft] = useState("");
  const [productIdDraft, setProductIdDraft] = useState("");

  const selectedProduct = useMemo(
    () => products.find((item) => item.id === productIdDraft) ?? null,
    [products, productIdDraft],
  );

  const reload = async () => {
    const [remoteConfig, remoteLinks, remoteLogs, remoteProducts] = await Promise.all([
      scaleService.getConfig().catch(() => null),
      scaleService.listLinks().catch(() => []),
      scaleService.listLogs(20).catch(() => []),
      productService.list().catch(() => []),
    ]);
    if (remoteConfig) {
      const next = writeScalePreferences({
        enabled: remoteConfig.enabled,
        adapter:
          remoteConfig.adapter === "mgv7" || remoteConfig.adapter === "mgv-cloud"
            ? remoteConfig.adapter
            : "file",
        prefix: remoteConfig.prefix || "2",
        pluDigits: (remoteConfig.pluDigits as 4 | 5 | 6) || 6,
        payloadDigits: (remoteConfig.payloadDigits as 5 | 6 | 7) || 5,
        payloadMode: remoteConfig.payloadMode === "weight" ? "weight" : "value",
        departmentDefault: remoteConfig.departmentDefault || 1,
      });
      setPrefs(next);
    }
    setLinks(remoteLinks);
    setLogs(remoteLogs);
    setProducts(remoteProducts ?? []);
  };

  useEffect(() => {
    void reload().catch(() => undefined);
  }, []);

  const persist = async (next: ScalePreferences) => {
    setSaving(true);
    try {
      const savedLocal = writeScalePreferences(next);
      setPrefs(savedLocal);
      await scaleService.saveConfig({
        enabled: savedLocal.enabled,
        adapter: savedLocal.adapter,
        prefix: savedLocal.prefix,
        pluDigits: savedLocal.pluDigits,
        payloadDigits: savedLocal.payloadDigits,
        payloadMode: savedLocal.payloadMode,
        departmentDefault: savedLocal.departmentDefault,
      });
      Toast.success(
        savedLocal.enabled
          ? "Balança ativada. Etiquetas Prix passam a ser interpretadas no caixa."
          : "Balança desativada. O caixa volta ao comportamento normal.",
      );
      await reload();
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Não foi possível salvar a balança.");
    } finally {
      setSaving(false);
    }
  };

  const saveLink = async () => {
    if (!selectedProduct) {
      Toast.error("Escolha um produto.");
      return;
    }
    if (!pluDraft.trim()) {
      Toast.error("Informe o PLU.");
      return;
    }
    setSaving(true);
    try {
      const unit = (selectedProduct.productUnit || "un").toLowerCase();
      const saleType: ItensMgvSaleType = unit === "kg" ? 0 : 1;
      await scaleService.upsertLink({
        productId: selectedProduct.id,
        productCode: selectedProduct.productCode,
        plu: pluDraft,
        description: selectedProduct.productName.slice(0, 50),
        saleType,
        active: true,
      });
      setPluDraft("");
      Toast.success("PLU vinculado.");
      await reload();
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Não foi possível vincular o PLU.");
    } finally {
      setSaving(false);
    }
  };

  const exportFile = async () => {
    const started = performance.now();
    const activeLinks = links.filter((item) => item.active);
    if (activeLinks.length === 0) {
      Toast.error("Vincule ao menos um PLU antes de exportar.");
      return;
    }
    const byId = new Map(products.map((item) => [item.id, item]));
    const rows: ItensMgvItem[] = [];
    for (const link of activeLinks) {
      const product = byId.get(link.productId);
      if (!product) continue;
      rows.push({
        department: prefs.departmentDefault,
        saleType: (link.saleType as ItensMgvSaleType) ?? 0,
        plu: link.plu,
        price: parseMoney(product.productSalePrice),
        validityDays: 0,
        description1: (link.description || product.productName).slice(0, 25),
      });
    }
    if (rows.length === 0) {
      Toast.error("Nenhum produto válido para exportar.");
      return;
    }
    downloadText("Itensmgv.txt", buildItensMgvFile(rows));
    const durationMs = Math.round(performance.now() - started);
    try {
      await scaleService.logExport(rows.length, durationMs);
      await reload();
    } catch {
      // Export local já ocorreu; log remoto é complementar.
    }
    Toast.success(`Itensmgv.txt gerado com ${rows.length} item(ns). Importe no MGV.`);
  };

  return (
    <div className="space-y-4 rounded-xl border border-border-primary bg-bg-primary p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex gap-3">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
            <Scale size={18} />
          </span>
          <div>
            <p className="text-base font-semibold text-text-primary">Balança Toledo Prix</p>
            <p className="mt-1 text-sm text-text-secondary">
              Lê etiquetas Prix (ex.: 2 + PLU + valor) e lança o peso no cupom sem digitar gramas.
              Layout padrão da padaria: prefixo 2, PLU 6 dígitos, valor em centavos. Sync com o MGV
              nesta versão é por arquivo Itensmgv.txt.
            </p>
          </div>
        </div>
        <YesNoSegmentedControl
          value={prefs.enabled}
          onChange={(enabled) => void persist({ ...prefs, enabled })}
          ariaLabel="Ativar integração de balança"
        />
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm">
          <span className="mb-1 block text-text-secondary">Prefixo</span>
          <input
            className="input-field w-full"
            value={prefs.prefix}
            maxLength={1}
            onChange={(event) => setPrefs({ ...prefs, prefix: event.target.value.replace(/\D/g, "").slice(0, 1) || "2" })}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-text-secondary">Dígitos do PLU</span>
          <select
            className="input-field w-full"
            value={prefs.pluDigits}
            onChange={(event) => setPrefs({ ...prefs, pluDigits: Number(event.target.value) as 4 | 5 | 6 })}
          >
            <option value={4}>4</option>
            <option value={5}>5</option>
            <option value={6}>6</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-text-secondary">Dígitos da carga</span>
          <select
            className="input-field w-full"
            value={prefs.payloadDigits}
            onChange={(event) => setPrefs({ ...prefs, payloadDigits: Number(event.target.value) as 5 | 6 | 7 })}
          >
            <option value={5}>5</option>
            <option value={6}>6</option>
            <option value={7}>7</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-text-secondary">Carga da etiqueta</span>
          <select
            className="input-field w-full"
            value={prefs.payloadMode}
            onChange={(event) =>
              setPrefs({
                ...prefs,
                payloadMode: event.target.value === "weight" ? "weight" : "value",
              })
            }
          >
            <option value="value">Valor (R$)</option>
            <option value="weight">Peso (gramas)</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary px-4 py-2 text-sm"
          disabled={saving || 1 + prefs.pluDigits + prefs.payloadDigits + 1 !== 13}
          onClick={() => void persist(prefs)}
        >
          Salvar layout
        </button>
        <button type="button" className="btn-cancel px-4 py-2 text-sm" disabled={saving} onClick={() => void exportFile()}>
          Baixar Itensmgv.txt
        </button>
        <button
          type="button"
          className="rounded-xl border border-border-secondary px-4 py-2 text-sm"
          disabled={saving}
          onClick={() => void persist({ ...DEFAULT_SCALE_PREFERENCES })}
        >
          Restaurar padrão seguro
        </button>
      </div>
      {1 + prefs.pluDigits + prefs.payloadDigits + 1 !== 13 ? (
        <p className="text-sm text-red-700">Prefixo + PLU + carga + DV precisam fechar 13 dígitos.</p>
      ) : null}

      <div className="rounded-xl border border-border-primary p-3">
        <p className="text-sm font-semibold text-text-primary">Vincular PLU</p>
        <div className="mt-2 grid gap-2 md:grid-cols-[1fr_140px_auto]">
          <select
            className="input-field w-full"
            value={productIdDraft}
            onChange={(event) => setProductIdDraft(event.target.value)}
          >
            <option value="">Produto</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.productCode} — {product.productName}
              </option>
            ))}
          </select>
          <input
            className="input-field w-full"
            placeholder="PLU"
            value={pluDraft}
            onChange={(event) => setPluDraft(event.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          <button type="button" className="btn-primary px-4 py-2 text-sm" disabled={saving} onClick={() => void saveLink()}>
            Vincular
          </button>
        </div>
        <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto text-sm">
          {links.length === 0 ? (
            <li className="text-text-secondary">Nenhum PLU vinculado.</li>
          ) : (
            links.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-2 rounded-lg border border-border-primary px-2 py-1">
                <span>
                  PLU {link.plu} → {link.productCode} {link.description}
                </span>
                <button
                  type="button"
                  className="text-xs text-red-700"
                  onClick={() =>
                    void scaleService
                      .deleteLink(link.id)
                      .then(reload)
                      .catch((error) =>
                        Toast.error(error instanceof Error ? error.message : "Falha ao remover."),
                      )
                  }
                >
                  Remover
                </button>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="rounded-xl border border-border-primary p-3">
        <p className="text-sm font-semibold text-text-primary">Últimas operações</p>
        <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto text-xs text-text-secondary">
          {logs.length === 0 ? (
            <li>Sem logs ainda.</li>
          ) : (
            logs.map((log) => (
              <li key={log.id}>
                {log.createdAt} · {log.operation} · {log.result} · {log.message}
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
