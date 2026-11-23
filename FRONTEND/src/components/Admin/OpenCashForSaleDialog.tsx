/**
 * Arquivo: src/components/Admin/OpenCashForSaleDialog.tsx
 * Objetivo: pede o valor da gaveta e abre o caixa antes da frente de caixa.
 * Entradas esperadas: recebe o status atual do caixa e devolve o status depois da abertura.
 */
import { useState } from "react";
import { Toast } from "@/hooks/Dialog";
import {
  cashRegisterService,
  type CashRegisterStatusDto,
} from "@/services/api/cashRegisterService";
import { maskMoneyBr } from "@/utils/inputMasks";

type OpenCashForSaleDialogProps = {
  status: CashRegisterStatusDto;
  onClose: () => void;
  onOpened: (status: CashRegisterStatusDto) => void;
};

export default function OpenCashForSaleDialog({
  status,
  onClose,
  onOpened,
}: OpenCashForSaleDialogProps) {
  const [needsClose, setNeedsClose] = useState(Boolean(status.currentSession));
  const [closingAmount, setClosingAmount] = useState(
    status.currentSession?.expectedCash || status.currentSession?.openingAmount || "0,00",
  );
  const [openingAmount, setOpeningAmount] = useState("0,00");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      if (needsClose) {
        await cashRegisterService.close(
          closingAmount || "0,00",
          "Fechamento para abrir o caixa do dia.",
        );
        setNeedsClose(false);
      }

      const next = await cashRegisterService.open(openingAmount || "0,00");
      if (!next?.canSell) {
        Toast.error(next?.blockReason || "O caixa não liberou a venda.");
        return;
      }
      onOpened(next);
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Não foi possível abrir o caixa.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-layer-dialog flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <form
        className="w-full max-w-md rounded-2xl bg-bg-light p-6 shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) void submit();
        }}
      >
        <h2 className="text-xl font-bold text-text-primary">Abrir o caixa</h2>
        <p className="mt-2 text-sm text-text-secondary">
          {needsClose
            ? status.blockReason || "Feche o caixa anterior e informe o valor para abrir o de hoje."
            : "Informe o valor que está na gaveta. A frente de caixa abre em seguida."}
        </p>

        {needsClose ? (
          <label className="mt-4 block">
            <span className="mb-1.5 block text-sm text-text-secondary">Valor contado na gaveta</span>
            <input
              value={closingAmount}
              inputMode="numeric"
              onChange={(event) => setClosingAmount(maskMoneyBr(event.target.value))}
              className="input-field w-full"
              placeholder="0,00"
              autoFocus
            />
          </label>
        ) : null}

        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm text-text-secondary">
            {needsClose ? "Valor inicial de hoje" : "Valor inicial"}
          </span>
          <input
            value={openingAmount}
            inputMode="numeric"
            onChange={(event) => setOpeningAmount(maskMoneyBr(event.target.value))}
            className="input-field w-full"
            placeholder="0,00"
            autoFocus={!needsClose}
          />
        </label>

        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="btn-cancel flex-1" disabled={saving}>
            Agora não
          </button>
          <button type="submit" className="btn-success flex-1" disabled={saving}>
            {saving ? "Abrindo..." : needsClose ? "Fechar e vender" : "Abrir e vender"}
          </button>
        </div>
      </form>
    </div>
  );
}
