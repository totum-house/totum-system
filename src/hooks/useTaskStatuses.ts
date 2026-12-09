import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDemo } from "@/contexts/DemoContext";
import { useTenant } from "@/contexts/TenantContext";
import { TaskStatusDef, defaultStatusDefs, resolveStatusMeta } from "@/components/tasks/taskData";
import { TaskStatusRow, makeStatusKey, mergeStatusRows } from "@/lib/taskStatuses";

function toRow(def: TaskStatusDef, organizationId: string) {
  return {
    organization_id: organizationId,
    key: def.key,
    label: def.label.trim(),
    color: def.color,
    position: def.position,
    is_system: def.isSystem,
  };
}

/**
 * Colunas (status) do Kanban de tarefas da organização atual.
 * Só admin, diretor e master gerenciam (canManage), regra que o banco
 * também impõe via RLS (can_manage_task_statuses).
 */
export function useTaskStatuses() {
  const { user } = useAuth();
  const { isDemoMode } = useDemo();
  const { tenant } = useTenant();
  const queryClient = useQueryClient();
  const organizationId = tenant?.organization_id ?? null;
  const queryKey = useMemo(() => ["task_statuses", isDemoMode ? "demo" : organizationId], [isDemoMode, organizationId]);

  const { data: statuses = defaultStatusDefs, isLoading } = useQuery({
    queryKey,
    queryFn: async (): Promise<TaskStatusDef[]> => {
      if (isDemoMode || !organizationId) return defaultStatusDefs;
      // Filtro explícito por organização além da RLS: o usuário master
      // enxerga linhas de todos os tenants.
      const { data, error } = await supabase
        .from("task_statuses")
        .select("key, label, color, position, is_system")
        .eq("organization_id", organizationId);
      if (error) throw error;
      return mergeStatusRows((data || []) as TaskStatusRow[]);
    },
    enabled: isDemoMode || !!user?.id,
    staleTime: 60_000,
  });

  const { data: canManageConfirmed = false } = useQuery({
    queryKey: ["can_manage_task_statuses", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("can_manage_task_statuses");
      if (error) throw error;
      return data === true;
    },
    enabled: !isDemoMode && !!user?.id,
    staleTime: 60_000,
    retry: 1,
  });

  const canManage = isDemoMode || (canManageConfirmed && !!organizationId);

  /** Grava a lista inteira (posições normalizadas 0..n-1) e atualiza o cache. */
  const persist = useCallback(
    async (next: TaskStatusDef[]) => {
      const normalized = next.map((s, index) => ({ ...s, position: index }));
      if (!isDemoMode) {
        if (!organizationId) throw new Error("Organização não identificada.");
        const { error } = await supabase
          .from("task_statuses")
          .upsert(normalized.map((s) => toRow(s, organizationId)), { onConflict: "organization_id,key" });
        if (error) throw error;
      }
      queryClient.setQueryData(queryKey, normalized);
    },
    [isDemoMode, organizationId, queryClient, queryKey],
  );

  const createStatus = useCallback(
    async (label: string, color: string) => {
      const def: TaskStatusDef = {
        key: makeStatusKey(label),
        label: label.trim(),
        color,
        position: statuses.length,
        isSystem: false,
      };
      await persist([...statuses, def]);
      return def;
    },
    [persist, statuses],
  );

  const updateStatus = useCallback(
    async (key: string, changes: Pick<TaskStatusDef, "label" | "color">) => {
      await persist(statuses.map((s) => (s.key === key ? { ...s, label: changes.label.trim(), color: changes.color } : s)));
    },
    [persist, statuses],
  );

  const moveStatus = useCallback(
    async (key: string, direction: -1 | 1) => {
      const index = statuses.findIndex((s) => s.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= statuses.length) return;
      const next = [...statuses];
      [next[index], next[target]] = [next[target], next[index]];
      await persist(next);
    },
    [persist, statuses],
  );

  /**
   * Exclui um status personalizado. Se houver tarefas nele, move todas para
   * `moveTasksTo` antes (o banco recusa excluir status em uso).
   */
  const deleteStatus = useCallback(
    async (key: string, moveTasksTo?: string) => {
      const def = statuses.find((s) => s.key === key);
      if (!def || def.isSystem) throw new Error("Status padrão não pode ser excluído.");
      if (!isDemoMode) {
        if (!organizationId) throw new Error("Organização não identificada.");
        if (moveTasksTo) {
          const { error: moveError } = await supabase
            .from("tasks")
            .update({ status: moveTasksTo })
            .eq("organization_id", organizationId)
            .eq("status", key);
          if (moveError) throw moveError;
        }
        const { error } = await supabase
          .from("task_statuses")
          .delete()
          .eq("organization_id", organizationId)
          .eq("key", key);
        if (error) throw error;
      }
      queryClient.setQueryData(
        queryKey,
        statuses.filter((s) => s.key !== key).map((s, index) => ({ ...s, position: index })),
      );
    },
    [isDemoMode, organizationId, queryClient, queryKey, statuses],
  );

  const getStatusMeta = useCallback((key: string) => resolveStatusMeta(statuses, key), [statuses]);

  return {
    statuses,
    loading: isLoading,
    canManage,
    getStatusMeta,
    createStatus,
    updateStatus,
    moveStatus,
    deleteStatus,
  };
}
