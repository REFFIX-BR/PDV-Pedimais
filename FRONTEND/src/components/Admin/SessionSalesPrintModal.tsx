/**
 * Arquivo: src/components/Admin/SessionSalesPrintModal.tsx
 * Objetivo: lista as vendas do caixa aberto para o operador escolher qual comprovante reimprimir.
 * Entradas esperadas: sessão atual do caixa, dados da empresa e callback para abrir a prévia de impressão.
 */
import { Printer, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ReceiptCompany, SaleReceipt } from "@/components/Admin/ReceiptPreviewModal";
import type { CashRegisterSessionDto } from "@/services/api/cashRegisterService";
import { salesHistoryService, type SaleHistoryDto } from "@/services/api/salesHistoryService";
import { formatBrazilDateTime, parseServerInstant } from "@/utils/brazilTime";
import { formatPaymentLabel } from "@/utils/paymentLabel";
import { parseMoneyBr } from "@/utils/inputMasks";
import { getStoredAuthUser } from "@/utils/authStorage";

export type SessionSaleGroup = {
  saleNumber: string;
  saleDate: string;
  paymentType: string;
  totalAmount: string;
  operatorName: string;
  customerCpf: string;
  items: SaleHistoryDto[];
};

type SessionSalesPrintModalProps = {
  open: boolean;
  session: CashRegisterSessionDto | null | undefined;
  company: ReceiptCompany;
  formatMoney: (value: number) => string;
  fallbackReceipt?: SaleReceipt | null;
  onClose: () => void;
  onSelectReceipt: (receipt: SaleReceipt) => void;
};

function toCompanyReceipt(company: ReceiptCompany): ReceiptCompany {
  if (!company) return null;
  return {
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
  };
}

function groupSales(rows: SaleHistoryDto[]): SessionSaleGroup[] {
  const map = new Map<string, SessionSaleGroup>();
  for (const row of rows) {
    const current = map.get(row.saleNumber);
    if (current) {
      current.items.push(row);
      continue;
    }
    map.set(row.saleNumber, {
      saleNumber: row.saleNumber,
      saleDate: row.saleDate,
      paymentType: row.paymentType || "-",
      totalAmount: row.totalAmount || "0,00",
      operatorName: row.operatorName || "-",
      customerCpf: row.customerCpf || "-",
      items: [row],
    });
  }
  return [...map.values()].sort((left, right) => {
    const leftAt = parseServerInstant(left.saleDate)?.getTime() ?? 0;
    const rightAt = parseServerInstant(right.saleDate)?.getTime() ?? 0;
    return rightAt - leftAt;
  });
}

function isSaleInSession(row: SaleHistoryDto, session: CashRegisterSessionDto) {
  const saleAt = parseServerInstant(row.saleDate);
  const openedAt = parseServerInstant(session.openedAt);
  if (!saleAt || !openedAt) return false;
  if (saleAt.getTime() < openedAt.getTime()) return false;
  if (session.closedAt) {
    const closedAt = parseServerInstant(session.closedAt);
    if (closedAt && saleAt.getTime() > closedAt.getTime()) return false;
  }
  const operator = (session.operatorName || "").trim().toLowerCase();
  if (!operator) return true;
  return (row.operatorName || "").trim().toLowerCase() === operator;
}

function receiptFromGroup(
  group: SessionSaleGroup,
  company: ReceiptCompany,
  printedAt?: string,
): SaleReceipt {
  const items = group.items.map((row, index) => {
    const unitPrice = parseMoneyBr(row.unitPrice || "0,00");
    const itemTotal = parseMoneyBr(row.itemTotal || "0,00") || unitPrice * row.quantity;
    return {
      id: `${row.saleNumber}-${row.productCode}-${index}`,
      code: row.productCode,
      name: row.productName,
      quantity: row.quantity,
      unitPrice,
      total: itemTotal,
    };
  });
  const itemsSubtotal = items.reduce((sum, item) => sum + item.total, 0);
  const receiptTotal = parseMoneyBr(group.totalAmount || "0,00") || itemsSubtotal;
  const paymentType = group.paymentType || "-";
  const storedUser = getStoredAuthUser();

  return {
    saleNumber: group.saleNumber,
    issuedAt: group.saleDate,
    printedAt,
    company: toCompanyReceipt(company),
    customerCpf: group.customerCpf || "-",
    paymentType,
    paymentLabel: formatPaymentLabel(paymentType, receiptTotal),
    operatorName: group.operatorName || storedUser?.name || "Operador",
    subtotal: receiptTotal,
    cashGiven: paymentType === "dinheiro" ? receiptTotal : 0,
    change: 0,
    items,
  };
}

