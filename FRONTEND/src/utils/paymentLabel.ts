const PAYMENT_LABELS: Record<string, string> = {
  dinheiro: "Dinheiro",
  pix: "PIX",
  debito: "Cartão Débito",
  credito: "Cartão Crédito",
};

export function paymentBase(value: string) {
  const text = value.trim().toLowerCase();
  if (/^credito(?:\s+\d+x)?$/.test(text)) return "credito";
  return text;
}

export function creditInstallmentCount(value: string) {
  const match = /^credito(?:\s+(\d+)x)?$/i.exec(value.trim());
  if (!match) return null;
  const times = Number(match[1] || "1");
  if (!Number.isFinite(times) || times < 1) return 1;
  return Math.min(12, Math.floor(times));
}

export function creditPaymentCode(times: number) {
  const safe = Math.min(12, Math.max(1, Math.floor(times)));
  return `credito ${safe}x`;
}

export function installmentPhrase(times: number, total: number) {
  const safe = Math.min(12, Math.max(1, Math.floor(times)));
  const each = Math.round((total / safe) * 100) / 100;
  const amount = each.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${safe}x de R$ ${amount}`;
}

export function formatPaymentLabel(value: string, total?: number) {
  const times = creditInstallmentCount(value);
  if (times !== null) {
    if (!total || total <= 0) return `Cartão Crédito ${times}x`;
    return `Cartão Crédito ${installmentPhrase(times, total)}`;
  }

  const base = paymentBase(value);
  return PAYMENT_LABELS[base] || value || "-";
}
