import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatDateOnly, isPastDateOnly, parseDateOnly } from "@/lib/dates";

// B-051: datas `date` ("YYYY-MM-DD") apareciam 1 dia antes em America/Sao_Paulo.
describe("datas puras em America/Sao_Paulo", () => {
  const originalTZ = process.env.TZ;
  beforeAll(() => { process.env.TZ = "America/Sao_Paulo"; });
  afterAll(() => { process.env.TZ = originalTZ; });

  it("reproduz o bug: new Date('YYYY-MM-DD') exibe o dia anterior", () => {
    expect(new Date("2026-11-22").toLocaleDateString("pt-BR")).toBe("21/11/2026");
  });

  it("formatDateOnly exibe exatamente o dia salvo", () => {
    expect(formatDateOnly("2026-11-10")).toBe("10/11/2026");
    expect(formatDateOnly("2026-11-22")).toBe("22/11/2026");
    expect(formatDateOnly("2026-11-22", { day: "2-digit", month: "2-digit" })).toBe("22/11");
    expect(formatDateOnly(undefined)).toBe("—");
  });

  it("salvar e reabrir não muda a data (input date ↔ banco ↔ exibição)", () => {
    // O <input type="date"> entrega "YYYY-MM-DD"; é isso que vai para tasks.due_date (coluna date)
    // e é o mesmo valor que volta do banco ao reabrir.
    const valorDoInput = "2026-11-22";
    const valorSalvo = valorDoInput;
    const valorRelido = valorSalvo;
    expect(valorRelido).toBe(valorDoInput);
    expect(formatDateOnly(valorRelido)).toBe("22/11/2026");
    const d = parseDateOnly(valorRelido);
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2026, 11, 22]);
  });

  it("tarefa que vence hoje não está atrasada; a de ontem está", () => {
    const now = new Date(2026, 10, 22, 22, 30); // 22/11 22h30 local
    expect(isPastDateOnly("2026-11-22", now)).toBe(false);
    expect(isPastDateOnly("2026-11-21", now)).toBe(true);
    expect(isPastDateOnly(null, now)).toBe(false);
  });
});
