--
-- Webhooks de eventos de tarefa: assinaturas, fila de entregas e gatilho do dispatcher.
--
-- Fluxo: task_status_events (PR anterior) -> trigger de fan-out cria uma linha em
-- webhook_deliveries para cada assinatura ativa da organização -> o dispatcher
-- (função Vercel /api/webhooks/dispatch) reivindica as pendentes via
-- claim_webhook_deliveries, faz o POST assinado e registra o resultado via
-- complete_webhook_delivery (que aplica o backoff).
--
-- O banco avisa o dispatcher na hora via pg_net (se a extensão existir e
-- webhook_dispatch_config estiver preenchida). Sem pg_net nada quebra: as
-- entregas ficam pendentes até alguém chamar o dispatcher (pg_cron, n8n).
--
-- Recurso interno: só usuário master gerencia assinaturas pela interface; a
-- API só libera para as organizações listadas em WEBHOOKS_ALLOWED_ORG_IDS.
--
-- Rollback: ver docs/eventos-webhooks-tarefas.md.
--

-- 1. Validação de URL de destino (https público; barra destinos internos óbvios)
CREATE FUNCTION totum_system.is_safe_webhook_url(p_url text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_host text;
BEGIN
  IF p_url IS NULL OR char_length(p_url) > 2000 OR p_url !~ '^https://[^/?#@\s]+([/?#][^\s]*)?$' THEN
    RETURN false;
  END IF;
  v_host := lower(substring(p_url from '^https://([^/?#]+)'));
  v_host := regexp_replace(v_host, ':[0-9]+$', '');
  IF v_host ~ '^\[' OR v_host ~ '^[0-9.]+$' THEN
    RETURN false; -- IP literal (v4 ou v6): exigir nome de domínio
  END IF;
  IF v_host = 'localhost' OR v_host !~ '\.' OR v_host ~ '\.(local|localhost|internal|lan|home|test)$' THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

-- 2. Assinaturas
CREATE TABLE totum_system.webhook_subscriptions (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES totum_system.organizations(id) ON DELETE CASCADE,
    name text NOT NULL,
    url text NOT NULL,
    secret text NOT NULL,
    event_types text[] NOT NULL DEFAULT ARRAY['task.status_changed'::text],
    is_active boolean NOT NULL DEFAULT true,
    consecutive_failures integer NOT NULL DEFAULT 0,
    last_success_at timestamp with time zone,
    last_failure_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT webhook_subscriptions_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    CONSTRAINT webhook_subscriptions_url_check CHECK (totum_system.is_safe_webhook_url(url)),
    CONSTRAINT webhook_subscriptions_secret_check CHECK (secret ~ '^whsec_[A-Za-z0-9+/=]{32,}$'),
    CONSTRAINT webhook_subscriptions_event_types_check CHECK (
        event_types <@ ARRAY['task.status_changed'::text] AND array_length(event_types, 1) >= 1
    )
);

CREATE INDEX idx_webhook_subscriptions_org ON totum_system.webhook_subscriptions (organization_id);

CREATE TRIGGER set_webhook_subscriptions_updated_at BEFORE UPDATE ON totum_system.webhook_subscriptions
    FOR EACH ROW EXECUTE FUNCTION totum_system.update_updated_at_column();

-- 3. Fila de entregas
CREATE TABLE totum_system.webhook_deliveries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subscription_id uuid NOT NULL REFERENCES totum_system.webhook_subscriptions(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL,
    event_type text NOT NULL,
    event_id bigint REFERENCES totum_system.task_status_events(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'pending',
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamp with time zone NOT NULL DEFAULT now(),
    locked_until timestamp with time zone,
    last_status_code integer,
    last_error text,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT webhook_deliveries_status_check CHECK (status IN ('pending', 'delivered', 'dead')),
    CONSTRAINT webhook_deliveries_event_type_check CHECK (event_type IN ('task.status_changed', 'webhook.ping')),
    CONSTRAINT webhook_deliveries_event_ref_check CHECK ((event_type = 'webhook.ping') = (event_id IS NULL)),
    CONSTRAINT webhook_deliveries_subscription_event_key UNIQUE (subscription_id, event_id)
);

CREATE INDEX idx_webhook_deliveries_pending ON totum_system.webhook_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE INDEX idx_webhook_deliveries_subscription ON totum_system.webhook_deliveries (subscription_id, id DESC);
CREATE INDEX idx_webhook_deliveries_event ON totum_system.webhook_deliveries (event_id);

-- 4. Configuração do aviso ao dispatcher (linha única; sem grant para ninguém além do dono)
CREATE TABLE totum_system.webhook_dispatch_config (
    id boolean PRIMARY KEY DEFAULT true,
    url text NOT NULL,
    secret text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT webhook_dispatch_config_singleton CHECK (id),
    CONSTRAINT webhook_dispatch_config_url_check CHECK (url ~ '^https://')
);

-- 5. RLS e privilégios
ALTER TABLE totum_system.webhook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE totum_system.webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE totum_system.webhook_dispatch_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Master can view webhook_subscriptions" ON totum_system.webhook_subscriptions
    FOR SELECT TO authenticated USING ((SELECT totum_system.is_master_user()));
CREATE POLICY "Master can update webhook_subscriptions" ON totum_system.webhook_subscriptions
    FOR UPDATE TO authenticated USING ((SELECT totum_system.is_master_user())) WITH CHECK ((SELECT totum_system.is_master_user()));
CREATE POLICY "Master can delete webhook_subscriptions" ON totum_system.webhook_subscriptions
    FOR DELETE TO authenticated USING ((SELECT totum_system.is_master_user()));
CREATE POLICY "Master can view webhook_deliveries" ON totum_system.webhook_deliveries
    FOR SELECT TO authenticated USING ((SELECT totum_system.is_master_user()));

REVOKE ALL ON totum_system.webhook_subscriptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON totum_system.webhook_deliveries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON totum_system.webhook_dispatch_config FROM PUBLIC, anon, authenticated, service_role;

-- authenticated nunca lê a coluna secret e não insere direto (criação só via RPC).
GRANT SELECT (id, organization_id, name, url, event_types, is_active, consecutive_failures,
              last_success_at, last_failure_at, created_by, created_at, updated_at)
    ON totum_system.webhook_subscriptions TO authenticated;
GRANT UPDATE (name, url, is_active) ON totum_system.webhook_subscriptions TO authenticated;
GRANT DELETE ON totum_system.webhook_subscriptions TO authenticated;
GRANT SELECT ON totum_system.webhook_deliveries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON totum_system.webhook_subscriptions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON totum_system.webhook_deliveries TO service_role;

-- 6. Aviso ao dispatcher via pg_net (opcional; nunca lança erro)
CREATE FUNCTION totum_system.ping_webhook_dispatcher() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_cfg totum_system.webhook_dispatch_config%ROWTYPE;
BEGIN
  -- No máximo um aviso por transação (mover 30 tarefas de uma vez = 1 chamada).
  IF current_setting('totum.webhook_pinged', true) = txid_current()::text THEN
    RETURN;
  END IF;
  SELECT * INTO v_cfg FROM totum_system.webhook_dispatch_config WHERE enabled LIMIT 1;
  IF NOT FOUND OR to_regproc('net.http_post') IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('totum.webhook_pinged', txid_current()::text, true);
  EXECUTE 'SELECT net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
    USING v_cfg.url,
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_cfg.secret);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ping_webhook_dispatcher falhou: % (%)', SQLERRM, SQLSTATE;
END;
$$;

-- Varredura para as retentativas: só avisa o dispatcher se houver entrega vencida.
-- Agendar a cada minuto (pg_cron ou n8n). Ver docs/eventos-webhooks-tarefas.md.
CREATE FUNCTION totum_system.sweep_webhook_deliveries() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM totum_system.webhook_deliveries d
     WHERE d.status = 'pending' AND d.next_attempt_at <= now()
       AND (d.locked_until IS NULL OR d.locked_until < now())
  ) THEN
    PERFORM totum_system.ping_webhook_dispatcher();
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

