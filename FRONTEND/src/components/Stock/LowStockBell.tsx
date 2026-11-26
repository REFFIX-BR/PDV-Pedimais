import { useEffect, useRef, useState } from "react";
import { Bell, TriangleAlert } from "lucide-react";
import {
  formatStockQuantity,
  LOW_STOCK_LIMIT,
  stockStatusLabel,
} from "@/domain/stock/lowStock";
import { useLowStock } from "./useLowStock";

type LowStockBellProps = {
  tone?: "light" | "accent";
  placement?: "below" | "beside";
};

export default function LowStockBell({ tone = "light", placement = "below" }: LowStockBellProps) {
  const { items, total, rawTotal, dismissed, dismissAll } = useLowStock();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hidden = Math.max(0, total - items.length);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleDismiss = () => {
    dismissAll();
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={
          total === 0
            ? "Notificações de estoque"
            : `${total} ${total === 1 ? "notificação" : "notificações"} de estoque baixo`
        }
        title="Estoque baixo"
        className={`relative inline-flex h-10 w-10 items-center justify-center rounded-lg border shadow-sm transition ${
          tone === "accent"
            ? "border-white/30 bg-white/15 text-text-light hover:bg-white/25"
            : "border-border-primary bg-bg-light text-text-primary hover:bg-accent/10"
        }`}
      >
        <Bell size={16} />
        {total > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-4 text-white">
            {total > 9 ? "9+" : total}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`absolute z-layer-popover w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-border-primary bg-bg-light text-text-primary shadow-lg ${
            placement === "beside" ? "left-full top-0 ml-2" : "right-0 mt-2"
          }`}
        >
          <div className="flex items-start justify-between gap-2 border-b border-border-primary px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Notificações</p>
              <p className="text-[11px] text-text-secondary">
                {total === 0
                  ? dismissed && rawTotal > 0
                    ? "Todas marcadas como lidas"
                    : `Estoque de ${LOW_STOCK_LIMIT} ou menos`
                  : `${total} produto${total === 1 ? "" : "s"} com estoque de ${LOW_STOCK_LIMIT} ou menos`}
              </p>
            </div>
            {total > 0 && (
              <button
                type="button"
                onClick={handleDismiss}
                className="shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10"
              >
                Ler todas
              </button>
            )}
          </div>
          {total === 0 ? (
            <p className="px-3 py-4 text-sm text-text-secondary">
              {dismissed && rawTotal > 0
                ? `${rawTotal} produto${rawTotal === 1 ? "" : "s"} com estoque baixo ficam só no Estoque até a situação mudar.`
                : "Nenhum produto com estoque baixo."}
            </p>
          ) : (
            <>
              <ul className="max-h-72 overflow-y-auto">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start gap-2 border-b border-border-primary px-3 py-2 last:border-b-0"
                  >
                    <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber-700" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{item.name}</p>
                      <p className="text-[11px] text-text-secondary">
                        {item.code} · {stockStatusLabel(item.quantity)} ·{" "}
                        {formatStockQuantity(item.quantity, item.unit)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              {hidden > 0 && (
                <p className="border-t border-border-primary bg-bg-primary px-3 py-2 text-[11px] text-text-secondary">
                  Mostrando {items.length} de {total}. Abra Estoque para a lista completa.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
