// Datas puras ("YYYY-MM-DD", colunas `date` do Postgres) — B-051.
//
// `new Date("2026-11-22")` é interpretado como meia-noite UTC; exibido em
// America/Sao_Paulo (UTC-3) vira 21/11. Aqui a string é lida como data LOCAL,
// sem fuso, para que exibição e comparação batam com o valor salvo.

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Converte "YYYY-MM-DD" em Date à meia-noite local; outros formatos caem no parser padrão. */
export function parseDateOnly(value: string): Date {
  const m = DATE_ONLY_RE.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(value);
}

/** Formata uma data pura em pt-BR (padrão dd/mm/aaaa) sem deslocamento de fuso. */
export function formatDateOnly(
  value: string | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  fallback = "—",
): string {
  if (!value) return fallback;
  return parseDateOnly(value).toLocaleDateString("pt-BR", options);
}

/** true se a data pura já passou (antes de hoje). Vencendo hoje não está atrasada. */
export function isPastDateOnly(value: string | null | undefined, now: Date = new Date()): boolean {
  if (!value) return false;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return parseDateOnly(value) < today;
}
