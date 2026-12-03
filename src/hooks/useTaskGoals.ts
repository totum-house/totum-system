import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { attachOrganizationId } from "@/lib/tenant";
import type { TablesInsert } from "@/integrations/supabase/types";

export interface TaskGoal {
  id: string;
  title: string;
  description: string | null;
  target_count: number;
  current_count: number;
  goal_type: string;
  period: string;
  start_date: string;
  end_date: string | null;
  status: string;
  responsible_id: string | null;
  client_id: string | null;
  // Resolvido a partir de task_goal_co_responsibles — além do responsável
  // principal (responsible_id), as tarefas desses usuários também contam
  // para o progresso da meta.
  co_responsible_ids?: string[];
}

export function useTaskGoals() {
  const { tenant } = useTenant();
  const [goals, setGoals] = useState<TaskGoal[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchGoals = useCallback(async () => {
    setLoading(true);
    const { data, error } = await (supabase as any)
      .from("task_goals")
      .select("*, task_goal_co_responsibles(user_id)")
      .order("created_at", { ascending: false });
    if (!error && data) {
      setGoals(data.map((g: TaskGoal & { task_goal_co_responsibles?: { user_id: string }[] }) => ({
        ...g,
        co_responsible_ids: (g.task_goal_co_responsibles || []).map((c) => c.user_id),
      })));
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchGoals(); }, [fetchGoals]);

  // Grava os co-responsáveis da meta em task_goal_co_responsibles.
  const syncGoalCoResponsibles = async (goalId: string, userIds: string[]) => {
    const { data: existing, error: fetchError } = await supabase
      .from("task_goal_co_responsibles")
      .select("user_id")
      .eq("task_goal_id", goalId);
    if (fetchError) return fetchError;

    const existingIds = (existing || []).map((r) => r.user_id);
    const toRemove = existingIds.filter((id) => !userIds.includes(id));
    const toAdd = userIds.filter((id) => !existingIds.includes(id));

    if (toRemove.length > 0) {
      const { error } = await supabase.from("task_goal_co_responsibles").delete().eq("task_goal_id", goalId).in("user_id", toRemove);
      if (error) return error;
    }
    if (toAdd.length > 0) {
      const rows = toAdd.map((userId) =>
        attachOrganizationId({ task_goal_id: goalId, user_id: userId }, tenant?.organization_id)
      ) as TablesInsert<"task_goal_co_responsibles">[];
      const { error } = await supabase.from("task_goal_co_responsibles").insert(rows);
      if (error) return error;
    }
    return null;
  };

  const createGoal = async (payload: Omit<TaskGoal, "id" | "current_count" | "status" | "co_responsible_ids">, coResponsibleIds: string[] = []) => {
    const { data, error } = await (supabase as any).from("task_goals").insert(payload).select("id").single();
    if (error) return error;
    if (coResponsibleIds.length > 0 && data) {
      const coRespError = await syncGoalCoResponsibles(data.id, coResponsibleIds);
      if (coRespError) return coRespError;
    }
    await fetchGoals();
    return null;
  };

  const updateGoal = async (id: string, payload: Partial<TaskGoal>, coResponsibleIds?: string[]) => {
    const { co_responsible_ids, ...goalPayload } = payload;
    const { error } = await (supabase as any).from("task_goals").update(goalPayload).eq("id", id);
    if (error) return error;
    if (coResponsibleIds !== undefined) {
      const coRespError = await syncGoalCoResponsibles(id, coResponsibleIds);
      if (coRespError) return coRespError;
    }
    await fetchGoals();
    return null;
  };

  const deleteGoal = async (id: string) => {
    const { error } = await (supabase as any).from("task_goals").delete().eq("id", id);
    if (error) return error;
    await fetchGoals();
    return null;
  };

  return { goals, loading, refetch: fetchGoals, createGoal, updateGoal, deleteGoal };
}