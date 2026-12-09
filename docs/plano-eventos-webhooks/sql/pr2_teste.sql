\set QUIET on
\set ON_ERROR_STOP off
\pset format unaligned
\pset tuples_only on
INSERT INTO totum_system.profiles (user_id,email,full_name,organization_id,is_master) VALUES
 ('b0000000-0000-0000-0000-000000000001','m@x','Master','11111111-1111-1111-1111-111111111111',true);
\echo == 1 url: aceita https publico, barra o resto (t,f,f,f,f,f,f,f,f)
SELECT totum_system.is_safe_webhook_url('https://n8n.grupototum.com/webhook/abc?x=1'),
       totum_system.is_safe_webhook_url('http://n8n.grupototum.com/x'),
       totum_system.is_safe_webhook_url('https://127.0.0.1/x'),
       totum_system.is_safe_webhook_url('https://localhost/x'),
       totum_system.is_safe_webhook_url('https://10.0.20.4:3000/api'),
       totum_system.is_safe_webhook_url('https://[::1]/x'),
       totum_system.is_safe_webhook_url('https://user@evil.com/x'),
       totum_system.is_safe_webhook_url('https://supa-core-db/x'),
       totum_system.is_safe_webhook_url('https://db.internal/x');
\echo == 2 admin comum (nao master) nao cria, nao le, nao insere direto
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
SELECT * FROM totum_system.create_webhook_subscription('Hack','https://evil.example.com/h'); ROLLBACK;
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
INSERT INTO totum_system.webhook_subscriptions (organization_id,name,url,secret) VALUES ('11111111-1111-1111-1111-111111111111','x','https://a.example.com/x','whsec_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa='); ROLLBACK;
\echo == 3 master cria (recebe secret uma vez) e depois NAO consegue ler a coluna secret
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='b0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
SELECT 'criado, secret ok=', secret ~ '^whsec_[A-Za-z0-9+/=]{44}$' FROM totum_system.create_webhook_subscription('Grok Bot','https://n8n.example.com/webhook/grok'); COMMIT;
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='b0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
SELECT name, url, is_active FROM totum_system.webhook_subscriptions;
SELECT secret FROM totum_system.webhook_subscriptions; ROLLBACK;
\echo == 4 admin comum ve 0 assinaturas (RLS)
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
SELECT count(*) FROM totum_system.webhook_subscriptions; ROLLBACK;
\echo == 5 service_role (rota da API) cria segunda assinatura para a org1; url ruim e recusada
BEGIN; SET LOCAL role service_role; SET LOCAL request.jwt.claims='{"role":"service_role"}';
SELECT 'criado=', id IS NOT NULL FROM totum_system.create_webhook_subscription('Hermes','https://hermes.example.com/hook','11111111-1111-1111-1111-111111111111'); COMMIT;
BEGIN; SET LOCAL role service_role; SET LOCAL request.jwt.claims='{"role":"service_role"}';
SELECT * FROM totum_system.create_webhook_subscription('Ruim','https://127.0.0.1/hook','11111111-1111-1111-1111-111111111111'); ROLLBACK;
\echo == 6 mover tarefa da org1 gera 2 entregas pendentes; org2 gera 0
UPDATE totum_system.tasks SET status='em_andamento' WHERE id='70000000-0000-0000-0000-000000000001';
UPDATE totum_system.tasks SET status='pendente' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT organization_id, status, count(*) FROM totum_system.webhook_deliveries GROUP BY 1,2;
\echo == 7 authenticated/anon nao executam claim (permission denied)
SET role authenticated; SELECT count(*) FROM totum_system.claim_webhook_deliveries(10); RESET role;
\echo == 8 claim devolve 2 com url+secret+evento; segundo claim imediato devolve 0 (travadas)
SET role service_role;
SELECT delivery_id, event_type, attempts, url, secret ~ '^whsec_', event->>'to_status', event->>'task_title' FROM totum_system.claim_webhook_deliveries(10);
SELECT 'segundo claim=', count(*) FROM totum_system.claim_webhook_deliveries(10);
RESET role;
\echo == 9 sucesso na 1a; falha 500 na 2a -> pending com backoff de 1 min
SELECT min(id) AS d1, max(id) AS d2 FROM totum_system.webhook_deliveries \gset
SET role service_role;
SELECT totum_system.complete_webhook_delivery(:d1, true, 200, NULL);
SELECT totum_system.complete_webhook_delivery(:d2, false, 500, 'HTTP 500');
RESET role;
SELECT id = :d1, status, attempts, last_status_code, round(extract(epoch from next_attempt_at - now())) FROM totum_system.webhook_deliveries ORDER BY id;
SELECT name, consecutive_failures, last_success_at IS NOT NULL, last_failure_at IS NOT NULL FROM totum_system.webhook_subscriptions ORDER BY name;
\echo == 10 backoff completo: 5 falhas seguintes -> 300,1800,7200,18000 e na 6a tentativa dead
DO $$
DECLARE r record; i int; v text;
BEGIN
  FOR i IN 2..6 LOOP
    UPDATE totum_system.webhook_deliveries SET next_attempt_at = now() - interval '1 second' WHERE status='pending';
    SELECT * INTO r FROM totum_system.claim_webhook_deliveries(10);
    v := totum_system.complete_webhook_delivery(r.delivery_id, false, NULL, 'timeout');
    RAISE NOTICE 'tentativa % -> % (proxima em %s)', r.attempts, v,
      (SELECT round(extract(epoch from next_attempt_at - now())) FROM totum_system.webhook_deliveries WHERE id = r.delivery_id);
  END LOOP;
