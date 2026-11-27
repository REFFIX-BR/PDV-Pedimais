/**
 * Arquivo: src/pages/Admin/SalesStartPage.tsx
 * Objetivo: implementa a frente de caixa com busca de produto, carrinho, fechamento e pagamento.
 * Entradas esperadas: recebe flag opcional de modo standalone para ajustar comportamento da aba PDV.
 */

import { Image as ImageIcon, Printer, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import OpenCashForSaleDialog from "@/components/Admin/OpenCashForSaleDialog";
import CloseCashForSaleDialog from "@/components/Admin/CloseCashForSaleDialog";
import AppVersionLabel from "@/components/Desktop/AppVersionLabel";
import LowStockBanner from "@/components/Stock/LowStockBanner";
import LowStockBell from "@/components/Stock/LowStockBell";
import { isLowStock, notifyStockChanged } from "@/domain/stock/lowStock";
import { Toast, useStatusDialog } from "@/hooks/Dialog";
import useInputMasks from "@/hooks/InputMasks/useInputMasks";
import {
  cashRegisterService,
  type CashRegisterStatusDto,
} from "@/services/api/cashRegisterService";
import ReceiptPreviewModal, {
  type PaymentType,
  type SaleReceipt,
} from "@/components/Admin/ReceiptPreviewModal";
import SessionSalesPrintModal from "@/components/Admin/SessionSalesPrintModal";
import { companyService, type CompanyDto } from "@/services/api/companyService";
import { productService, recordOfflineSale, reduceCachedProductStock } from "@/services/api/productService";
import { OUTBOX_SENT_EVENT } from "@/services/offline/outbox";
import { couponService, type CouponKind } from "@/services/api/couponService";
import { salesHistoryService } from "@/services/api/salesHistoryService";
import { readFormDraft, usePersistFormDraft } from "@/utils/formDraft";
import { creditPaymentCode, formatPaymentLabel, installmentPhrase } from "@/utils/paymentLabel";
import { getPrintPreviewEnabled } from "@/utils/pdvPreferences";
import { getStoredAuthUser } from "@/utils/authStorage";
import {
  ensureTerminalStation,
  readCachedTerminalCode,
} from "@/utils/terminalStation";
import {
  findProductByPlu,
  looksLikeScaleEan,
  normalizeScaleEanConfig,
  parseScaleEan13,
  quantityFromScaleLabel,
} from "@/domain/scales/ean13ScaleParser";
import { readScalePreferences } from "@/utils/scalePreferences";
import { scaleService } from "@/services/api/scaleService";

type SalesStartPageProps = {
  onExit?: () => void;
  standalone?: boolean;
  operatorName?: string;
};

type MeasureUnit = "un" | "kg" | "l";

type Product = {
  id: string;
  name: string;
  code: string;
  barcode: string;
  search: string;
  unit: MeasureUnit;
  stock: number;
  salePrice: number;
  imageUrl?: string;
};

const ML_PER_LIQUID_UNIT = 1000;
const SCAN_GAP_MS = 160;
const MIN_SCAN_LENGTH = 3;
/** Leitores USB lentos: gap curto resetava o EAN no meio e só sobrava o PLU. */
const FIELD_SCAN_GAP_MS = 400;
const FIELD_SCAN_IDLE_MS = 180;
const SCALE_LABEL_GAP_MS = 600;
/** Etiqueta Prix (2+PLU+valor+DV) precisa dos 13 dígitos; bipar cedo só pegava o PLU. */
const SCALE_EAN_LENGTH = 13;
const DROPDOWN_LIMIT = 4;
const PICKER_LIMIT = 40;

function fieldScanCommitLength(buffer: string) {
  if (buffer.startsWith("2")) return SCALE_EAN_LENGTH;
  return 8;
}

function digitsOnly(raw: string) {
  return raw.replace(/\D/g, "");
}

/** Aceita EAN puro ou com espaços/lixo do leitor; pega o primeiro bloco 2XXXXXXXXXXXX. */
function extractScaleLabelDigits(raw: string) {
  const digits = digitsOnly(raw);
  if (digits.length === SCALE_EAN_LENGTH && digits.startsWith("2")) return digits;
  const match = digits.match(/2\d{12}/);
  return match?.[0] ?? "";
}

function resolveScaleScanCode(...candidates: string[]) {
  for (const candidate of candidates) {
    const scale = extractScaleLabelDigits(candidate);
    if (scale) return scale;
  }
  return "";
}

function searchProducts(products: Product[], term: string) {
  const normalized = term.trim().toLowerCase();
  if (!normalized) return { items: [] as Product[], total: 0 };
  const items: Product[] = [];
  let total = 0;
  for (const item of products) {
    if (!item.search.includes(normalized)) continue;
    total += 1;
    if (items.length < PICKER_LIMIT) items.push(item);
  }
  return { items, total };
}

type CartItem = {
  id: string;
  code: string;
  name: string;
  unit: MeasureUnit;
  quantity: number;
  stockQuantity: number;
  deductMl?: number;
  unitPrice: number;
  discount: number;
  surcharge: number;
};

const PAYMENT_OPTIONS: Array<{ value: PaymentType; label: string }> = [
  { value: "dinheiro", label: "Dinheiro" },
  { value: "pix", label: "PIX" },
  { value: "debito", label: "Cartão Débito" },
  { value: "credito", label: "Cartão Crédito" },
];

const LAST_RECEIPT_STORAGE_KEY = "horus-pdv-last-receipt";

function formatDateTime(date: Date) {
  return {
    dateLabel: date.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    }),
    timeLabel: date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  };
}

function normalizeUnit(value?: string): MeasureUnit {
  const unit = (value || "").trim().toLowerCase();
  if (unit === "kg" || unit === "quilo") return "kg";
  if (unit === "l" || unit === "litro" || unit === "lt") return "l";
  return "un";
}

function parseQuantity(value: string) {
  const normalized = value.trim().replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatMeasure(value: number, unit: MeasureUnit) {
  if (unit === "un") return String(Math.round(value));
  const small = Math.round(value * 1000);
  if (small > 0 && small < 1000) {
    return unit === "kg"
      ? `${small.toLocaleString("pt-BR")} g`
      : `${small.toLocaleString("pt-BR")} ml`;
  }
  const rounded = Math.round(value * 1000) / 1000;
  const formatted = Number.isInteger(rounded)
    ? rounded.toLocaleString("pt-BR")
    : rounded.toLocaleString("pt-BR", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      });
  return unit === "kg" ? `${formatted} kg` : `${formatted} L`;
}

function equivalenceLabel(value: number, unit: MeasureUnit) {
  if (value <= 0 || unit === "un") return "";
  const small = Math.round(value * 1000);
  const base = Math.round(value * 1000) / 1000;
  const baseText = Number.isInteger(base)
    ? base.toLocaleString("pt-BR")
    : base.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  return unit === "kg"
    ? `${small.toLocaleString("pt-BR")} g = ${baseText} kg`
    : `${small.toLocaleString("pt-BR")} ml = ${baseText} L`;
}

function stockMovement(unit: MeasureUnit, amount: number) {
  if (unit === "l") return (amount * ML_PER_LIQUID_UNIT) / 1000;
  return amount;
}

function lineGross(item: CartItem) {
  return item.quantity * item.unitPrice;
}

function lineAmount(item: CartItem) {
  return Math.max(0, lineGross(item) - item.discount + item.surcharge);
}

function parseCouponAdjustment(raw: string, base: number) {
  const text = raw.trim().replace(/\s/g, "");
  if (!text) return null;
  if (text.endsWith("%")) {
    const percent = Number(text.slice(0, -1).replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(percent) || percent <= 0) return null;
    return Math.round(base * percent) / 100;
  }
  const money = Number(text.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(money) || money <= 0) return null;
  return money;
}

function lineMeasureLabel(item: CartItem) {
  if (item.deductMl) {
    const ml = Math.round(item.quantity * item.deductMl);
    return `${item.quantity} un (${ml.toLocaleString("pt-BR")} ml)`;
  }
  return formatMeasure(item.quantity, item.unit);
}

function reservedStock(cart: CartItem[], productId: string) {
  return cart.filter((item) => item.id === productId).reduce((sum, item) => sum + item.stockQuantity, 0);
}

function quantityFieldLabel(unit: MeasureUnit) {
  if (unit === "kg") return "Peso (g)";
  return "Quantidade";
}

function unitLabel(unit: MeasureUnit) {
  if (unit === "kg") return "quilo";
  if (unit === "l") return "litro";
  return "unidade";
}

function barcodeFromDescription(description?: string) {
  return (description || "").match(/\d{8,}/)?.[0] ?? "";
}

function scanDigits(value: string) {
  return value.replace(/\D/g, "").replace(/^0+/, "");
}

function findScannedProduct(products: Product[], raw: string) {
  const key = raw.trim().replace(/^\*+|\*+$/g, "").replace(/\s+/g, "").toLowerCase();
  if (key.length < 3) return null;
  const exact = products.filter(
    (item) => item.code.toLowerCase() === key || (item.barcode !== "" && item.barcode.toLowerCase() === key),
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return "ambiguous" as const;
  const numeric = scanDigits(key);
  if (numeric.length < 3) return null;
  const loose = products.filter((item) => {
    const code = scanDigits(item.code);
    const barcode = scanDigits(item.barcode);
    return code === numeric || (barcode !== "" && barcode === numeric);
  });
  if (loose.length === 1) return loose[0];
  if (loose.length > 1) return "ambiguous" as const;
  return null;
}

function measureHint(unit: MeasureUnit, value: number) {
  if (value > 0) return equivalenceLabel(value, unit);
  if (unit === "kg") return "500 = 500 g · 1000 = 1 kg";
  if (unit === "l") return "500 = 500 ml · 1000 = 1 L";
  return "";
}

function missingMeasureMessage(unit: MeasureUnit) {
  if (unit === "kg") return "Informe o peso em gramas. 500 é meio quilo e 1000 é 1 kg.";
  return "Informe a quantidade.";
}

function priceFieldLabel(unit: MeasureUnit) {
  if (unit === "kg") return "Preço por kg";
  return "Preço unitário";
}

function sanitizeMeasureInput(value: string, unit: MeasureUnit) {
  return value.replace(/\D/g, "").slice(0, unit === "kg" ? 7 : 4);
}

function formatCashElapsed(minutes?: number) {
  if (!minutes || minutes < 1) return "menos de 1 min";
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours === 0) return `${remainingMinutes} min`;
  return `${hours}h ${String(remainingMinutes).padStart(2, "0")}min`;
}

