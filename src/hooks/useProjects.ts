import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";
import { useDemo } from "@/contexts/DemoContext";
import { useTenant } from "@/contexts/TenantContext";
import { attachOrganizationId } from "@/lib/tenant";
import { demoProjects } from "@/data/demoData";

export type ProjectRow = Tables<"projects"> & {
  clients?: { name: string } | null;
  project_types?: { name: string } | null;
  tasks?: { status: string }[] | null;
  project_co_responsibles?: { user_id: string }[] | null;
  co_responsible_ids?: string[];
};

interface TaskDef {
  title: string;
  subtasks: { title: string }[];
}

export function useProjects() {
  const { isDemoMode } = useDemo();
  const { tenant } = useTenant();
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);

  const fetch = useCallback(async () => {
    if (isDemoMode) {
      setProjects(demoProjects as ProjectRow[]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("projects")
        .select("*, clients(name), project_types(name), tasks(status), project_co_responsibles(user_id)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      const rows = ((data as ProjectRow[]) || []).map((p) => ({
        ...p,
        co_responsible_ids: (p.project_co_responsibles || []).map((c) => c.user_id),
      }));
      setProjects(rows);
    } catch (err) {
      console.error("Error fetching projects:", err);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, tenant?.organization_id]);

  useEffect(() => { fetch(); }, [fetch]);

  // Grava os co-responsáveis do projeto em project_co_responsibles. O
  // responsável principal (responsible_id) continua só na própria tabela
  // projects, igual já funcionava.
  const syncProjectCoResponsibles = async (projectId: string, userIds: string[]) => {
    const { data: existing, error: fetchError } = await supabase
      .from("project_co_responsibles")
      .select("user_id")
      .eq("project_id", projectId);
    if (fetchError) return fetchError;

    const existingIds = (existing || []).map((r) => r.user_id);
    const toRemove = existingIds.filter((id) => !userIds.includes(id));
    const toAdd = userIds.filter((id) => !existingIds.includes(id));

    if (toRemove.length > 0) {
      const { error } = await supabase.from("project_co_responsibles").delete().eq("project_id", projectId).in("user_id", toRemove);
      if (error) return error;
    }
    if (toAdd.length > 0) {
      const rows = toAdd.map((userId) =>
        attachOrganizationId({ project_id: projectId, user_id: userId }, tenant?.organization_id)
      ) as TablesInsert<"project_co_responsibles">[];
      const { error } = await supabase.from("project_co_responsibles").insert(rows);
      if (error) return error;
    }
    return null;
  };

  const addProject = async (values: Partial<Tables<"projects">> & { co_responsible_ids?: string[] }, tasks: TaskDef[] = []) => {
    if (isDemoMode) { toast({ title: "Modo Demo", description: "Ação simulada com sucesso." }); return true; }

    const { co_responsible_ids, ...projectValues } = values;

    // Create project
    const payload = attachOrganizationId(projectValues as any, tenant?.organization_id);
    const { data: project, error } = await supabase.from("projects").insert(payload).select("id").single();
    if (error || !project) {
      toast({ title: "Erro", description: error?.message, variant: "destructive" });
      return false;
    }

    if (co_responsible_ids && co_responsible_ids.length > 0) {
      const coRespError = await syncProjectCoResponsibles(project.id, co_responsible_ids);
      if (coRespError) console.error("Erro ao salvar co-responsáveis do projeto:", coRespError);
    }

    // Create tasks + subtasks (bulk, em vez de 1 insert por tarefa/subtarefa em loop)
    if (tasks.length > 0) {
      const taskPayloads = tasks.map((taskDef) => attachOrganizationId({
        title: taskDef.title,
        client_id: values.client_id!,
        project_id: project.id,
        status: "pendente" as any,
        priority: "media" as any,
        task_type: "outro" as any,
      }, tenant?.organization_id));

      const { data: insertedTasks, error: tasksErr } = await supabase.from("tasks").insert(taskPayloads).select("id");

      // A ordem de retorno do insert em lote acompanha a ordem de inserção (Postgres/PostgREST).
      if (!tasksErr && insertedTasks) {
        const subtaskPayloads = tasks.flatMap((taskDef, i) => {
          const taskId = insertedTasks[i]?.id;
          if (!taskId || taskDef.subtasks.length === 0) return [];
          return taskDef.subtasks.map((sub, idx) => ({
            task_id: taskId,
            title: sub.title,
            sort_order: idx,
            status: "pendente" as any,
          }));
        });
        if (subtaskPayloads.length > 0) {
          await supabase.from("subtasks").insert(subtaskPayloads);
        }
      }
    }

    await fetch();
    toast({ title: "Projeto criado", description: values.name as string });
    return true;
  };

  const updateProject = async (id: string, values: Partial<Tables<"projects">> & { co_responsible_ids?: string[] }, _tasks?: TaskDef[]) => {
    if (isDemoMode) { toast({ title: "Modo Demo", description: "Ação simulada com sucesso." }); return true; }
    const { co_responsible_ids, ...projectValues } = values;
    const { error } = await supabase.from("projects").update(projectValues).eq("id", id);
    if (error) {
      toast({ title: "Erro", description: error.message, variant: "destructive" });
      return false;
    }
    if (co_responsible_ids) {
      const coRespError = await syncProjectCoResponsibles(id, co_responsible_ids);
      if (coRespError) console.error("Erro ao salvar co-responsáveis do projeto:", coRespError);
    }
    await fetch();
    return true;
  };

  return { projects, loading, refetch: fetch, addProject, updateProject };
}
