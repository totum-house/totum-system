--
-- Eventos de mudança de status de tarefa (base para polling e webhooks de agentes).
--
-- Toda mudança de tasks.status, venha de onde vier (Kanban, lista, API
-- /api/tarefas, api-v1, edge functions archive-tasks e recorrência, SQL manual),
-- gera uma linha em task_status_events. Quem consome:
--   - GET /api/tarefas/eventos (polling por cursor, lê a view task_status_events_feed);
--   - o dispatcher de webhooks (PR seguinte).
--
-- Garantias de segurança do desenho:
--   - o trigger NUNCA bloqueia a mudança de status: qualquer erro ao gravar o
--     evento vira WARNING e a tarefa é salva normalmente;
--   - a tabela não tem grant para authenticated/anon: só service_role lê;
--   - o ator "api_key" só é aceito quando a requisição vem com role
--     service_role (um usuário logado não consegue forjar o header).
--
-- Rollback: ver docs/eventos-webhooks-tarefas.md.
--

-- 1. Role do JWT da requisição atual (PostgREST novo usa request.jwt.claims; o legado, request.jwt.claim.role)
CREATE FUNCTION totum_system.request_jwt_role() RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_claims text := nullif(current_setting('request.jwt.claims', true), '');
  v_role text := nullif(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_role IS NOT NULL THEN
    RETURN v_role;
  END IF;
  IF v_claims IS NOT NULL THEN
    RETURN v_claims::jsonb ->> 'role';
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- 2. Tabela de eventos
CREATE TABLE totum_system.task_status_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES totum_system.organizations(id) ON DELETE CASCADE,
    event_type text NOT NULL DEFAULT 'task.status_changed',
    -- Sem FK para tasks de propósito: o histórico de eventos sobrevive à exclusão da tarefa.
    task_id uuid NOT NULL,
    task_title text NOT NULL,
    from_status text,
    from_label text,
    to_status text NOT NULL,
    to_label text NOT NULL,
    client_id uuid,
    project_id uuid,
    responsible_id uuid,
    actor_type text NOT NULL,
    actor_user_id uuid,
    actor_api_key_id uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT task_status_events_event_type_check CHECK (event_type IN ('task.status_changed')),
    CONSTRAINT task_status_events_actor_type_check CHECK (actor_type IN ('user', 'api_key', 'system'))
);

CREATE INDEX idx_task_status_events_org_id ON totum_system.task_status_events (organization_id, id);
CREATE INDEX idx_task_status_events_task ON totum_system.task_status_events (task_id, id);

ALTER TABLE totum_system.task_status_events ENABLE ROW LEVEL SECURITY;
-- Sem policies: authenticated/anon não leem nem gravam. service_role (BYPASSRLS) lê pela API.

-- 3. Label de um status no momento do evento (override/personalizado da org, senão o padrão)
CREATE FUNCTION totum_system.task_status_label(p_organization_id uuid, p_key text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path = totum_system, public
    AS $$
  SELECT COALESCE(
    (SELECT s.label FROM totum_system.task_statuses s
      WHERE s.organization_id = p_organization_id AND s.key = p_key),
    CASE p_key
      WHEN 'pendente' THEN 'Pendente'
      WHEN 'em_andamento' THEN 'Em andamento'
      WHEN 'pausado' THEN 'Pausado'
      WHEN 'concluido' THEN 'Concluído'
      WHEN 'arquivado' THEN 'Arquivada'
      ELSE p_key
    END
  );
$$;

-- 4. Trigger: grava o evento a cada mudança real de status
CREATE FUNCTION totum_system.log_task_status_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_uid uuid;
  v_actor_type text := 'system';
  v_key_id uuid;
  v_header text;
BEGIN
  BEGIN
    v_uid := auth.uid();
    IF v_uid IS NOT NULL THEN
      v_actor_type := 'user';
    ELSIF totum_system.request_jwt_role() = 'service_role' THEN
      v_header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-totum-api-key-id';
      IF v_header ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_key_id := v_header::uuid;
        v_actor_type := 'api_key';
      END IF;
    END IF;

    INSERT INTO totum_system.task_status_events (
      organization_id, task_id, task_title,
      from_status, from_label, to_status, to_label,
      client_id, project_id, responsible_id,
      actor_type, actor_user_id, actor_api_key_id
    ) VALUES (
      NEW.organization_id, NEW.id, NEW.title,
      OLD.status, totum_system.task_status_label(NEW.organization_id, OLD.status),
      NEW.status, totum_system.task_status_label(NEW.organization_id, NEW.status),
      NEW.client_id, NEW.project_id, NEW.responsible_id,
      v_actor_type, v_uid, v_key_id
    );
  EXCEPTION WHEN OTHERS THEN
    -- Notificação de agente nunca pode impedir alguém de mover uma tarefa.
    RAISE WARNING 'log_task_status_event falhou para a tarefa %: % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

CREATE TRIGGER log_task_status_event AFTER UPDATE OF status ON totum_system.tasks
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION totum_system.log_task_status_event();

-- 5. View de leitura para polling. O atraso de 2s evita perder evento quando duas
--    transações gravam quase juntas e a de id menor confirma depois da de id maior.
CREATE VIEW totum_system.task_status_events_feed AS
  SELECT * FROM totum_system.task_status_events
   WHERE created_at < now() - interval '2 seconds';

-- 6. Grants (baseline foi dumpada sem privilégios, ver B-052)
REVOKE ALL ON totum_system.task_status_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON totum_system.task_status_events_feed FROM PUBLIC, anon, authenticated;
GRANT SELECT ON totum_system.task_status_events TO service_role;
GRANT SELECT ON totum_system.task_status_events_feed TO service_role;
REVOKE ALL ON FUNCTION totum_system.log_task_status_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.request_jwt_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION totum_system.request_jwt_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION totum_system.task_status_label(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
