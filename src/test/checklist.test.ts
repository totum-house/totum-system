import { describe, expect, it } from "vitest";
import { mapChecklistRows, planChecklistSync } from "@/lib/checklist";

// B-050: checklist adicionado em tarefa existente sumia ao recarregar.
describe("checklist de tarefa existente", () => {
  const TASK = "task-1";
  const ORG = "org-1";

  it("item novo marcado como feito é gravado e volta igual ao reabrir", () => {
    // Tarefa existente sem checklist no banco; usuário adiciona "Arte pronta" e marca como feito.
    const items = [{ id: "c1", text: "Arte pronta", completed: true }];
    const { removed, rows } = planChecklistSync(TASK, [], items, ORG);

    expect(removed).toEqual([]);
    expect(rows).toEqual([
      { id: "c1", task_id: TASK, text: "Arte pronta", completed: true, sort_order: 0, organization_id: ORG },
    ]);

    // "Recarregar e reabrir": o que o banco devolve é mapeado de volta para a tarefa.
    expect(mapChecklistRows(rows)).toEqual(items);
  });

  it("item removido no diálogo é apagado do banco; os demais são mantidos na ordem", () => {
    const items = [
      { id: "c3", text: "Revisão", completed: false },
      { id: "c1", text: "Arte pronta", completed: true },
    ];
    const { removed, rows } = planChecklistSync(TASK, ["c1", "c2", "c3"], items, ORG);
    expect(removed).toEqual(["c2"]);
    expect(rows.map((r) => [r.id, r.sort_order])).toEqual([["c3", 0], ["c1", 1]]);
    expect(mapChecklistRows([...rows].reverse())).toEqual(items);
  });

  it("sem organização não envia organization_id", () => {
    const { rows } = planChecklistSync(TASK, [], [{ id: "c1", text: "x", completed: false }], null);
    expect(rows[0]).not.toHaveProperty("organization_id");
  });
});