END $$;
SELECT status, attempts, last_error FROM totum_system.webhook_deliveries ORDER BY id;
\echo == 11 completar entrega ja finalizada nao muda nada (idempotente)
SELECT totum_system.complete_webhook_delivery(:d1, false, 500, 'x');
SELECT status FROM totum_system.webhook_deliveries WHERE id = :d1;
\echo == 12 ping de teste (master) cria entrega webhook.ping sem evento
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='b0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}';
SELECT 'ping id>0=', totum_system.enqueue_webhook_ping((SELECT id FROM totum_system.webhook_subscriptions WHERE name='Grok Bot')) > 0; COMMIT;
SELECT event_type, event IS NULL FROM totum_system.claim_webhook_deliveries(10);
\echo == 13 assinatura desativada: pendente vira dead no proximo claim e nao recebe novos eventos
UPDATE totum_system.webhook_subscriptions SET is_active=false WHERE name='Hermes';
UPDATE totum_system.tasks SET status='concluido' WHERE id='70000000-0000-0000-0000-000000000001';
SELECT s.name, d.status, d.event_type FROM totum_system.webhook_deliveries d JOIN totum_system.webhook_subscriptions s ON s.id=d.subscription_id WHERE d.id > :d2 ORDER BY d.id;
\echo == 14 HTTP 410 desativa a assinatura
SELECT delivery_id AS d3 FROM totum_system.claim_webhook_deliveries(10) WHERE event_type='task.status_changed' \gset
SELECT totum_system.complete_webhook_delivery(:d3, false, 410, 'Gone');
SELECT name, is_active FROM totum_system.webhook_subscriptions ORDER BY name;
\echo == 15 pg_net ausente: ping nao faz nada e nao quebra; com net.http_post falso: 1 chamada por statement
INSERT INTO totum_system.webhook_dispatch_config (url, secret) VALUES ('https://totum.pixelsystem.online/api/webhooks/dispatch','segredo-teste');
SELECT totum_system.ping_webhook_dispatcher();
CREATE SCHEMA net; CREATE TABLE net.calls (url text, body jsonb, headers jsonb, t int);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.calls VALUES (url, body, headers, timeout_milliseconds) RETURNING 1::bigint $$;
UPDATE totum_system.webhook_subscriptions SET is_active=true;
INSERT INTO totum_system.tasks (title,client_id,organization_id) SELECT 'Lote '||g,'c0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111' FROM generate_series(1,30) g;
UPDATE totum_system.tasks SET status='pausado' WHERE organization_id='11111111-1111-1111-1111-111111111111';
SELECT 'entregas pendentes novas (31 tarefas x 2 assinaturas)=', count(*) FROM totum_system.webhook_deliveries WHERE created_at > now() - interval '1 second' AND status='pending';
SELECT 'chamadas net.http_post=', count(*), max(url), max(headers->>'x-dispatch-secret'), max(t) FROM net.calls;
\echo == 16 net.http_post que explode nao bloqueia mover tarefa
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'pg_net fora do ar'; END $$;
UPDATE totum_system.tasks SET status='pendente' WHERE id='70000000-0000-0000-0000-000000000001';
SELECT 'status salvo=', status, (SELECT count(*) FROM totum_system.webhook_deliveries WHERE status='pending') FROM totum_system.tasks WHERE id='70000000-0000-0000-0000-000000000001';
\echo == 16b sweep: com pendente vencida avisa (t); sem pendente vencida nao avisa (f)
SELECT totum_system.sweep_webhook_deliveries();
UPDATE totum_system.webhook_deliveries SET next_attempt_at = now() + interval '1 hour' WHERE status='pending';
SELECT totum_system.sweep_webhook_deliveries();
\echo == 17 service_role nao le webhook_dispatch_config
SET role service_role; SELECT count(*) FROM totum_system.webhook_dispatch_config; RESET role;
\echo == 18 excluir assinatura apaga as entregas dela (cascade)
DELETE FROM totum_system.webhook_subscriptions WHERE name='Hermes';
SELECT count(*) FROM totum_system.webhook_deliveries d WHERE NOT EXISTS (SELECT 1 FROM totum_system.webhook_subscriptions s WHERE s.id=d.subscription_id);
