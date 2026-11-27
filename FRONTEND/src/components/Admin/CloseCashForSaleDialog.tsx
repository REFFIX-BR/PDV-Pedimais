/**
 * Arquivo: src/components/Admin/CloseCashForSaleDialog.tsx
 * Objetivo: fecha o caixa aberto direto pela frente de vendas.
 * Entradas esperadas: status do caixa e callback com o status após o fechamento.
 */
import { useState } from "react";
import { Toast } from "@/hooks/Dialog";
import {
  cashRegisterService,
  type CashRegisterStatusDto,
} from "@/services/api/cashRegisterService";
import { maskMoneyBr } from "@/utils/inputMasks";

type CloseCashForSaleDialogProps = {
  status: CashRegisterStatusDto;
  onCancel: () => void;
  onClosed: (status: CashRegisterStatusDto) => void;
};

export default function CloseCashForSaleDialog({
  status,
  onCancel,
  onClosed,
}: CloseCashForSaleDialogProps) {
  const session = status.currentSession;
  const [amount, setAmount] = useState(
    session?.expectedCash || session?.openingAmount || "0,00",
  );
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      const next = await cashRegisterService.close(amount || "0,00", note.trim());
      if (!next || next.canSell) {
        Toast.error("O caixa não foi fechado. Tente de novo.");
        return;
      }
      Toast.success("Caixa fechado. Vendas bloqueadas até nova abertura.");
      onClosed(next);
    } catch (error) {
      Toast.error(error instanceof Error ? error.message : "Não foi possível fechar o caixa.");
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
        <h2 className="text-xl font-bold text-text-primary">Fechar o caixa</h2>
        <p className="mt-2 text-sm text-text-secondary">
          Confira o dinheiro na gaveta e informe o valor de fechamento.
          {session?.terminalCode ? ` Terminal ${session.terminalCode}.` : ""}
        </p>

        <div className="mt-4 rounded-xl border border-border-primary bg-bg-primary px-3 py-2 text-sm text-text-secondary">
          Dinheiro esperado:{" "}
          <span className="font-semibold text-text-primary">
            R$ {session?.expectedCash || session?.openingAmount || "0,00"}
          </span>
        </div>

        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm text-text-secondary">Valor de fechamento</span>
          <input
            value={amount}
            inputMode="numeric"
            onChange={(event) => setAmount(maskMoneyBr(event.target.value))}
            className="input-field w-full"
            placeholder="0,00"
            autoFocus
          />
        </label>

        <label className="mt-3 block">
          <span className="mb-1.5 block text-sm text-text-secondary">Observação (opcional)</span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="input-field min-h-20 w-full resize-y"
            placeholder="Diferença, conferência ou observação"
          />
        </label>

        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onCancel} className="btn-cancel flex-1" disabled={saving}>
            Voltar
          </button>
          <button type="submit" className="btn-primary flex-1" disabled={saving}>
            {saving ? "Fechando..." : "Fechar caixa"}
          </button>
        </div>
      </form>
    </div>
  );
}