export default function SessionSalesPrintModal({
  open,
  session,
  company,
  formatMoney,
  fallbackReceipt,
  onClose,
  onSelectReceipt,
}: SessionSalesPrintModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sales, setSales] = useState<SessionSaleGroup[]>([]);
  const [printingSale, setPrintingSale] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError("");
    salesHistoryService
      .list()
      .then((rows) => {
        if (!active) return;
        const filtered = session ? rows.filter((row) => isSaleInSession(row, session)) : rows;
        let groups = groupSales(filtered);
        if (
          groups.length === 0 &&
          fallbackReceipt &&
          (!session ||
            fallbackReceipt.operatorName.trim().toLowerCase() ===
              (session.operatorName || "").trim().toLowerCase())
        ) {
          const money = (value: number) =>
            value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          groups = [
            {
              saleNumber: fallbackReceipt.saleNumber,
              saleDate: fallbackReceipt.issuedAt,
              paymentType: fallbackReceipt.paymentType,
              totalAmount: money(fallbackReceipt.subtotal),
              operatorName: fallbackReceipt.operatorName,
              customerCpf: fallbackReceipt.customerCpf,
              items: fallbackReceipt.items.map((item) => ({
                saleNumber: fallbackReceipt.saleNumber,
                customerName: "Consumidor",
                customerCpf: fallbackReceipt.customerCpf,
                paymentType: fallbackReceipt.paymentType,
                totalAmount: money(fallbackReceipt.subtotal),
                operatorName: fallbackReceipt.operatorName,
                productCode: item.code,
                productName: item.name,
                quantity: item.quantity,
                unitPrice: money(item.unitPrice),
                itemTotal: money(item.total),
                saleDate: fallbackReceipt.issuedAt,
              })),
            },
          ];
        }
        setSales(groups);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Não foi possível carregar as vendas do caixa.");
        setSales([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, session, fallbackReceipt]);

  const totals = useMemo(() => {
    const amount = sales.reduce((sum, sale) => sum + parseMoneyBr(sale.totalAmount || "0,00"), 0);
    return { count: sales.length, amount };
  }, [sales]);

  if (!open) return null;

  const handlePrint = async (group: SessionSaleGroup) => {
    setPrintingSale(group.saleNumber);
    try {
      const result = await salesHistoryService.print(group.saleNumber);
      const rows =
        result?.rows && result.rows.length > 0
          ? result.rows
          : group.items;
      const receipt = receiptFromGroup(
        {
          ...group,
          items: rows,
        },
        company,
        result?.printedAt,
      );
      onSelectReceipt(receipt);
    } catch {
      onSelectReceipt(receiptFromGroup(group, company));
    } finally {
      setPrintingSale(null);
    }
  };

  return (
    <div className="fixed inset-0 z-layer-dialog flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-bg-light shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-border-primary px-5 py-4">
          <div>
            <h2 className="text-xl font-bold text-text-primary">Vendas deste caixa</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {session
                ? `Operador ${session.operatorName} · aberto em ${formatBrazilDateTime(session.openedAt, true)}`
                : "Escolha a venda para imprimir o comprovante."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-text-secondary hover:bg-accent/10"
            aria-label="Fechar lista de vendas"
          >
            <X size={18} />
          </button>
        </div>

        <div className="border-b border-border-primary bg-bg-primary px-5 py-2 text-sm text-text-secondary">
          {loading
            ? "Carregando vendas..."
            : `${totals.count} venda${totals.count === 1 ? "" : "s"} · total R$ ${formatMoney(totals.amount)}`}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          {!loading && !error && sales.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda registrada neste caixa ainda.</p>
          ) : null}
          <ul className="space-y-3">
            {sales.map((sale) => {
              const total = parseMoneyBr(sale.totalAmount || "0,00");
              return (
                <li
                  key={sale.saleNumber}
                  className="rounded-xl border border-border-primary bg-bg-primary p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-text-primary">
                        Venda {sale.saleNumber}
                      </p>
                      <p className="mt-1 text-xs text-text-secondary">
                        {formatBrazilDateTime(sale.saleDate, true)} ·{" "}
                        {formatPaymentLabel(sale.paymentType, total)} ·{" "}
                        {sale.items.length} item{sale.items.length === 1 ? "" : "s"}
                      </p>
                      {sale.customerCpf && sale.customerCpf !== "-" ? (
                        <p className="mt-1 text-xs text-text-secondary">CPF {sale.customerCpf}</p>
                      ) : null}
                    </div>
                    <div className="text-right">
                      <p className="font-display text-xl font-bold text-text-primary">
                        R$ {formatMoney(total)}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handlePrint(sale)}
                        disabled={printingSale === sale.saleNumber}
                        className="btn-primary mt-2 inline-flex items-center gap-2 px-3 py-1.5 text-sm"
                      >
                        <Printer size={14} />
                        {printingSale === sale.saleNumber ? "Abrindo..." : "Imprimir"}
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 overflow-x-auto rounded-lg border border-border-primary">
                    <table className="w-full min-w-[420px] text-left text-xs">
                      <thead className="bg-bg-light text-text-secondary">
                        <tr>
                          <th className="px-3 py-2 font-medium">Produto</th>
                          <th className="px-3 py-2 font-medium">Qtd</th>
                          <th className="px-3 py-2 font-medium">Unit.</th>
                          <th className="px-3 py-2 font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sale.items.map((item, index) => (
                          <tr key={`${sale.saleNumber}-${item.productCode}-${index}`} className="border-t border-border-primary">
                            <td className="px-3 py-2">
                              <div className="font-medium text-text-primary">{item.productName}</div>
                              <div className="text-text-secondary">{item.productCode}</div>
                            </td>
                            <td className="px-3 py-2 text-text-primary">{item.quantity}</td>
                            <td className="px-3 py-2 text-text-primary">
                              R$ {item.unitPrice || "0,00"}
                            </td>
                            <td className="px-3 py-2 text-text-primary">
                              R$ {item.itemTotal || "0,00"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex justify-end border-t border-border-primary px-5 py-3">
          <button type="button" onClick={onClose} className="btn-cancel px-4 py-2">
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
