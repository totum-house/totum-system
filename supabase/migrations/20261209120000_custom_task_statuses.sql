--
-- Status (colunas do Kanban) de tarefas personalizáveis por organização.
--
-- Antes: tasks.status era o ENUM global totum_system.task_status. Enum não
-- serve para SaaS multi-tenant (um valor novo apareceria para todos os
-- tenants e renomear mudaria para todo mundo), então:
--
--   1. Nova tabela task_statuses (por organization_id) guarda:
--      - overrides dos 4 status padrão (pendente, em_andamento, pausado,
--        concluido): só label/cor/posição; nunca podem ser excluídos;
--      - status personalizados criados pela organização.
--      Organização sem nenhuma linha continua vendo os 4 padrão (o front
--      completa com os defaults), então não há seed por tenant.
--   2. tasks.status passa de ENUM para text (dados preservados, só muda o
--      tipo). projects.status e subtasks.status CONTINUAM no enum: fora do
--      escopo desta entrega.
--   3. Trigger valida tasks.status: aceita os 5 valores de sistema
--      (incluindo 'arquivado', usado pela edge function archive-tasks) ou um
--      status personalizado da MESMA organização da tarefa. Isso mantém a
--      garantia que o enum dava (api-v1 e edge functions não gravam lixo).
--   4. Só admin, diretor ou usuário master criam/renomeiam/excluem/reordenam
--      status (RLS + função can_manage_task_statuses, também usada pelo
--      front via RPC). Leitura: qualquer membro da organização.
--   5. Exclusão de status personalizado é bloqueada no banco enquanto houver
--      tarefa usando aquele status (arquivadas têm status 'arquivado', então
--      não contam).
--
-- Rollback: ver docs/status-personalizados-tarefas.md (exige mover tarefas
-- com status personalizado para um status padrão antes de voltar ao enum).
--

-- 1. Quem pode gerenciar status ------------------------------------------------

CREATE FUNCTION totum_system.can_manage_task_statuses() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
  SELECT totum_system.is_master_user()
      OR totum_system.has_role('admin'::totum_system.app_role, auth.uid())
      OR totum_system.has_role('diretor'::totum_system.app_role, auth.uid());
$$;

-- 2. Tabela de status ------------------------------------------------------------

CREATE TABLE totum_system.task_statuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    organization_id uuid NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    color text,
    "position" integer DEFAULT 0 NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT task_statuses_org_key_unique UNIQUE (organization_id, key),
    CONSTRAINT task_statuses_key_format CHECK (key ~ '^[a-z0-9_]{1,40}$'),
    -- 'arquivado' não é coluna do Kanban: não pode virar linha aqui.
    CONSTRAINT task_statuses_key_not_archived CHECK (key <> 'arquivado'),
    CONSTRAINT task_statuses_system_flag CHECK (
        is_system = (key IN ('pendente', 'em_andamento', 'pausado', 'concluido'))
    ),
    CONSTRAINT task_statuses_label_length CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
    CONSTRAINT task_statuses_color_hex CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{6}$')
);

CREATE INDEX idx_task_statuses_organization_id ON totum_system.task_statuses (organization_id);

CREATE TRIGGER set_task_statuses_updated_at BEFORE UPDATE ON totum_system.task_statuses
    FOR EACH ROW EXECUTE FUNCTION totum_system.update_updated_at_column();

-- Integridade: key/organização/is_system são imutáveis; status padrão não
-- se exclui; status personalizado só se exclui sem tarefas usando.
CREATE FUNCTION totum_system.guard_task_status_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.key <> OLD.key
       OR NEW.organization_id <> OLD.organization_id
       OR NEW.is_system <> OLD.is_system THEN
      RAISE EXCEPTION 'A chave e a organização de um status não podem ser alteradas'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- DELETE
  IF OLD.is_system THEN
    RAISE EXCEPTION 'Status padrão não pode ser excluído'
      USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM totum_system.tasks t
    WHERE t.organization_id = OLD.organization_id AND t.status = OLD.key
  ) THEN
    RAISE EXCEPTION 'Existem tarefas neste status. Mova as tarefas antes de excluir a coluna.'
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER guard_task_status_change BEFORE UPDATE OR DELETE ON totum_system.task_statuses
    FOR EACH ROW EXECUTE FUNCTION totum_system.guard_task_status_change();

ALTER TABLE totum_system.task_statuses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can read task_statuses" ON totum_system.task_statuses
    FOR SELECT TO authenticated
    USING (((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user()));

CREATE POLICY "Managers can insert task_statuses" ON totum_system.task_statuses
    FOR INSERT TO authenticated
    WITH CHECK (
        ((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user())
        AND totum_system.can_manage_task_statuses()
    );

CREATE POLICY "Managers can update task_statuses" ON totum_system.task_statuses
    FOR UPDATE TO authenticated
    USING (
        ((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user())
        AND totum_system.can_manage_task_statuses()
    )
    WITH CHECK (
        ((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user())
        AND totum_system.can_manage_task_statuses()
    );

CREATE POLICY "Managers can delete task_statuses" ON totum_system.task_statuses
    FOR DELETE TO authenticated
    USING (
        ((organization_id = totum_system.get_user_organization_id()) OR totum_system.is_master_user())
        AND totum_system.can_manage_task_statuses()
    );

-- 3. tasks.status: ENUM -> text ---------------------------------------------------

ALTER TABLE totum_system.tasks ALTER COLUMN status DROP DEFAULT;
ALTER TABLE totum_system.tasks ALTER COLUMN status TYPE text USING status::text;
ALTER TABLE totum_system.tasks ALTER COLUMN status SET DEFAULT 'pendente';

-- Usado pelo guard de exclusão acima e pelos filtros por coluna.
CREATE INDEX IF NOT EXISTS idx_tasks_organization_status ON totum_system.tasks (organization_id, status);

CREATE FUNCTION totum_system.validate_task_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  IF NEW.status IN ('pendente', 'em_andamento', 'pausado', 'concluido', 'arquivado') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM totum_system.task_statuses s
    WHERE s.organization_id = NEW.organization_id
      AND s.key = NEW.status
      AND NOT s.is_system
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Status de tarefa inválido: %', NEW.status
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER validate_task_status BEFORE INSERT OR UPDATE OF status, organization_id ON totum_system.tasks
    FOR EACH ROW EXECUTE FUNCTION totum_system.validate_task_status();

-- 4. Grants ----------------------------------------------------------------------

-- Baseline foi dumpada sem privilégios: grants explícitos (ver B-052).
GRANT SELECT, INSERT, UPDATE, DELETE ON totum_system.task_statuses TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION totum_system.can_manage_task_statuses() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