export default function SalesStartPage({
  operatorName = "Operador",
}: SalesStartPageProps) {
  const { formatMoneyBr, maskMoneyBr, parseMoneyBr } = useInputMasks();
  const statusDialog = useStatusDialog();
  const productInputRef = useRef<HTMLInputElement | null>(null);
  const productModalInputRef = useRef<HTMLInputElement | null>(null);
  const productListRef = useRef<HTMLUListElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);
  const productPickerWasOpen = useRef(false);
  const scanRef = useRef({
    buffer: "",
    startedAt: 0,
    lastAt: 0,
    armed: false,
    searchBefore: "",
    quantityBefore: "",
    fieldBuffer: "",
    fieldStartedAt: 0,
    fieldLastAt: 0,
    fieldArmed: false,
    fieldTimer: 0,
    ignoreEnterUntil: 0,
  });
  const placeScannedProductRef = useRef<(code: string) => void>(() => undefined);
  const productSearchRef = useRef("");

  const [savedSale] = useState(() =>
    readFormDraft<{
      productSearch: string;
      selectedProductId: string;
      quantityInput: string;
      cart: CartItem[];
      lineAdjustment: null | "discount" | "surcharge";
      adjustmentInput: string;
      checkoutOpen: boolean;
      paymentType: PaymentType;
      cpfNota: string;
      cashGiven: string;
    }>("venda"),
  );
  const [now, setNow] = useState(new Date());
  const [productSearch, setProductSearch] = useState(() => savedSale?.productSearch ?? "");
  const [products, setProducts] = useState<Product[]>([]);
  const [company, setCompany] = useState<CompanyDto | null>(null);
  const [cashStatus, setCashStatus] = useState<CashRegisterStatusDto | null>(null);
  const [askCash, setAskCash] = useState(false);
  const [closeCashOpen, setCloseCashOpen] = useState(false);
  const dismissedCashPrompt = useRef(false);
  const [selectedProductId, setSelectedProductId] = useState(() => savedSale?.selectedProductId ?? "");
  const [showProductOptions, setShowProductOptions] = useState(false);
  const [highlightedProductIndex, setHighlightedProductIndex] = useState(0);
  const [quantityInput, setQuantityInput] = useState(() => savedSale?.quantityInput || "1");
  const [cart, setCart] = useState<CartItem[]>(() => (Array.isArray(savedSale?.cart) ? savedSale.cart : []));
  const [lineAdjustment, setLineAdjustment] = useState<null | "discount" | "surcharge">(
    () => savedSale?.lineAdjustment ?? null,
  );
  const [adjustmentInput, setAdjustmentInput] = useState(() => savedSale?.adjustmentInput ?? "");

  const [checkoutOpen, setCheckoutOpen] = useState(() => Boolean(savedSale?.checkoutOpen));
  const [paymentType, setPaymentType] = useState<PaymentType>(() => {
    const value = savedSale?.paymentType;
    return value === "pix" || value === "debito" || value === "credito" || value === "dinheiro"
      ? value
      : "dinheiro";
  });
  const [cpfNota, setCpfNota] = useState(() => savedSale?.cpfNota ?? "");
  const [cashGiven, setCashGiven] = useState(() => savedSale?.cashGiven ?? "");
  const [creditInstallments, setCreditInstallments] = useState(1);
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [couponChecking, setCouponChecking] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    kind: CouponKind;
    amount: number;
    description: string;
  } | null>(null);
  usePersistFormDraft("venda", {
    productSearch,
    selectedProductId,
    quantityInput,
    cart,
    lineAdjustment,
    adjustmentInput,
    checkoutOpen,
    paymentType,
    cpfNota,
    cashGiven,
  });
  const [lastReceipt, setLastReceipt] = useState<SaleReceipt | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<SaleReceipt | null>(null);
  const [sessionSalesOpen, setSessionSalesOpen] = useState(false);
  const [printPreviewEnabled, setPrintPreviewEnabled] = useState(() =>
    getPrintPreviewEnabled(),
  );
  const [terminalCode, setTerminalCode] = useState(() =>
    readCachedTerminalCode(getStoredAuthUser()?.companyId || ""),
  );
  const [scalePrefs, setScalePrefs] = useState(() => readScalePreferences());
  const [scalePluCodes, setScalePluCodes] = useState<Record<string, string[]>>({});

  const selectedProduct = useMemo(
    () => products.find((item) => item.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  const quantity = useMemo(() => {
    const parsed = parseQuantity(quantityInput);
    const byUnit = !selectedProduct || selectedProduct.unit !== "kg";
    if (byUnit) {
      if (!Number.isFinite(parsed) || parsed < 1) return quantityInput.trim() ? 0 : 1;
      return Math.floor(parsed);
    }
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.round(parsed) / 1000;
  }, [quantityInput, selectedProduct]);

  const [searchTerm, setSearchTerm] = useState(productSearch);
  useEffect(() => {
    const handle = window.setTimeout(() => setSearchTerm(productSearch), 120);
    return () => window.clearTimeout(handle);
  }, [productSearch]);

  const productMatches = useMemo(
    () => searchProducts(products, searchTerm),
    [products, searchTerm],
  );
  const filteredProducts = productMatches.items;

  const lowStockPreview = useMemo(() => {
    const items: Array<{ id: string; name: string; code: string; unit: string; quantity: number }> = [];
    let total = 0;
    for (const item of products) {
      if (!isLowStock(item.stock)) continue;
      total += 1;
      if (items.length < 3) {
        items.push({
          id: item.id,
          name: item.name,
          code: item.code,
          unit: item.unit,
          quantity: item.stock,
        });
      }
    }
    return { items, total };
  }, [products]);

  const grossSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + lineGross(item), 0),
    [cart],
  );
  const itemsDiscount = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(0, item.discount), 0),
    [cart],
  );
  const itemsSurcharge = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(0, item.surcharge), 0),
    [cart],
  );
  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + lineAmount(item), 0),
    [cart],
  );
  const totalVolumes = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  const couponDiscount = useMemo(() => {
    if (!appliedCoupon || subtotal <= 0) return 0;
    const raw =
      appliedCoupon.kind === "percentual"
        ? (subtotal * appliedCoupon.amount) / 100
        : appliedCoupon.amount;
    return Math.min(subtotal, Math.max(0, Math.round(raw * 100) / 100));
  }, [appliedCoupon, subtotal]);
  const payable = Math.max(0, Math.round((subtotal - couponDiscount) * 100) / 100);
  const cashGivenValue = parseMoneyBr(cashGiven || "0");
  const changeValue = paymentType === "dinheiro" ? Math.max(0, cashGivenValue - payable) : 0;

  const activeProductName =
    cart.length > 0 ? cart[cart.length - 1].name : selectedProduct?.name ?? "";
  const activeProductCode =
    cart.length > 0 ? cart[cart.length - 1].code : selectedProduct?.code ?? "";

  const previewProduct = useMemo(() => {
    if (selectedProduct) return selectedProduct;
    const lastItem = cart[cart.length - 1];
    if (!lastItem) return null;
    return products.find((item) => item.id === lastItem.id) ?? null;
  }, [selectedProduct, products, cart]);

  const loadProducts = useCallback(async () => {
    const items = await productService.list();
    setProducts(
      items.map((item) => {
        const barcode = barcodeFromDescription(item.productDescription);
        return {
          id: item.id,
          name: item.productName,
          code: item.productCode,
          barcode,
          search: `${item.productName} ${item.productCode} ${barcode}`.toLowerCase(),
          unit: normalizeUnit(item.productUnit || item.productDescription),
          stock: parseQuantity(item.productQnt || "0"),
          salePrice: parseMoneyBr(item.productSalePrice || "0"),
          imageUrl: item.productImageUrl,
        };
      }),
    );
  }, [parseMoneyBr]);

  const loadCashStatus = useCallback(async () => {
    const status = await cashRegisterService.status();
    setCashStatus(status ?? null);
    return status ?? null;
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadProducts().catch(() => {
      Toast.error("Não foi possível carregar produtos da API no PDV.");
    });
  }, [loadProducts]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCashStatus().catch(() => {
      setCashStatus(null);
      Toast.error("Não foi possível validar a abertura de caixa.");
    });
  }, [loadCashStatus]);

  useEffect(() => {
    if (!cashStatus || cashStatus.canSell || dismissedCashPrompt.current) return;
    setAskCash(true);
  }, [cashStatus]);

  useEffect(() => {
    const refreshProducts = () => {
      void loadProducts().catch(() => undefined);
    };
    const refreshAll = () => {
      refreshProducts();
      void loadCashStatus().catch(() => undefined);
    };
    const onStorage = (event: StorageEvent) => {
      // Cadastro/estoque em outra aba (ex.: PDV standalone) atualiza a frente sem reabrir caixa.
      if (event.key === "horuspdv.stockTick") refreshProducts();
    };
    window.addEventListener(OUTBOX_SENT_EVENT, refreshAll);
    window.addEventListener("horuspdv-stock-change", refreshProducts);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(OUTBOX_SENT_EVENT, refreshAll);
      window.removeEventListener("horuspdv-stock-change", refreshProducts);
      window.removeEventListener("storage", onStorage);
    };
  }, [loadCashStatus, loadProducts]);

  useEffect(() => {
    companyService
      .get()
      .then((data) => {
        if (data) setCompany(data);
      })
      .catch(() => {
        // Não bloqueia a venda; só o cabeçalho/comprovante fica sem estabelecimento.
        Toast.warning("Estabelecimento indisponível neste login. A venda continua liberada.");
      });
  }, []);

  useEffect(() => {
    const companyId = getStoredAuthUser()?.companyId || "";
    if (!companyId) return;
    let active = true;
    ensureTerminalStation(companyId)
      .then((station) => {
        if (active && station.terminalCode) setTerminalCode(station.terminalCode);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const syncLocal = () => setScalePrefs(readScalePreferences());
    syncLocal();
    window.addEventListener("horuspdv-scale-preferences", syncLocal);
    let active = true;
    scaleService
      .getConfig()
      .then((config) => {
        if (!active || !config) return;
        setScalePrefs((current) => ({
          ...current,
          ...normalizeScaleEanConfig({
            enabled: config.enabled,
            prefix: config.prefix,
            pluDigits: config.pluDigits as 4 | 5 | 6,
            payloadDigits: config.payloadDigits as 5 | 6 | 7,
            payloadMode: config.payloadMode === "weight" ? "weight" : "value",
          }),
          departmentDefault: config.departmentDefault || current.departmentDefault,
          adapter:
            config.adapter === "mgv7" || config.adapter === "mgv-cloud" ? config.adapter : "file",
        }));
      })
      .catch(() => undefined);
    scaleService
      .listLinks()
      .then((links) => {
        if (!active) return;
        const map: Record<string, string[]> = {};
        for (const link of links.filter((item) => item.active)) {
          const plu = link.plu.replace(/\D/g, "").replace(/^0+/, "") || "0";
          map[plu] = [...(map[plu] || []), link.productCode];
        }
        setScalePluCodes(map);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      window.removeEventListener("horuspdv-scale-preferences", syncLocal);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      const storedReceipt = window.localStorage.getItem(LAST_RECEIPT_STORAGE_KEY);
      if (!storedReceipt) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastReceipt(JSON.parse(storedReceipt) as SaleReceipt);
    } catch {
      window.localStorage.removeItem(LAST_RECEIPT_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    const syncPrintPreviewPreference = () => setPrintPreviewEnabled(getPrintPreviewEnabled());
    const onCustomPreferenceChange = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      setPrintPreviewEnabled(typeof enabled === "boolean" ? enabled : getPrintPreviewEnabled());
    };

    window.addEventListener("focus", syncPrintPreviewPreference);
    window.addEventListener("storage", syncPrintPreviewPreference);
    window.addEventListener("horus-pdv-print-preview-change", onCustomPreferenceChange);

    return () => {
      window.removeEventListener("focus", syncPrintPreviewPreference);
      window.removeEventListener("storage", syncPrintPreviewPreference);
      window.removeEventListener("horus-pdv-print-preview-change", onCustomPreferenceChange);
    };
  }, []);

  useEffect(() => {
    if (filteredProducts.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHighlightedProductIndex(-1);
      return;
    }
    setHighlightedProductIndex((current) => {
      if (current < 0) return 0;
      if (current >= filteredProducts.length) return filteredProducts.length - 1;
      return current;
    });
  }, [filteredProducts]);

  const productPickerOpen = showProductOptions && productSearch.trim().length > 0;

  useEffect(() => {
    const term = productSearch.trim();
    if (!term || term === selectedProduct?.code) return;
    if (/^\d{3,}$/.test(term)) return;
    if (productMatches.total > DROPDOWN_LIMIT) {
      setShowProductOptions(true);
    }
  }, [productMatches.total, productSearch, selectedProduct?.code]);

  useEffect(() => {
    if (productPickerOpen && !productPickerWasOpen.current) {
      const input = productModalInputRef.current;
      input?.focus();
      const cursor = input?.value.length ?? 0;
      input?.setSelectionRange(cursor, cursor);
    }
    productPickerWasOpen.current = productPickerOpen;
  }, [productPickerOpen]);

  useEffect(() => {
    if (!productPickerOpen || highlightedProductIndex < 0) return;
    const list = productListRef.current;
    const option = list?.querySelector<HTMLElement>(`#pdv-product-option-${highlightedProductIndex}`);
    if (!list || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [highlightedProductIndex, productPickerOpen]);

  const selectProductOption = (product: Product) => {
    setSelectedProductId(product.id);
    setProductSearch(product.code);
    setShowProductOptions(false);
    setHighlightedProductIndex(0);
    setQuantityInput(product.unit === "kg" ? "" : "1");
    qtyInputRef.current?.focus();
  };

  const updateProductSearch = (value: string, keepPicker = false) => {
    setProductSearch(value);
    setSelectedProductId("");
    setShowProductOptions(keepPicker && value.trim().length > 0);
    setHighlightedProductIndex(0);
  };

  const closeProductPicker = () => {
    setShowProductOptions(false);
    productInputRef.current?.focus();
  };

  const confirmProductSearch = () => {
    const term = productSearch.trim();
    if (!term) return;
    // Etiqueta de balança: ir direto ao parser (PLU + valor), sem exigir match do EAN inteiro no cadastro.
    const scaleFromTerm = resolveScaleScanCode(term, scanRef.current.fieldBuffer);
    if (scaleFromTerm) {
      placeScannedProduct(scaleFromTerm);
      return;
    }
    const scanned = findScannedProduct(products, term);
    if (scanned === "ambiguous") {
      Toast.error("Mais de um produto usa esse código.");
      return;
    }
    if (scanned) {
      placeScannedProduct(term);
      return;
    }
    const liveMatches = searchProducts(products, term);
    if (liveMatches.total === 0) {
      Toast.error("Nenhum produto encontrado.");
      return;
    }
    if (liveMatches.total === 1) {
      selectProductOption(liveMatches.items[0]);
      return;
    }
    setShowProductOptions(true);
    setHighlightedProductIndex(0);
  };

  const handleProductSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const term = productSearch.trim();
      const scaleFromTerm = resolveScaleScanCode(term, scanRef.current.fieldBuffer);
      if (scaleFromTerm) {
        placeScannedProduct(scaleFromTerm);
        return;
      }
      const scanned = findScannedProduct(products, term);
      if (scanned && scanned !== "ambiguous") {
        placeScannedProduct(term);
        return;
      }
      if (showProductOptions) {
        const product = filteredProducts[highlightedProductIndex];
        if (product) selectProductOption(product);
        return;
      }
      confirmProductSearch();
      return;
    }

    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && productSearch.trim().length > 0 && filteredProducts.length > 0) {
      event.preventDefault();
      setHighlightedProductIndex((current) => {
        if (event.key === "ArrowDown") return current >= filteredProducts.length - 1 ? 0 : current + 1;
        return current <= 0 ? filteredProducts.length - 1 : current - 1;
      });
      return;
    }

    if (event.key === "Escape" && showProductOptions) {
      event.preventDefault();
      closeProductPicker();
    }
  };

  const addItem = useCallback(() => {
    const matchedFromSearch =
      selectedProduct ??
      filteredProducts.find(
        (item) =>
          item.name.toLowerCase() === productSearch.trim().toLowerCase() ||
          item.code.toLowerCase() === productSearch.trim().toLowerCase(),
      ) ??
      filteredProducts[0];

    if (!matchedFromSearch) {
      Toast.error("Selecione um produto.");
      return;
    }
    const lineUnit: MeasureUnit = matchedFromSearch.unit === "l" ? "un" : matchedFromSearch.unit;
    const movement = stockMovement(matchedFromSearch.unit, quantity);
    if (quantity <= 0 || movement <= 0) {
      Toast.error(missingMeasureMessage(lineUnit === "un" ? "un" : matchedFromSearch.unit));
      return;
    }
    const alreadyReserved = reservedStock(cart, matchedFromSearch.id);
    const tracksStock = matchedFromSearch.stock > 0;
    const remaining = matchedFromSearch.stock - alreadyReserved - movement;
    if (tracksStock && isLowStock(remaining)) {
      Toast.warning(
        `${matchedFromSearch.name} ficará com estoque baixo: ${formatMeasure(remaining, matchedFromSearch.unit)}.`,
      );
    }

    setCart((current) => {
      const existing = current.find((item) => item.id === matchedFromSearch.id && item.unit === lineUnit);
      if (!existing) {
        return [
          ...current,
          {
            id: matchedFromSearch.id,
            code: matchedFromSearch.code,
            name: matchedFromSearch.name,
            unit: lineUnit,
            quantity,
            stockQuantity: movement,
            deductMl: matchedFromSearch.unit === "l" ? ML_PER_LIQUID_UNIT : undefined,
            unitPrice: matchedFromSearch.salePrice,
            discount: 0,
            surcharge: 0,
          },
        ];
      }
      return current.map((item) =>
        item.id === matchedFromSearch.id && item.unit === lineUnit
          ? {
              ...item,
              quantity: item.quantity + quantity,
              stockQuantity: item.stockQuantity + movement,
            }
          : item,
      );
    });

    setSelectedProductId("");
    setProductSearch("");
    setShowProductOptions(false);
    setQuantityInput("1");
    productInputRef.current?.focus();
  }, [cart, filteredProducts, productSearch, quantity, selectedProduct]);

  const placeScannedProduct = (code: string) => {
    const scan = scanRef.current;
    // Etiqueta Prix (ex.: 2000002038276 → PLU 2, total R$ 38,27 → kg automático).
    // Bip da etiqueta sempre tenta o parser local (não depende de deploy da API).
    const eanConfig = normalizeScaleEanConfig({
      ...scalePrefs,
      enabled: true,
    });
    const scaleDigits = extractScaleLabelDigits(code);
    const maybeScaleLabel =
      scaleDigits.length === SCALE_EAN_LENGTH &&
      scaleDigits.startsWith(eanConfig.prefix || "2");
    if (maybeScaleLabel && looksLikeScaleEan(scaleDigits, eanConfig)) {
      const parsed = parseScaleEan13(scaleDigits, eanConfig);
      if (!parsed.ok) {
        setProductSearch(scan.searchBefore);
        setQuantityInput(scan.quantityBefore);
        setShowProductOptions(false);
        Toast.error(parsed.reason);
        return;
      }
      const linkedCodes = scalePluCodes[parsed.pluNormalized] || [];
      const scaleProduct = findProductByPlu(products, parsed.pluNormalized, linkedCodes);
      if (scaleProduct === "ambiguous") {
        setProductSearch(scan.searchBefore);
        setQuantityInput(scan.quantityBefore);
        setShowProductOptions(false);
        Toast.error(`Mais de um produto para o PLU ${parsed.pluNormalized}.`);
        return;
      }
      if (!scaleProduct) {
        setProductSearch(scan.searchBefore);
        setQuantityInput(scan.quantityBefore);
        setShowProductOptions(false);
        Toast.error(
          `PLU ${parsed.pluNormalized} sem produto no PDV. Cadastre o código ${parsed.plu} (ex.: Pão francês) ou vincule em Configurações → Balança.`,
        );
        return;
      }
      if (scaleProduct.unit !== "kg") {
        setProductSearch(scan.searchBefore);
        setQuantityInput(scan.quantityBefore);
        setShowProductOptions(false);
        Toast.error(`${scaleProduct.name} precisa estar em kg para etiqueta de balança.`);
        return;
      }
      const measured = quantityFromScaleLabel(parsed, scaleProduct.salePrice);
      if (measured.error || measured.quantityKg <= 0) {
        setProductSearch(scan.searchBefore);
        setQuantityInput(scan.quantityBefore);
        setShowProductOptions(false);
        Toast.error(measured.error || "Não foi possível calcular o peso da etiqueta.");
        return;
      }
      const amount = measured.quantityKg;
      const movement = stockMovement("kg", amount);
      const alreadyReserved = reservedStock(cart, scaleProduct.id);
      const tracksStock = scaleProduct.stock > 0;
      const remaining = scaleProduct.stock - alreadyReserved - movement;
      if (tracksStock && isLowStock(remaining)) {
        Toast.warning(
          `${scaleProduct.name} ficará com estoque baixo: ${formatMeasure(remaining, "kg")}.`,
        );
      }
      setCart((current) => {
        const existing = current.find((item) => item.id === scaleProduct.id && item.unit === "kg");
        if (!existing) {
          return [
            ...current,
            {
              id: scaleProduct.id,
              code: scaleProduct.code,
              name: scaleProduct.name,
              unit: "kg",
              quantity: amount,
              stockQuantity: movement,
              unitPrice: scaleProduct.salePrice,
              discount: 0,
              surcharge: 0,
            },
          ];
        }
        return current.map((item) =>
          item.id === scaleProduct.id && item.unit === "kg"
            ? {
                ...item,
                quantity: item.quantity + amount,
                stockQuantity: item.stockQuantity + movement,
              }
            : item,
        );
      });
      setSelectedProductId(scaleProduct.id);
      setProductSearch(scaleProduct.code);
      setShowProductOptions(false);
      setHighlightedProductIndex(0);
      setQuantityInput("1");
      Toast.success(
        `${scaleProduct.name}: ${formatMeasure(amount, "kg")} · R$ ${formatMoneyBr(amount * scaleProduct.salePrice)}`,
      );
      window.setTimeout(() => {
        const input = productInputRef.current;
        if (!input) return;
        input.focus();
        input.select();
      }, 0);
      return;
    }

    const found = findScannedProduct(products, code);
    if (found === "ambiguous") {
      setProductSearch(scan.searchBefore);
      setQuantityInput(scan.quantityBefore);
      setShowProductOptions(false);
      Toast.error("Mais de um produto usa esse código.");
      return;
    }
    if (!found) {
      setProductSearch(scan.searchBefore);
      setQuantityInput(scan.quantityBefore);
      setShowProductOptions(false);
      Toast.error("Nenhum produto com esse código.");
      return;
    }
    if (found.unit === "kg") {
      selectProductOption(found);
      return;
    }

    const amount = 1;
    const lineUnit: MeasureUnit = found.unit === "l" ? "un" : found.unit;
    const movement = stockMovement(found.unit, amount);
    const alreadyReserved = reservedStock(cart, found.id);
    const tracksStock = found.stock > 0;
    const remaining = found.stock - alreadyReserved - movement;
    if (tracksStock && isLowStock(remaining)) {
      Toast.warning(
        `${found.name} ficará com estoque baixo: ${formatMeasure(remaining, found.unit)}.`,
      );
    }

    setCart((current) => {
      const existing = current.find((item) => item.id === found.id && item.unit === lineUnit);
      if (!existing) {
        return [
          ...current,
          {
            id: found.id,
            code: found.code,
            name: found.name,
            unit: lineUnit,
            quantity: amount,
            stockQuantity: movement,
            deductMl: found.unit === "l" ? ML_PER_LIQUID_UNIT : undefined,
            unitPrice: found.salePrice,
            discount: 0,
            surcharge: 0,
          },
        ];
      }
      return current.map((item) =>
        item.id === found.id && item.unit === lineUnit
          ? {
              ...item,
              quantity: item.quantity + amount,
              stockQuantity: item.stockQuantity + movement,
            }
          : item,
      );
    });
    setSelectedProductId(found.id);
    setProductSearch(found.code);
    setShowProductOptions(false);
    setHighlightedProductIndex(0);
    setQuantityInput("1");
    window.setTimeout(() => {
      const input = productInputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, 0);
  };

  placeScannedProductRef.current = placeScannedProduct;
  productSearchRef.current = productSearch;

  const removeItem = (id: string) => {
    setCart((current) => current.filter((item) => item.id !== id));
  };

  const saveLastReceipt = (receipt: SaleReceipt) => {
    setLastReceipt(receipt);
    try {
      window.localStorage.setItem(LAST_RECEIPT_STORAGE_KEY, JSON.stringify(receipt));
    } catch {
      // Mantem apenas em memoria caso o navegador bloqueie o armazenamento local.
    }
  };

  const openSessionSalesPrint = () => {
    if (!cashStatus?.currentSession && !lastReceipt) {
      Toast.info("Abra o caixa ou finalize uma venda para reimprimir.");
      return;
    }
    setSessionSalesOpen(true);
  };

  const cancelSale = useCallback(async () => {
    if (cart.length === 0) return;
    const confirmed = await statusDialog.confirm("Cancelar venda atual?");
    if (!confirmed) return;
    setCart([]);
    setCpfNota("");
    setCashGiven("");
    setCheckoutOpen(false);
    setAppliedCoupon(null);
    setCouponInput("");
    Toast.info("Venda cancelada.");
  }, [cart.length, statusDialog]);

  const openPayment = useCallback(async () => {
    if (cart.length === 0) {
      Toast.error("Adicione ao menos um item.");
      return;
    }

    try {
      const latestCashStatus = await loadCashStatus();
      if (!latestCashStatus?.canSell) {
        Toast.error(
          latestCashStatus?.blockReason || "Abra o seu caixa antes de iniciar uma venda.",
        );
        return;
      }
    } catch {
      Toast.error("Não foi possível validar a abertura de caixa.");
      return;
    }

    setPaymentType("dinheiro");
    setCashGiven(formatMoneyBr(subtotal));
    setCheckoutOpen(true);
  }, [cart.length, formatMoneyBr, loadCashStatus, subtotal]);

  const focusProductSearch = useCallback(() => {
    productInputRef.current?.focus();
    productInputRef.current?.select();
  }, []);

  const focusQuantity = useCallback(() => {
    qtyInputRef.current?.focus();
    qtyInputRef.current?.select();
  }, []);

  const openLineAdjustment = useCallback((kind: "discount" | "surcharge") => {
    if (checkoutOpen || cart.length === 0) {
      Toast.info(cart.length === 0 ? "Adicione um item no cupom." : "Feche o pagamento para alterar o item.");
      return;
    }
    setAdjustmentInput("");
    setLineAdjustment(kind);
  }, [cart.length, checkoutOpen]);

  const applyLineAdjustment = useCallback(() => {
    if (!lineAdjustment) return;
    const last = cart[cart.length - 1];
    if (!last) return;
    const gross = lineGross(last);
    const amount = parseCouponAdjustment(adjustmentInput, gross);
    if (amount === null) {
      Toast.error("Informe um valor. Ex.: 2,00 ou 10%.");
      return;
    }
    if (lineAdjustment === "discount" && amount > gross) {
      Toast.error("O desconto não pode passar do valor do item.");
      return;
    }
    setCart((current) =>
      current.map((item, index) =>
        index === current.length - 1
          ? {
              ...item,
              discount: lineAdjustment === "discount" ? amount : item.discount,
              surcharge: lineAdjustment === "surcharge" ? amount : item.surcharge,
            }
          : item,
      ),
    );
    Toast.success(
      lineAdjustment === "discount"
        ? `Desconto de R$ ${formatMoneyBr(amount)} no item ${last.name}.`
        : `Acréscimo de R$ ${formatMoneyBr(amount)} no item ${last.name}.`,
    );
    setLineAdjustment(null);
    setAdjustmentInput("");
  }, [adjustmentInput, cart, formatMoneyBr, lineAdjustment]);

  const cancelLastItem = useCallback(() => {
    if (cart.length === 0) {
      Toast.info("Nenhum item para cancelar.");
      return;
    }
    const last = cart[cart.length - 1];
    setCart((current) => current.slice(0, -1));
    Toast.info(`Item cancelado: ${last.name}.`);
  }, [cart]);

  const applyCoupon = async () => {
    if (cart.length === 0) {
      Toast.error("Adicione um item antes de usar o cupom.");
      return;
    }
    setCouponChecking(true);
    try {
      const applied = await couponService.validate(couponInput, formatMoneyBr(subtotal));
      setAppliedCoupon({
        code: applied.code,
        kind: applied.kind,
        amount: parseMoneyBr(applied.amount),
        description: applied.description,
      });
      setCouponOpen(false);
      setCouponInput("");
      Toast.success(`Cupom ${applied.code} aplicado. Desconto de R$ ${applied.discount}.`);
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Cupom não encontrado.");
    } finally {
      setCouponChecking(false);
    }
  };

  const confirmPayment = async () => {
    if (paymentType === "dinheiro" && cashGivenValue < payable) {
      Toast.error("Valor recebido menor que total.");
      return;
    }

    try {
      const latestCashStatus = await loadCashStatus();
      if (!latestCashStatus?.canSell) {
        Toast.error(
          latestCashStatus?.blockReason || "Abra o seu caixa antes de confirmar a venda.",
        );
        return;
      }

      const storedPayment = paymentType === "credito" ? creditPaymentCode(creditInstallments) : paymentType;
      const result = await salesHistoryService.register({
        customerName: "Consumidor",
        customerCpf: cpfNota || "-",
        paymentType: storedPayment,
        totalAmount: formatMoneyBr(payable),
        subtotalAmount: formatMoneyBr(subtotal),
        couponCode: appliedCoupon?.code ?? "",
        operatorName,
        items: cart.map((item) => ({
          productCode: item.code,
          productName: item.name,
          quantity: item.stockQuantity,
        })),
      });
      if (result.savedOffline) {
        cart.forEach((item) => reduceCachedProductStock(item.code, item.stockQuantity));
        await recordOfflineSale({
          saleNumber: result.saleNumber,
          customerName: "Consumidor",
          customerCpf: cpfNota || "-",
          paymentType: storedPayment,
          totalAmount: formatMoneyBr(payable),
          operatorName,
          items: cart.map((item) => ({
            code: item.code,
            name: item.name,
            quantity: item.stockQuantity,
          })),
        });
      }
      const receipt: SaleReceipt = {
        saleNumber: result?.saleNumber || `PDV-${Date.now()}`,
        issuedAt: new Date().toISOString(),
        company: company
          ? {
              fantasyName: company.fantasyName,
              corporateName: company.corporateName,
              cnpj: company.cnpj,
              address: company.address,
              number: company.number,
              neighborhood: company.neighborhood,
              city: company.city,
              uf: company.uf,
              phone: company.phone,
              sacPhone: company.sacPhone,
            }
          : null,
        customerCpf: cpfNota || "-",
        paymentType: storedPayment,
        paymentLabel: formatPaymentLabel(storedPayment, payable),
        operatorName,
        subtotal: payable,
        couponCode: appliedCoupon?.code,
        couponDiscount: couponDiscount > 0 ? couponDiscount : undefined,
        cashGiven: paymentType === "dinheiro" ? cashGivenValue : payable,
        change: paymentType === "dinheiro" ? changeValue : 0,
        items: cart.map((item) => ({
          ...item,
          quantityLabel: lineMeasureLabel(item),
          total: lineAmount(item),
        })),
      };

      setCheckoutOpen(false);
      await loadProducts().catch(() => undefined);
      notifyStockChanged();
      saveLastReceipt(receipt);
      Toast.success(
        result.savedOffline
          ? `Venda ${receipt.saleNumber} guardada neste caixa. Vai para o servidor quando a internet voltar.`
          : `Pagamento confirmado. Venda ${receipt.saleNumber} registrada.`,
      );
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Erro ao registrar venda.");
      return;
    }

    setCart([]);
    setAppliedCoupon(null);
    setCouponInput("");
    setSelectedProductId("");
    setProductSearch("");
    setShowProductOptions(false);
    setQuantityInput("1");
    setPaymentType("dinheiro");
    setCreditInstallments(1);
    setCpfNota("");
    setCashGiven("");
    window.setTimeout(() => productInputRef.current?.focus(), 0);
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === "Shift") return;
      if (
        checkoutOpen ||
        couponOpen ||
        lineAdjustment ||
        receiptPreview ||
        sessionSalesOpen ||
        closeCashOpen
      ) {
        return;
      }

      const scan = scanRef.current;
      const now = performance.now();
      const key = event.key;
      const target = event.target;
      if (target === productModalInputRef.current) {
        scan.buffer = "";
        scan.armed = false;
        return;
      }
      // Produto OU peso: o bipe da etiqueta não pode virar gramas no PESO (G).
      const onProductOrQty =
        target === productInputRef.current || target === qtyInputRef.current;
      if (onProductOrQty) {
        if ((key === "Enter" || key === "Tab") && now < scan.ignoreEnterUntil) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (key === "Enter" || key === "Tab") {
          const scaleCode = resolveScaleScanCode(
            scan.fieldBuffer,
            productInputRef.current?.value || "",
            productSearchRef.current,
            qtyInputRef.current?.value || "",
          );
          const readyLen = fieldScanCommitLength(scan.fieldBuffer);
          const bufferReady = scan.fieldArmed && scan.fieldBuffer.length >= readyLen;
          if (scaleCode || bufferReady) {
            event.preventDefault();
            event.stopPropagation();
            const code = scaleCode || scan.fieldBuffer;
            scan.fieldBuffer = "";
            scan.fieldArmed = false;
            if (scan.fieldTimer) window.clearTimeout(scan.fieldTimer);
            scan.fieldTimer = 0;
            scan.ignoreEnterUntil = now + 400;
            placeScannedProductRef.current(code);
            return;
          }
          scan.fieldBuffer = "";
          scan.fieldArmed = false;
          // Peso: deixa o Enter normal (adicionar item). Produto: cai no onKeyDown do input.
          return;
        }
        if (key.length !== 1 || !/\d/.test(key)) {
          scan.fieldBuffer = "";
          scan.fieldArmed = false;
          if (scan.fieldTimer) window.clearTimeout(scan.fieldTimer);
          scan.fieldTimer = 0;
          return;
        }
        const buildingScale = scan.fieldBuffer.startsWith("2") || key === "2";
        const gapLimit = buildingScale || scan.fieldBuffer === "" ? SCALE_LABEL_GAP_MS : FIELD_SCAN_GAP_MS;
        const fieldGap = scan.fieldBuffer ? now - scan.fieldLastAt : gapLimit + 1;
        if (fieldGap > gapLimit) {
          scan.fieldBuffer = "";
          scan.fieldArmed = false;
          scan.fieldStartedAt = now;
        }
        scan.fieldBuffer += key;
        scan.fieldLastAt = now;
        const fieldSteps = scan.fieldBuffer.length - 1;
        if (fieldSteps >= 1 && (now - scan.fieldStartedAt) / fieldSteps <= SCALE_LABEL_GAP_MS) {
          scan.fieldArmed = true;
        }
        // Etiqueta 2… : captura no buffer e não deixa digitar no PESO/produto controlado.
        if (scan.fieldBuffer.startsWith("2") && scan.fieldBuffer.length >= 2) {
          event.preventDefault();
          event.stopPropagation();
          setProductSearch(scan.fieldBuffer);
          productSearchRef.current = scan.fieldBuffer;
          setSelectedProductId("");
          setShowProductOptions(false);
          if (target === qtyInputRef.current) {
            productInputRef.current?.focus();
          }
        }
        if (scan.fieldTimer) window.clearTimeout(scan.fieldTimer);
        scan.fieldTimer = 0;
        const readyLen = fieldScanCommitLength(scan.fieldBuffer);
        if (scan.fieldBuffer.startsWith("2") && scan.fieldBuffer.length >= readyLen) {
          scan.fieldTimer = window.setTimeout(() => {
            const current = scanRef.current;
            const code = resolveScaleScanCode(
              current.fieldBuffer,
              productInputRef.current?.value || "",
              productSearchRef.current,
            );
            if (!code && current.fieldBuffer.length < SCALE_EAN_LENGTH) return;
            const commit = code || current.fieldBuffer;
            current.fieldBuffer = "";
            current.fieldArmed = false;
            current.fieldTimer = 0;
            current.ignoreEnterUntil = performance.now() + 400;
            placeScannedProductRef.current(commit);
          }, FIELD_SCAN_IDLE_MS);
        }
        return;
      }

      if (key === "Enter" || key === "Tab") {
        const gaps = Math.max(scan.buffer.length - 1, 1);
        const fast = scan.armed && scan.buffer.length >= MIN_SCAN_LENGTH && (scan.lastAt - scan.startedAt) / gaps <= SCAN_GAP_MS;
        if (!fast) {
          scan.buffer = "";
          scan.armed = false;
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const code = scan.buffer;
        scan.buffer = "";
        scan.armed = false;
        placeScannedProductRef.current(code);
        return;
      }

      if (key.length !== 1) {
        scan.buffer = "";
        scan.armed = false;
        return;
      }

      const gap = scan.buffer ? now - scan.lastAt : SCAN_GAP_MS + 1;
      if (gap > SCAN_GAP_MS) {
        scan.buffer = "";
        scan.armed = false;
        scan.startedAt = now;
        scan.searchBefore = productSearch;
        scan.quantityBefore = quantityInput;
      }

      scan.buffer += key;
      scan.lastAt = now;
      const steps = scan.buffer.length - 1;
      if (steps >= 1 && (now - scan.startedAt) / steps <= SCAN_GAP_MS) {
        if (!scan.armed) {
          setProductSearch(scan.searchBefore);
          setQuantityInput(scan.quantityBefore);
          setShowProductOptions(false);
        }
        scan.armed = true;
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [checkoutOpen, couponOpen, lineAdjustment, productSearch, quantityInput, receiptPreview, sessionSalesOpen, closeCashOpen]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (couponOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          setCouponOpen(false);
        }
        return;
      }
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const isInput = target?.tagName === "INPUT";

      if (lineAdjustment) {
        if (event.key === "Escape") {
          event.preventDefault();
          setLineAdjustment(null);
        }
        if (event.key === "Enter") {
          event.preventDefault();
          applyLineAdjustment();
        }
        return;
      }
      if (event.key === "F1") {
        event.preventDefault();
        if (!checkoutOpen) focusProductSearch();
      }
      if (event.key === "F2") {
        event.preventDefault();
        openLineAdjustment("discount");
      }
      if (event.key === "F3") {
        event.preventDefault();
        openLineAdjustment("surcharge");
      }
      if (event.key === "F4") {
        event.preventDefault();
        if (!checkoutOpen) focusQuantity();
      }
      if (event.key === "F6") {
        event.preventDefault();
        if (!checkoutOpen && !lineAdjustment) setCouponOpen(true);
      }
      if (event.key === "F5") {
        event.preventDefault();
        if (!checkoutOpen) cancelLastItem();
      }
      if (event.key === "F8") {
        event.preventDefault();
        void cancelSale();
      }
      if (event.key === "F12") {
        event.preventDefault();
        if (!checkoutOpen) openPayment();
      }
      if (event.key === "Enter" && isInput && !checkoutOpen) {
        if (
          showProductOptions &&
          (target === productInputRef.current || target === productModalInputRef.current)
        ) {
          return;
        }
        if (target === productInputRef.current || target === qtyInputRef.current) {
          event.preventDefault();
          addItem();
        }
      }
      if (event.key === "Escape") {
        if (checkoutOpen) {
          event.preventDefault();
          setCheckoutOpen(false);
          return;
        }
        if (showProductOptions) {
          event.preventDefault();
          setShowProductOptions(false);
          productInputRef.current?.focus();
          return;
        }
        if (isInput) return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    addItem,
    applyLineAdjustment,
    cancelLastItem,
    cancelSale,
    checkoutOpen,
    couponOpen,
    focusProductSearch,
    focusQuantity,
    lineAdjustment,
    openLineAdjustment,
    openPayment,
    quantity,
    selectedProductId,
    cart.length,
    showProductOptions,
  ]);

  const { dateLabel, timeLabel } = formatDateTime(now);
  const cashCanSell = cashStatus?.canSell === true;
  const cashLabel = cashStatus
    ? cashCanSell
      ? `Seu caixa aberto por ${formatCashElapsed(cashStatus.currentSession?.elapsedMinutes)}`
      : cashStatus.blockReason || "Caixa fechado"
    : "Validando caixa...";

  return (
    <div className="h-[100dvh] overflow-y-auto bg-bg-primary p-1.5 md:overflow-hidden md:p-2">
      <div className="mx-auto flex min-h-full w-full max-w-[1600px] flex-col overflow-visible rounded-2xl border border-border-primary bg-bg-light shadow-md md:h-full md:overflow-hidden">
        <header className="relative border-b border-border-secondary bg-accent px-4 py-3 text-text-light">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <img src="/logo.png" alt="PDV-Pedimais" className="h-12 w-12 object-contain md:h-14 md:w-14" />
              <div>
              <h1 className="font-display text-2xl font-bold italic leading-none md:text-4xl">PDV-Pedimais</h1>
              <p className="text-sm italic leading-none md:text-lg">
                Frente de Caixa
                <AppVersionLabel className="ml-2 align-middle text-xs font-medium not-italic opacity-80" />
              </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <LowStockBell tone="accent" />
              <div className="text-right text-xs md:text-sm">
                <p className="capitalize">{dateLabel}</p>
                <p className="text-base font-semibold md:text-lg">{timeLabel}</p>
              </div>
            </div>
          </div>
        </header>
        {lowStockPreview.total > 0 && (
          <div className="px-3 pt-3">
            <LowStockBanner items={lowStockPreview.items} total={lowStockPreview.total} />
          </div>
        )}

        <main className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[260px_minmax(0,1fr)_210px]">
          <aside data-tour="venda-produtos" className="shrink-0 border-b border-border-primary bg-bg-gray-theme p-3.5 text-text-primary lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <label className="mb-2 block">
              <span className="mb-1 block text-xs font-semibold uppercase">Produto:</span>
              <div className="relative">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary"
                />
                <input
                  ref={productInputRef}
                  value={productSearch}
                  onChange={(event) => updateProductSearch(event.target.value)}
                  onKeyDown={handleProductSearchKeyDown}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData("text") || "";
                    const scaleCode = resolveScaleScanCode(pasted);
                    if (!scaleCode) return;
                    event.preventDefault();
                    placeScannedProduct(scaleCode);
                  }}
                  className="input-field h-10 w-full pl-9 text-sm"
                  autoComplete="off"
                />
                {productSearch.trim().length > 0 && !showProductOptions && productSearch.trim() !== selectedProduct?.code && (
                  <ul className="absolute left-0 right-0 top-full z-layer-popover mt-1 max-h-44 overflow-y-auto rounded-xl border border-border-secondary bg-bg-light text-text-primary shadow-lg">
                    {filteredProducts.length > 0 ? (
                      filteredProducts.slice(0, DROPDOWN_LIMIT).map((item, index) => (
                        <li key={item.id} className="border-b border-border-primary last:border-b-0">
                          <button
                            type="button"
                            className={`flex w-full items-center gap-2 px-3 py-2 text-left ${
                              highlightedProductIndex === index ? "bg-hover-light" : "hover:bg-hover-light"
                            }`}
                            onMouseEnter={() => setHighlightedProductIndex(index)}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              selectProductOption(item);
                            }}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold">{item.name}</span>
                              <span className="block text-[11px] text-text-secondary">
                                {item.code} · {unitLabel(item.unit)}
                              </span>
                            </span>
                            <span className="shrink-0 text-xs font-bold tabular-nums">
                              R$ {formatMoneyBr(item.salePrice)}
                            </span>
                          </button>
                        </li>
                      ))
                    ) : (
                      <li className="px-3 py-2 text-xs text-text-secondary">Nenhum produto encontrado.</li>
                    )}
                  </ul>
                )}
              </div>
            </label>

            <div className="mb-2">
              <span className="mb-1 block text-xs font-semibold uppercase">
                {quantityFieldLabel(selectedProduct?.unit || "un")}:
              </span>
              <input
                ref={qtyInputRef}
                value={quantityInput}
                inputMode="numeric"
                onFocus={(event) => event.target.select()}
                onChange={(event) =>
                  setQuantityInput(sanitizeMeasureInput(event.target.value, selectedProduct?.unit || "un"))
                }
                onBlur={() => {
                  if (selectedProduct?.unit !== "kg" && (!quantityInput || Number(quantityInput) < 1)) {
                    setQuantityInput("1");
                  }
                }}
                placeholder={selectedProduct?.unit === "kg" ? "500" : "1"}
                className="input-field h-10 w-full text-lg font-semibold"
              />
              {selectedProduct && isLowStock(selectedProduct.stock - reservedStock(cart, selectedProduct.id)) && (
                <p className="mt-1 text-[11px] font-semibold text-amber-800">
                  Estoque baixo: {formatMeasure(Math.max(0, selectedProduct.stock - reservedStock(cart, selectedProduct.id)), selectedProduct.unit)} restantes.
                </p>
              )}
              {selectedProduct?.unit === "l" && (
                <p className="mt-1 text-[11px] text-text-secondary">
                  {quantity} unidade{quantity > 1 ? "s" : ""} = {Math.round(quantity * ML_PER_LIQUID_UNIT).toLocaleString("pt-BR")} ml descontados do estoque.
                </p>
              )}
              {selectedProduct?.unit === "kg" && (
                <p className="mt-1 text-[11px] text-text-secondary">
                  {measureHint(selectedProduct.unit, quantity)}
                </p>
              )}
            </div>

            <label className="mb-2 block">
              <span className="mb-1 block text-xs font-semibold uppercase">
                {priceFieldLabel(selectedProduct?.unit || "un")}:
              </span>
              <input
                value={selectedProduct ? formatMoneyBr(selectedProduct.salePrice) : "0,00"}
                className="input-field h-10 w-full text-lg font-semibold"
                disabled
              />
            </label>

            <label className="mb-2 block">
              <span className="mb-1 block text-xs font-semibold uppercase">Preço total:</span>
              <input
                value={selectedProduct ? formatMoneyBr(selectedProduct.salePrice * quantity) : "0,00"}
                className="input-field h-10 w-full text-lg font-semibold"
                disabled
              />
            </label>

            <button
              type="button"
              onClick={addItem}
              className="btn-success h-10 w-full rounded-xl"
            >
              ADICIONAR ITEM (ENTER)
            </button>

            <div className="mt-2 border-t border-border-primary pt-2 text-sm">
              <p className="font-semibold">
                Total volumes:{" "}
                {Number.isInteger(totalVolumes)
                  ? String(totalVolumes).padStart(4, "0")
                  : totalVolumes.toLocaleString("pt-BR", {
                      minimumFractionDigits: 3,
                      maximumFractionDigits: 3,
                    })}
              </p>
            </div>

            <div className="mt-3 hidden rounded-xl border border-border-primary bg-bg-light p-3 sm:block">
              <div className="mx-auto flex h-28 w-full max-w-[220px] items-center justify-center overflow-hidden rounded-xl border-2 border-border-secondary bg-bg-primary text-text-tertiary">
                {previewProduct?.imageUrl ? (
                  <img
                    src={previewProduct.imageUrl}
                    alt={previewProduct.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-center">
                    <ImageIcon size={28} />
                    <span className="text-xs font-medium">Sem imagem</span>
                  </div>
                )}
              </div>
            </div>
          </aside>

          <section className="flex min-h-[55vh] flex-col bg-bg-light lg:min-h-0">
            <div className="grid grid-cols-1 gap-1 border-b border-border-primary bg-bg-gray-theme px-3 py-2 text-xs text-text-primary sm:grid-cols-[1fr_200px] sm:gap-0">
              <p>
                <span className="font-semibold">Empresa:</span>{" "}
                {company?.fantasyName || company?.corporateName || "—"}
              </p>
              <p className="sm:text-right">
                <span className="font-semibold">CNPJ:</span> {company?.cnpj || "-"}
              </p>
            </div>

            <div
              className={`border-b px-3 py-2 text-xs font-semibold ${
                cashCanSell
                  ? "border-success/20 bg-success/10 text-success"
                  : "border-primary/20 bg-primary/10 text-primary"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{cashLabel}</span>
                {!cashCanSell && cashStatus ? (
                  <button
                    type="button"
                    onClick={() => setAskCash(true)}
                    className="rounded-lg bg-primary px-3 py-1 text-xs font-bold text-white"
                  >
                    Abrir caixa
                  </button>
                ) : null}
                {cashCanSell ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (cart.length > 0) {
                        Toast.warning("Finalize ou cancele a venda atual antes de fechar o caixa.");
                        return;
                      }
                      setCloseCashOpen(true);
                    }}
                    className="rounded-lg border border-success/40 bg-bg-light px-3 py-1 text-xs font-bold text-success"
                  >
                    Fechar caixa
                  </button>
                ) : null}
              </div>
            </div>

            <div className="border-b border-border-primary px-3 py-3">
              <p className="text-xs font-semibold">Nome produto:</p>
              <h2 className="text-center font-display text-xl font-semibold leading-none tracking-tight text-text-primary md:text-3xl">
                {activeProductName || "AGUARDANDO PRODUTO"}
              </h2>
              {activeProductCode ? (
                <p className="mt-1 text-center text-sm font-semibold text-text-secondary">
                  Código {activeProductCode}
                </p>
              ) : null}
            </div>

            <div className="flex min-h-0 flex-1 flex-col px-3 py-3">
              <p className="mb-1 text-sm font-semibold">Lista de itens:</p>
              <div className="min-h-[180px] flex-1 overflow-auto rounded-xl border border-dashed border-border-secondary bg-bg-primary md:min-h-0">
                {cart.length === 0 ? (
                  <div className="px-2 py-6 text-center text-sm text-text-secondary">
                    Nenhum item no cupom.
                  </div>
                ) : (
                  <>
                    <div className="space-y-2 p-2 md:hidden">
                      {cart.map((item, index) => {
                        const total = lineAmount(item);
                        return (
                          <article
                            key={item.id}
                            className="rounded-xl border border-border-primary bg-bg-light p-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-text-secondary">
                                  Item #{index + 1} • {item.code}
                                </p>
                                <p className="truncate text-sm font-semibold text-text-primary">
                                  {item.name}
                                </p>
                                {(item.discount > 0 || item.surcharge > 0) && (
                                  <p className="text-[11px] text-text-secondary">
                                    {item.discount > 0 ? `Desconto ${formatMoneyBr(item.discount)}` : ""}
                                    {item.discount > 0 && item.surcharge > 0 ? " · " : ""}
                                    {item.surcharge > 0 ? `Acréscimo ${formatMoneyBr(item.surcharge)}` : ""}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => removeItem(item.id)}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-white"
                                aria-label={`Remover ${item.name}`}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <p className="text-text-secondary">Qtd</p>
                                <p className="font-semibold text-text-primary">{lineMeasureLabel(item)}</p>
                              </div>
                              <div>
                                <p className="text-text-secondary">Vl. Unit</p>
                                <p className="font-semibold text-text-primary">
                                  {formatMoneyBr(item.unitPrice)}
                                </p>
                              </div>
                              <div>
                                <p className="text-text-secondary">Vl. Total</p>
                                <p className="font-semibold text-text-primary">
                                  {formatMoneyBr(total)}
                                </p>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>

                    <table className="hidden min-w-[720px] w-full text-sm leading-[1.25] md:table md:text-base">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-gray-theme text-[11px] uppercase text-text-secondary md:text-xs">
                          <th className="w-12 px-2 py-1 text-center">#</th>
                          <th className="w-28 px-2 py-1 text-left">Código</th>
                          <th className="px-2 py-1 text-left">Produto</th>
                          <th className="w-16 px-2 py-1 text-center">Qtd</th>
                          <th className="w-32 px-2 py-1 text-right">Vl. Unit</th>
                          <th className="w-32 px-2 py-1 text-right">Vl. Total</th>
                          <th className="w-12 px-1 py-1 text-center"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {cart.map((item, index) => {
                          const total = lineAmount(item);
                          return (
                            <tr key={item.id} className="border-b border-border-primary">
                              <td className="w-12 px-2 py-1 text-center">{index + 1}</td>
                              <td className="w-28 px-2 py-1">{item.code}</td>
                              <td className="px-2 py-1">
                                {item.name}
                                {(item.discount > 0 || item.surcharge > 0) && (
                                  <span className="mt-0.5 block text-[11px] text-text-secondary">
                                    {item.discount > 0 ? `Desconto ${formatMoneyBr(item.discount)}` : ""}
                                    {item.discount > 0 && item.surcharge > 0 ? " · " : ""}
                                    {item.surcharge > 0 ? `Acréscimo ${formatMoneyBr(item.surcharge)}` : ""}
                                  </span>
                                )}
                              </td>
                              <td className="w-16 px-2 py-1 text-center">{lineMeasureLabel(item)}</td>
                              <td className="w-32 px-2 py-1 text-right">{formatMoneyBr(item.unitPrice)}</td>
                              <td className="w-32 px-2 py-1 text-right">{formatMoneyBr(total)}</td>
                              <td className="w-12 px-1 py-1 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeItem(item.id)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-sm bg-primary text-white"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </div>

            <div data-tour="venda-pagamento" className="md:sticky md:bottom-0 md:z-10 md:shadow-[0_-8px_18px_rgba(15,23,42,0.08)]">
              <div className="border-t border-border-primary bg-bg-gray-theme px-3 py-1.5 text-sm text-text-primary">00 - Ajuda</div>

              <div className="grid grid-cols-[1fr_160px] border-t border-border-primary md:grid-cols-[1fr_220px]">
                <div className="bg-bg-gray-theme px-3 py-2 text-right text-sm font-semibold uppercase text-text-primary">
                  SUB TOTAL:
                </div>
                <div className="bg-bg-gray-theme px-3 py-2 text-right font-display text-2xl font-bold text-text-primary">
                  R$ {formatMoneyBr(grossSubtotal)}
                </div>
                {itemsDiscount > 0 ? (
                  <>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-sm font-semibold uppercase text-text-primary">
                      DESCONTO:
                    </div>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-lg font-bold text-success">
                      - R$ {formatMoneyBr(itemsDiscount)}
                    </div>
                  </>
                ) : null}
                {itemsSurcharge > 0 ? (
                  <>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-sm font-semibold uppercase text-text-primary">
                      ACRÉSCIMO:
                    </div>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-lg font-bold text-primary">
                      + R$ {formatMoneyBr(itemsSurcharge)}
                    </div>
                  </>
                ) : null}
                {appliedCoupon && couponDiscount > 0 ? (
                  <>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-sm font-semibold uppercase text-text-primary">
                      CUPOM {appliedCoupon.code}:
                    </div>
                    <div className="bg-bg-gray-theme px-3 py-1 text-right text-lg font-bold text-success">
                      - R$ {formatMoneyBr(couponDiscount)}
                    </div>
                  </>
                ) : null}
                <div className="bg-bg-gray-theme px-3 py-2 text-right text-sm font-semibold uppercase text-text-primary">
                  A PAGAR:
                </div>
                <div className="bg-accent px-3 py-2 text-right font-display text-3xl font-bold text-text-light md:text-4xl">
                  R$ {formatMoneyBr(payable)}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 border-t border-border-primary px-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
                <button
                  type="button"
                  onClick={cancelSale}
                  className="btn-cancel h-11 w-full rounded-xl"
                >
                  ✖ CANCELAR (F8)
                </button>
                <button
                  type="button"
                  onClick={() => setCouponOpen(true)}
                  className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-border-secondary px-4 py-2 text-sm font-semibold text-text-secondary transition hover:bg-hover-light hover:text-text-primary"
                >
                  CUPOM (F6)
                </button>
                <button
                  type="button"
                  onClick={openSessionSalesPrint}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border-secondary px-4 py-2 text-sm font-semibold text-text-secondary transition hover:bg-hover-light hover:text-text-primary"
                >
                  <Printer size={16} />
                  Imprimir venda
                </button>
                <button
                  type="button"
                  onClick={openPayment}
                  className="btn-success h-11 w-full rounded-xl disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={!cashCanSell}
                >
                  PAGAMENTO (F12)
                </button>
              </div>

              <footer className="space-y-0.5 border-t border-border-primary bg-bg-primary px-3 py-2 text-[11px] text-text-secondary sm:grid sm:grid-cols-3 sm:items-center sm:space-y-0 sm:text-xs">
                <p>Usuário: {operatorName}</p>
                <p className="sm:text-center">
                  Estabelecimento:{" "}
                  {company?.fantasyName || company?.corporateName || "—"}
                </p>
                <p className="sm:text-right">
                  Prévia impressão: {printPreviewEnabled ? "Sim" : "Não"} • Caixa:{" "}
                  {cashCanSell
                    ? `${cashStatus?.currentSession?.terminalCode || terminalCode || "PDV"} aberto`
                    : "bloqueado"}
                </p>
              </footer>
            </div>
          </section>

          <aside data-tour="venda-funcoes" className="hidden border-border-primary bg-bg-gray-theme p-3 text-text-primary lg:block lg:overflow-y-auto lg:border-l">
            <h2 className="mb-2 text-sm font-semibold text-accent">Funções</h2>
            <ul className="space-y-1">
              {[
                { key: "F2", label: "Desconto no item", run: () => openLineAdjustment("discount") },
                { key: "F3", label: "Acréscimo no item", run: () => openLineAdjustment("surcharge") },
                { key: "F5", label: "Cancelar item", run: cancelLastItem },
                { key: "F6", label: "Cupom", run: () => setCouponOpen(true) },
                { key: "F8", label: "Cancelar cupom", run: () => void cancelSale() },
                { key: "F12", label: "Totalizar cupom", run: () => void openPayment() },
                {
                  key: "CX",
                  label: "Fechar caixa",
                  run: () => {
                    if (!cashCanSell) {
                      Toast.info("Não há caixa aberto para fechar.");
                      return;
                    }
                    if (cart.length > 0) {
                      Toast.warning("Finalize ou cancele a venda atual antes de fechar o caixa.");
                      return;
                    }
                    setCloseCashOpen(true);
                  },
                },
              ].map((shortcut) => (
                <li key={shortcut.key}>
                  <button
                    type="button"
                    onClick={shortcut.run}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs transition hover:bg-accent/10"
                  >
                    <span className="inline-flex min-w-10 justify-center rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-text-light">
                      {shortcut.key}
                    </span>
                    <span className="font-medium">{shortcut.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </main>
      </div>

      {productPickerOpen && (
        <div
          className="fixed inset-0 z-layer-modal flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeProductPicker();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Produtos encontrados"
            className="flex max-h-[min(640px,85vh)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border-primary bg-bg-light text-text-primary shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border-primary px-4 py-3">
              <div>
                <h2 className="text-lg font-semibold">Escolha o produto</h2>
                <p className="text-xs text-text-secondary">
                  {productMatches.total > filteredProducts.length
                    ? `${filteredProducts.length} de ${productMatches.total} produtos para `
                    : productMatches.total === 1
                      ? "1 produto para "
                      : `${productMatches.total} produtos para `}
                  “{productSearch.trim()}”
                </p>
              </div>
              <button
                type="button"
                onClick={closeProductPicker}
                className="rounded-lg p-1 text-text-secondary hover:bg-hover-light"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <div className="border-b border-border-primary px-4 py-3">
              <div className="relative">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary"
                />
                <input
                  ref={productModalInputRef}
                  value={productSearch}
                  onChange={(event) => updateProductSearch(event.target.value, true)}
                  onKeyDown={handleProductSearchKeyDown}
                  className="input-field h-10 w-full pl-9 text-sm"
                  autoComplete="off"
                />
              </div>
            </div>
            <ul ref={productListRef} className="relative min-h-0 flex-1 overflow-y-auto">
              {filteredProducts.length > 0 ? (
                filteredProducts.map((item, index) => (
                  <li key={item.id} id={`pdv-product-option-${index}`} className="border-b border-border-primary last:border-b-0">
                    <button
                      type="button"
                      className={`flex w-full items-center gap-4 px-4 py-3 text-left ${
                        highlightedProductIndex === index ? "bg-hover-light" : "hover:bg-hover-light"
                      }`}
                      onMouseEnter={() => setHighlightedProductIndex(index)}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        selectProductOption(item);
                      }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{item.name}</span>
                        <span className="block text-[11px] text-text-secondary">
                          {item.code} · {unitLabel(item.unit)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-base font-bold tabular-nums">
                        R$ {formatMoneyBr(item.salePrice)}
                      </span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-4 py-6 text-center text-sm text-text-secondary">Nenhum produto encontrado.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {couponOpen && (
        <div className="fixed inset-0 z-layer-modal flex items-center justify-center bg-black/45 p-4">
          <form
            className="w-full max-w-sm rounded-2xl border border-border-primary bg-bg-light p-4 text-text-primary"
            onSubmit={(event) => {
              event.preventDefault();
              void applyCoupon();
            }}
          >
            <h2 className="text-lg font-semibold">Cupom</h2>
            <p className="mt-1 text-sm text-text-secondary">
              Digite o código cadastrado pelo administrador.
            </p>
            <input
              autoFocus
              value={couponInput}
              onChange={(event) => setCouponInput(event.target.value.toUpperCase())}
              placeholder="PAO10"
              className="input-field mt-3 w-full uppercase"
            />
            {appliedCoupon ? (
              <button
                type="button"
                className="mt-3 text-sm font-semibold text-rose-700"
                onClick={() => {
                  setAppliedCoupon(null);
                  setCouponOpen(false);
                  Toast.info("Cupom removido.");
                }}
              >
                Remover {appliedCoupon.code}
              </button>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setCouponOpen(false)} className="btn-cancel">
                Cancelar
              </button>
              <button type="submit" className="btn-success" disabled={couponChecking}>
                {couponChecking ? "Conferindo" : "OK"}
              </button>
            </div>
          </form>
        </div>
      )}

      {lineAdjustment && (
        <div className="fixed inset-0 z-layer-modal flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border-primary bg-bg-light p-4 text-text-primary">
            <h2 className="text-lg font-semibold">
              {lineAdjustment === "discount" ? "Desconto no item" : "Acréscimo no item"}
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Vale para {cart[cart.length - 1]?.name || "o último item"}. Use reais ou porcentagem.
            </p>
            <input
              autoFocus
              value={adjustmentInput}
              onChange={(event) => setAdjustmentInput(event.target.value)}
              placeholder="2,00 ou 10%"
              className="input-field mt-3 w-full"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setLineAdjustment(null)} className="btn-cancel">
                Cancelar
              </button>
              <button type="button" onClick={applyLineAdjustment} className="btn-success">
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}

      {checkoutOpen && (
        <div className="fixed inset-0 z-layer-modal flex items-end bg-black/45 md:items-center md:justify-center">
          <div className="w-full rounded-t-2xl border border-border-primary bg-bg-light p-4 md:max-w-xl md:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-primary">Pagamento</h2>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-primary text-text-secondary"
              >
                <X size={14} />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-sm text-text-secondary">CPF na nota (opcional)</span>
                <input
                  value={cpfNota}
                  onChange={(event) => setCpfNota(event.target.value)}
                  className="input-field w-full"
                  placeholder="Somente se cliente pedir"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm text-text-secondary">Forma de pagamento</span>
                <select
                  value={paymentType}
                  onChange={(event) => setPaymentType(event.target.value as PaymentType)}
                  className="input-field w-full"
                >
                  {PAYMENT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              {paymentType === "credito" && (
                <label className="block">
                  <span className="mb-1.5 block text-sm text-text-secondary">Parcelas</span>
                  <select
                    value={creditInstallments}
                    onChange={(event) => setCreditInstallments(Number(event.target.value))}
                    className="input-field w-full"
                  >
                    {Array.from({ length: 12 }, (_, index) => index + 1).map((times) => (
                      <option key={times} value={times}>
                        {times}x
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {paymentType === "dinheiro" && (
                <label className="block">
                  <span className="mb-1.5 block text-sm text-text-secondary">Valor recebido</span>
                  <input
                    value={cashGiven}
                    inputMode="decimal"
                    onChange={(event) => setCashGiven(maskMoneyBr(event.target.value))}
                    className="input-field w-full"
                    placeholder="0,00"
                  />
                </label>
              )}

              <div className="rounded-xl border border-border-primary bg-bg-primary p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-text-secondary">Subtotal</span>
                  <span className="font-semibold text-text-primary">R$ {formatMoneyBr(grossSubtotal)}</span>
                </div>
                {itemsDiscount > 0 ? (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-text-secondary">Desconto</span>
                    <span className="font-semibold text-success">- R$ {formatMoneyBr(itemsDiscount)}</span>
                  </div>
                ) : null}
                {itemsSurcharge > 0 ? (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-text-secondary">Acréscimo</span>
                    <span className="font-semibold text-primary">+ R$ {formatMoneyBr(itemsSurcharge)}</span>
                  </div>
                ) : null}
                {appliedCoupon && couponDiscount > 0 ? (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-text-secondary">Cupom {appliedCoupon.code}</span>
                    <span className="font-semibold text-success">- R$ {formatMoneyBr(couponDiscount)}</span>
                  </div>
                ) : null}
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-text-secondary">Total</span>
                  <span className="font-semibold text-text-primary">R$ {formatMoneyBr(payable)}</span>
                </div>
                {paymentType === "dinheiro" && (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-text-secondary">Troco</span>
                    <span className="font-semibold text-success">R$ {formatMoneyBr(changeValue)}</span>
                  </div>
                )}
                {paymentType === "credito" && (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-text-secondary">Parcelas</span>
                    <span className="font-semibold text-text-primary">
                      {installmentPhrase(creditInstallments, payable)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setCheckoutOpen(false)} className="btn-cancel">
                Voltar
              </button>
              <button type="button" onClick={confirmPayment} className="btn-success">
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {askCash && cashStatus && !cashStatus.canSell ? (
        <OpenCashForSaleDialog
          status={cashStatus}
          onClose={() => {
            dismissedCashPrompt.current = true;
            setAskCash(false);
          }}
          onOpened={(status) => {
            dismissedCashPrompt.current = true;
            setAskCash(false);
            setCashStatus(status);
          }}
        />
      ) : null}

      {closeCashOpen && cashStatus?.currentSession ? (
        <CloseCashForSaleDialog
          status={cashStatus}
          onCancel={() => setCloseCashOpen(false)}
          onClosed={(status) => {
            setCloseCashOpen(false);
            setCashStatus(status);
            dismissedCashPrompt.current = false;
            setAskCash(true);
          }}
        />
      ) : null}

      {sessionSalesOpen ? (
        <SessionSalesPrintModal
          open={sessionSalesOpen}
          session={cashStatus?.currentSession}
          company={
            company
              ? {
                  fantasyName: company.fantasyName,
                  corporateName: company.corporateName,
                  cnpj: company.cnpj,
                  address: company.address,
                  number: company.number,
                  neighborhood: company.neighborhood,
                  city: company.city,
                  uf: company.uf,
                  phone: company.phone,
                  sacPhone: company.sacPhone,
                }
              : null
          }
          formatMoney={formatMoneyBr}
          fallbackReceipt={lastReceipt}
          onClose={() => setSessionSalesOpen(false)}
          onSelectReceipt={(receipt) => {
            setSessionSalesOpen(false);
            setReceiptPreview(receipt);
          }}
        />
      ) : null}

      {receiptPreview ? (
        <ReceiptPreviewModal
          receipt={receiptPreview}
          formatMoney={formatMoneyBr}
          onClose={() => setReceiptPreview(null)}
        />
      ) : null}

      {statusDialog.Dialog}
    </div>
  );
}
