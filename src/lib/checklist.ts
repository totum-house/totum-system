// Sincronização do checklist de uma tarefa com totum_system.task_checklist_items (B-050).

export interface ChecklistItemInput {
  id: string;
  text: string;
  completed: boolean;
}

export interface ChecklistRow {
  id: string;
  task_id: string;
  text: string;
  completed: boolean;
  sort_order: number;
  organization_id?: string;
}

/** Calcula o que gravar: ids a remover (saíram da lista) e linhas para upsert (na ordem atual). */
export function planChecklistSync(
  taskId: string,
  existingIds: string[],
  items: ChecklistItemInput[],
  organizationId?: string | null,
): { removed: string[]; rows: ChecklistRow[] } {
  const keep = new Set(items.map((i) => i.id));
  const removed = existingIds.filter((id) => !keep.has(id));
  const rows = items.map((i, idx) => ({
    id: i.id,
    task_id: taskId,
    text: i.text,
    completed: i.completed,
    sort_order: idx,
    ...(organizationId ? { organization_id: organizationId } : {}),
  }));
  return { removed, rows };
}

/** Converte as linhas do banco de volta para o checklist da tarefa, respeitando sort_order. */
export function mapChecklistRows(
  rows: Array<{ id: string; text: string; completed: boolean; sort_order?: number | null }>,
): ChecklistItemInput[] {
  return [...rows]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((c) => ({ id: c.id, text: c.text, completed: c.completed }));
}
