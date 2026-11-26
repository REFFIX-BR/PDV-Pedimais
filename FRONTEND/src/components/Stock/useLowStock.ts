import { useCallback, useEffect, useState } from "react";
import {
  summarizeLowStock,
  type LowStockItem,
  type LowStockSummary,
} from "@/domain/stock/lowStock";
import { Toast } from "@/hooks/Dialog";
import { productService } from "@/services/api/productService";

const NOTICE_KEY = "horuspdv.lowStockNotice";
const DISMISS_KEY = "horuspdv.lowStockDismissed";
const CACHE_TTL_MS = 8_000;

export type LowStockView = {
  items: LowStockItem[];
  total: number;
  rawTotal: number;
  dismissed: boolean;
  dismissAll: () => void;
};

let announcedSignature = "";
let sharedCache: { at: number; summary: LowStockSummary } | null = null;
let sharedInflight: Promise<LowStockSummary> | null = null;
let dismissedSignature = readDismissedSignature();
const summaryListeners = new Set<(summary: LowStockSummary) => void>();
const dismissListeners = new Set<(signature: string) => void>();

function readDismissedSignature() {
  try {
    return window.localStorage.getItem(DISMISS_KEY) || "";
  } catch {
    return "";
  }
}

function writeDismissedSignature(signature: string) {
  try {
    if (signature) window.localStorage.setItem(DISMISS_KEY, signature);
    else window.localStorage.removeItem(DISMISS_KEY);
  } catch {
    // Mantém só na memória da aba.
  }
}

function signatureOf(summary: LowStockSummary) {
  if (summary.total <= 0) return "";
  const previewKey = summary.items
    .slice(0, 5)
    .map((item) => `${item.id}:${item.quantity}`)
    .join("|");
  return `${summary.total}:${previewKey}`;
}

function announceLowStock(summary: LowStockSummary) {
  const { items, total } = summary;
  if (total <= 0) {
    announcedSignature = "";
    try {
      window.sessionStorage.removeItem(NOTICE_KEY);
    } catch {
      // Sem armazenamento, o aviso da sessão simplesmente não persiste.
    }
    return;
  }

  const signature = signatureOf(summary);
  if (dismissedSignature === signature) {
    announcedSignature = signature;
    return;
  }
  if (announcedSignature === signature) return;
  try {
    if (window.sessionStorage.getItem(NOTICE_KEY) === signature) {
      announcedSignature = signature;
      return;
    }
    window.sessionStorage.setItem(NOTICE_KEY, signature);
  } catch {
    // Segue com a memória da aba.
  }
  announcedSignature = signature;

  const preview = items
    .slice(0, 3)
    .map((item) => item.name)
    .join(", ");
  const extra = total > 3 ? ` e mais ${total - 3}` : "";
  Toast.warning(
    total === 1
      ? `Estoque baixo: ${items[0].name} precisa de reposição.`
      : `Estoque baixo: ${total} produtos precisam de reposição (${preview}${extra}).`,
    7000,
  );
}

function publishSummary(summary: LowStockSummary) {
  sharedCache = { at: Date.now(), summary };
  for (const listener of summaryListeners) listener(summary);
}

function publishDismissed(signature: string) {
  dismissedSignature = signature;
  writeDismissedSignature(signature);
  for (const listener of dismissListeners) listener(signature);
}

function fetchLowStockSummary(force = false) {
  if (!force && sharedCache && Date.now() - sharedCache.at < CACHE_TTL_MS) {
    return Promise.resolve(sharedCache.summary);
  }
  if (!force && sharedInflight) return sharedInflight;

  sharedInflight = productService
    .list()
    .then((products) => {
      const summary = summarizeLowStock(products);
      publishSummary(summary);
      announceLowStock(summary);
      return summary;
    })
    .catch(() => {
      const empty = { items: [] as LowStockItem[], total: 0 };
      publishSummary(empty);
      return empty;
    })
    .finally(() => {
      sharedInflight = null;
    });

  return sharedInflight;
}

export function useLowStock(): LowStockView {
  const [summary, setSummary] = useState<LowStockSummary>(
    () => sharedCache?.summary ?? { items: [], total: 0 },
  );
  const [dismissedSig, setDismissedSig] = useState(() => dismissedSignature);

  useEffect(() => {
    summaryListeners.add(setSummary);
    dismissListeners.add(setDismissedSig);
    void fetchLowStockSummary();

    const reload = () => {
      void fetchLowStockSummary(true);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "horuspdv.stockTick") reload();
      if (event.key === DISMISS_KEY) {
        const next = event.newValue || "";
        dismissedSignature = next;
        setDismissedSig(next);
      }
    };

    window.addEventListener("horuspdv-stock-change", reload);
    window.addEventListener("storage", onStorage);
    return () => {
      summaryListeners.delete(setSummary);
      dismissListeners.delete(setDismissedSig);
      window.removeEventListener("horuspdv-stock-change", reload);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const signature = signatureOf(summary);
  const dismissed = summary.total === 0 || (signature !== "" && dismissedSig === signature);

  const dismissAll = useCallback(() => {
    if (summary.total <= 0) return;
    const next = signatureOf(summary);
    if (!next) return;
    publishDismissed(next);
    announcedSignature = next;
    try {
      window.sessionStorage.setItem(NOTICE_KEY, next);
    } catch {
      // Só memória da aba.
    }
  }, [summary]);

  return {
    items: dismissed ? [] : summary.items,
    total: dismissed ? 0 : summary.total,
    rawTotal: summary.total,
    dismissed,
    dismissAll,
  };
}
