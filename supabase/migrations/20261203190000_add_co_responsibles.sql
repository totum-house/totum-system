--
-- Co-responsáveis: permite mais de um usuário responsável por uma tarefa,
-- projeto ou meta, sem remover o responsável principal já existente
-- (responsible_id continua em tasks/projects/task_goals — zero breaking
-- change na API pública api-v1, nas edge functions de geração de tarefas e
-- nos relatórios que já leem responsible_id).
--
-- Uma tabela de junção por entidade, organization_id denormalizado em todas
-- (mesma convenção já usada em subtasks/contract_products/services/sla_rules).
-- RLS: task_co_responsibles e subtask_co_responsibles usam can_access_task,
-- igual aos demais satélites de tasks (subtasks/task_checklist_items/
-- task_comments/task_history); project_co_responsibles e
-- task_goal_co_responsibles usam a mesma "Tenant isolation" por
-- organization_id já aplicada a projects/task_goals.
--
-- subtask_co_responsibles entra só com schema: hoje não existe nenhuma UI de
-- responsável (nem único) para subtarefas, então a UI de co-responsável para
-- subtarefas fica de fora desta entrega. Ver docs/handoff-co-responsaveis.md.
--

CREATE TABLE totum_system.task_co_responsibles (
    task_id uuid NOT NULL REFERENCES totum_system.tasks(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (task_id, user_id)
);
CREATE INDEX idx_task_co_responsibles_user_id ON totum_system.task_co_responsibles (user_id);
ALTER TABLE totum_system.task_co_responsibles ENABLE ROW LEVEL SECURITY;
-- Mesmo critério de acesso já usado em subtasks/task_checklist_items/task_comments/
-- task_history (can_access_task), em vez de organization_id direto: fica correto
-- mesmo que o organization_id desta linha divirja do da tarefa.
CREATE POLICY "Org members can manage task_co_responsibles" ON totum_system.task_co_responsibles
    TO authenticated
    USING (totum_system.can_access_task(task_id))
    WITH CHECK (totum_system.can_access_task(task_id));


CREATE TABLE totum_system.project_co_responsibles (
    project_id uuid NOT NULL REFERENCES totum_system.projects(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX idx_project_co_responsibles_user_id ON totum_system.project_co_responsibles (user_id);
ALTER TABLE totum_system.project_co_responsibles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tenant isolation on project_co_responsibles" ON totum_system.project_co_responsibles
    TO authenticated
    USING (((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user()))
    WITH CHECK (((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user()));


CREATE TABLE totum_system.task_goal_co_responsibles (
    task_goal_id uuid NOT NULL REFERENCES totum_system.task_goals(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (task_goal_id, user_id)
);
CREATE INDEX idx_task_goal_co_responsibles_user_id ON totum_system.task_goal_co_responsibles (user_id);
ALTER TABLE totum_system.task_goal_co_responsibles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tenant isolation on task_goal_co_responsibles" ON totum_system.task_goal_co_responsibles
    TO authenticated
    USING (((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user()))
    WITH CHECK (((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user()));


CREATE TABLE totum_system.subtask_co_responsibles (
    subtask_id uuid NOT NULL REFERENCES totum_system.subtasks(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (subtask_id, user_id)
);
CREATE INDEX idx_subtask_co_responsibles_user_id ON totum_system.subtask_co_responsibles (user_id);
ALTER TABLE totum_system.subtask_co_responsibles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Org members can manage subtask_co_responsibles" ON totum_system.subtask_co_responsibles
    TO authenticated
    USING (totum_system.can_access_task((SELECT s.task_id FROM totum_system.subtasks s WHERE s.id = subtask_id)))
    WITH CHECK (totum_system.can_access_task((SELECT s.task_id FROM totum_system.subtasks s WHERE s.id = subtask_id)));


-- Grants explícitos: a baseline foi dumpada sem privilégios, então não dá para
-- confiar em default privileges do schema totum_system. Sem isso as tabelas
-- nascem com RLS correto mas o frontend recebe "permission denied" (42501).
GRANT SELECT, INSERT, UPDATE, DELETE ON
    totum_system.task_co_responsibles,
    totum_system.project_co_responsibles,
    totum_system.task_goal_co_responsibles,
    totum_system.subtask_co_responsibles
    TO authenticated, service_role;

-- PostgREST só enxerga as tabelas novas (e o embed task_co_responsibles(user_id)
-- do TASK_SELECT) depois de recarregar o cache de schema.
NOTIFY pgrst, 'reload schema';
