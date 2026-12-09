import { TaskStatusDef, defaultStatusDefs } from "@/components/tasks/taskData";

export interface TaskStatusRow {
  key: string;
  label: string;
  color: string | null;
  position: number;
  is_system: boolean;
}

/**
 * Junta os 4 status padrão com as linhas da organização (overrides de
 * label/cor/posição dos padrão + status personalizados) e ordena por posição.
 */
export function mergeStatusRows(rows: TaskStatusRow[]): TaskStatusDef[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const merged: TaskStatusDef[] = defaultStatusDefs.map((def) => {
    const row = byKey.get(def.key);
    return row
      ? { ...def, label: row.label, color: row.color || def.color, position: row.position }
      : def;
  });
  rows
    .filter((r) => !r.is_system && r.key !== "arquivado")
    .forEach((r) => {
      merged.push({ key: r.key, label: r.label, color: r.color || "#9ca3af", position: r.position, isSystem: false });
    });
  // Empate de posição (ex.: padrão sem override + personalizado novo): padrão primeiro.
  return merged.sort((a, b) => a.position - b.position || Number(b.isSystem) - Number(a.isSystem));
}

/** Gera a chave imutável de um status personalizado a partir do nome. */
export function makeStatusKey(label: string): string {
  const slug = label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30) || "status";
  const suffix = Math.random().toString(36).slice(2, 7).padEnd(5, "0");
  return `${slug}_${suffix}`;
}