-- 7. Fan-out: um evento vira uma entrega pendente por assinatura ativa da organização
CREATE FUNCTION totum_system.enqueue_webhook_deliveries() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  BEGIN
    INSERT INTO totum_system.webhook_deliveries (subscription_id, organization_id, event_type, event_id)
    SELECT s.id, NEW.organization_id, NEW.event_type, NEW.id
      FROM totum_system.webhook_subscriptions s
     WHERE s.organization_id = NEW.organization_id
       AND s.is_active
       AND NEW.event_type = ANY (s.event_types)
    ON CONFLICT (subscription_id, event_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'enqueue_webhook_deliveries falhou para o evento %: % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

CREATE TRIGGER enqueue_webhook_deliveries AFTER INSERT ON totum_system.task_status_events
    FOR EACH ROW EXECUTE FUNCTION totum_system.enqueue_webhook_deliveries();

CREATE FUNCTION totum_system.notify_webhook_dispatcher() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  PERFORM totum_system.ping_webhook_dispatcher();
  RETURN NULL;
END;
$$;

CREATE TRIGGER notify_webhook_dispatcher AFTER INSERT ON totum_system.webhook_deliveries
    FOR EACH STATEMENT EXECUTE FUNCTION totum_system.notify_webhook_dispatcher();

-- 8. Dispatcher: reivindica entregas vencidas (cada chamada conta uma tentativa)
CREATE FUNCTION totum_system.claim_webhook_deliveries(p_limit integer DEFAULT 10)
    RETURNS TABLE (
        delivery_id bigint, subscription_id uuid, organization_id uuid, event_type text,
        attempts integer, url text, secret text, event jsonb
    )
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
BEGIN
  -- Assinatura desativada: o que estava pendente morre, para não disparar evento velho ao reativar.
  UPDATE totum_system.webhook_deliveries d
     SET status = 'dead', last_error = 'assinatura desativada', locked_until = NULL
    FROM totum_system.webhook_subscriptions s
   WHERE s.id = d.subscription_id AND NOT s.is_active AND d.status = 'pending';

  RETURN QUERY
  WITH due AS (
    SELECT d.id
      FROM totum_system.webhook_deliveries d
     WHERE d.status = 'pending'
       AND d.next_attempt_at <= now()
       AND (d.locked_until IS NULL OR d.locked_until < now())
     ORDER BY d.next_attempt_at, d.id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE totum_system.webhook_deliveries d
       SET attempts = d.attempts + 1, locked_until = now() + interval '2 minutes'
      FROM due
     WHERE d.id = due.id
    RETURNING d.id, d.subscription_id, d.organization_id, d.event_type, d.event_id, d.attempts
  )
  SELECT c.id, c.subscription_id, c.organization_id, c.event_type, c.attempts, s.url, s.secret,
         CASE WHEN e.id IS NULL THEN NULL ELSE to_jsonb(e) END
    FROM claimed c
    JOIN totum_system.webhook_subscriptions s ON s.id = c.subscription_id
    LEFT JOIN totum_system.task_status_events e ON e.id = c.event_id
   ORDER BY c.id;
END;
$$;

-- 9. Dispatcher: registra o resultado de uma tentativa e aplica o backoff
--    Falhas: 1 min, 5 min, 30 min, 2 h, 5 h; a 6ª falha encerra (dead). HTTP 410 desativa a assinatura.
CREATE FUNCTION totum_system.complete_webhook_delivery(
    p_delivery_id bigint, p_success boolean, p_status_code integer DEFAULT NULL, p_error text DEFAULT NULL
) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_d totum_system.webhook_deliveries%ROWTYPE;
  v_backoff interval[] := ARRAY['1 minute', '5 minutes', '30 minutes', '2 hours', '5 hours']::interval[];
  v_status text;
BEGIN
  SELECT * INTO v_d FROM totum_system.webhook_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_d.status <> 'pending' THEN
    RETURN COALESCE(v_d.status, 'not_found');
  END IF;

  IF p_success THEN
    v_status := 'delivered';
    UPDATE totum_system.webhook_deliveries
       SET status = 'delivered', delivered_at = now(), locked_until = NULL,
           last_status_code = p_status_code, last_error = NULL
     WHERE id = p_delivery_id;
    UPDATE totum_system.webhook_subscriptions
       SET consecutive_failures = 0, last_success_at = now()
     WHERE id = v_d.subscription_id;
  ELSE
    v_status := CASE WHEN p_status_code = 410 OR v_d.attempts > array_length(v_backoff, 1) THEN 'dead' ELSE 'pending' END;
    UPDATE totum_system.webhook_deliveries
       SET status = v_status, locked_until = NULL,
           next_attempt_at = CASE WHEN v_status = 'pending' THEN now() + v_backoff[v_d.attempts] ELSE next_attempt_at END,
           last_status_code = p_status_code, last_error = left(p_error, 500)
     WHERE id = p_delivery_id;
    UPDATE totum_system.webhook_subscriptions
       SET consecutive_failures = consecutive_failures + 1, last_failure_at = now(),
           is_active = CASE WHEN p_status_code = 410 THEN false ELSE is_active END
     WHERE id = v_d.subscription_id;
  END IF;
  RETURN v_status;
END;
$$;

-- 10. Gestão: quem pode criar/testar assinatura
--     - requisição com JWT de usuário: só master;
--     - requisição service_role (rota /api/webhooks, que já validou a API key): liberado;
--     - sem JWT (psql direto na VPS): liberado.
CREATE FUNCTION totum_system.assert_can_manage_webhooks() RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_role text := totum_system.request_jwt_role();
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT COALESCE(totum_system.is_master_user(), false) THEN
      RAISE EXCEPTION 'Apenas usuários master gerenciam webhooks' USING ERRCODE = '42501';
    END IF;
  ELSIF v_role IS NOT NULL AND v_role <> 'service_role' THEN
    RAISE EXCEPTION 'Não autorizado a gerenciar webhooks' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE FUNCTION totum_system.create_webhook_subscription(
    p_name text, p_url text, p_organization_id uuid DEFAULT NULL,
    p_event_types text[] DEFAULT ARRAY['task.status_changed'::text]
) RETURNS TABLE (id uuid, secret text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_org uuid := COALESCE(p_organization_id, totum_system.get_user_organization_id());
  v_secret text;
  v_id uuid;
BEGIN
  PERFORM totum_system.assert_can_manage_webhooks();
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'organization_id é obrigatório' USING ERRCODE = '22023';
  END IF;
  IF NOT totum_system.is_safe_webhook_url(p_url) THEN
    RAISE EXCEPTION 'URL inválida: use https com domínio público' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM totum_system.webhook_subscriptions w WHERE w.organization_id = v_org) >= 20 THEN
    RAISE EXCEPTION 'Limite de 20 webhooks por organização atingido' USING ERRCODE = '22023';
  END IF;
  -- 32 bytes aleatórios em base64 (formato Standard Webhooks), sem depender de pgcrypto.
  v_secret := 'whsec_' || encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text)::bytea), 'base64');
  INSERT INTO totum_system.webhook_subscriptions (organization_id, name, url, secret, event_types, created_by)
  VALUES (v_org, btrim(p_name), p_url, v_secret, p_event_types, auth.uid())
  RETURNING webhook_subscriptions.id INTO v_id;
  RETURN QUERY SELECT v_id, v_secret;
