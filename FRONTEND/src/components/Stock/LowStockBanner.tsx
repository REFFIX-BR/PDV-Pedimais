import { TriangleAlert } from "lucide-react";
import { formatStockQuantity, LOW_STOCK_LIMIT, type LowStockItem } from "@/domain/stock/lowStock";

type LowStockBannerProps = {
  items: LowStockItem[];
  total?: number;
  onOpen?: () => void;
};

export default function LowStockBanner({ items, total, onOpen }: LowStockBannerProps) {
  const count = total ?? items.length;
  if (count === 0) return null;
  const preview = items
    .slice(0, 3)
    .map((item) => `${item.name} (${formatStockQuantity(item.quantity, item.unit)})`)
    .join(", ");
  const extra = count > 3 ? ` e mais ${count - 3}` : "";

  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert size={18} className="mt-0.5 shrink-0" />
        <p className="text-sm">
          <span className="font-semibold">Estoque baixo. </span>
          {count === 1 ? "1 produto" : `${count} produtos`} com {LOW_STOCK_LIMIT} ou menos: {preview}
          {extra}.
        </p>
      </div>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="shrink-0 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950"
        >
          Ver produtos
        </button>
      )}
    </div>
  );
}
