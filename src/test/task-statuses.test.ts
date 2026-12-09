import { describe, expect, it } from "vitest";
import { makeStatusKey, mergeStatusRows } from "@/lib/taskStatuses";
import { resolveStatusMeta } from "@/components/tasks/taskData";

describe("status personalizados de tarefas", () => {
  it("sem linhas no banco, devolve os 4 status padrão na ordem original", () => {
    expect(mergeStatusRows([]).map((s) => s.key)).toEqual(["pendente", "em_andamento", "pausado", "concluido"]);
  });

  it("aplica override de nome/cor nos padrão e insere personalizado na posição", () => {
    const merged = mergeStatusRows([
      { key: "pendente", label: "A fazer", color: "#e00000", position: 0, is_system: true },
      { key: "revisao_ab12c", label: "Em revisão", color: "#8b5cf6", position: 2, is_system: false },
    ]);
    expect(merged.map((s) => s.key)).toEqual(["pendente", "em_andamento", "pausado", "revisao_ab12c", "concluido"]);
    expect(merged[0]).toMatchObject({ label: "A fazer", color: "#e00000", isSystem: true });
    expect(merged.find((s) => s.key === "revisao_ab12c")).toMatchObject({ label: "Em revisão", isSystem: false });
  });

  it("respeita a ordem salva quando todas as colunas têm posição", () => {
    const merged = mergeStatusRows([
      { key: "concluido", label: "Concluído", color: null, position: 0, is_system: true },
      { key: "pendente", label: "Pendente", color: null, position: 1, is_system: true },
      { key: "em_andamento", label: "Em andamento", color: null, position: 2, is_system: true },
      { key: "pausado", label: "Pausado", color: null, position: 3, is_system: true },
    ]);
    expect(merged.map((s) => s.key)).toEqual(["concluido", "pendente", "em_andamento", "pausado"]);
    // cor nula no banco cai para a cor padrão
    expect(merged[0].color).toBe("#10b981");
  });

  it("ignora linha 'arquivado' (não é coluna do Kanban)", () => {
    const merged = mergeStatusRows([{ key: "arquivado", label: "X", color: null, position: 0, is_system: false }]);
    expect(merged.some((s) => s.key === "arquivado")).toBe(false);
  });

  it("gera chave válida para o CHECK do banco (^[a-z0-9_]{1,40}$)", () => {
    for (const label of ["Em revisão", "Aguardando aprovação do cliente final!!!", "🚀", "  ", "Ação/Já"]) {
      expect(makeStatusKey(label)).toMatch(/^[a-z0-9_]{1,40}$/);
    }
    expect(makeStatusKey("Em revisão")).toMatch(/^em_revisao_[a-z0-9]{5}$/);
  });

  it("resolve rótulo de arquivado e de chave desconhecida sem quebrar", () => {
    expect(resolveStatusMeta([], "arquivado").label).toBe("Arquivada");
    expect(resolveStatusMeta([], "status_removido").label).toBe("status_removido");
  });
});