END;
$$;

CREATE FUNCTION totum_system.enqueue_webhook_ping(p_subscription_id uuid) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = totum_system, public
    AS $$
DECLARE
  v_org uuid;
  v_id bigint;
BEGIN
  PERFORM totum_system.assert_can_manage_webhooks();
  SELECT organization_id INTO v_org FROM totum_system.webhook_subscriptions WHERE id = p_subscription_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Webhook não encontrado' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO totum_system.webhook_deliveries (subscription_id, organization_id, event_type)
  VALUES (p_subscription_id, v_org, 'webhook.ping')
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- 11. Privilégios das funções
REVOKE ALL ON FUNCTION totum_system.ping_webhook_dispatcher() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.enqueue_webhook_deliveries() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.sweep_webhook_deliveries() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.notify_webhook_dispatcher() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.claim_webhook_deliveries(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.complete_webhook_delivery(bigint, boolean, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.assert_can_manage_webhooks() FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.create_webhook_subscription(text, text, uuid, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION totum_system.enqueue_webhook_ping(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION totum_system.is_safe_webhook_url(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION totum_system.claim_webhook_deliveries(integer) TO service_role;
GRANT EXECUTE ON FUNCTION totum_system.complete_webhook_delivery(bigint, boolean, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION totum_system.create_webhook_subscription(text, text, uuid, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION totum_system.enqueue_webhook_ping(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
