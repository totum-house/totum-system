\set QUIET on
\set ON_ERROR_STOP off
\pset format unaligned
\pset tuples_only on
GRANT USAGE ON SCHEMA totum_system TO authenticated, service_role, anon;
GRANT SELECT, UPDATE, INSERT ON totum_system.tasks TO authenticated, service_role;
INSERT INTO totum_system.organizations (id,name,slug) VALUES ('11111111-1111-1111-1111-111111111111','O1','o1'),('22222222-2222-2222-2222-222222222222','O2','o2');
INSERT INTO totum_system.profiles (user_id,email,full_name,organization_id) VALUES
 ('a0000000-0000-0000-0000-000000000001','a@x','Admin1','11111111-1111-1111-1111-111111111111');
INSERT INTO totum_system.user_roles (user_id,role) VALUES ('a0000000-0000-0000-0000-000000000001','admin');
INSERT INTO totum_system.clients (id,name) VALUES ('c0000000-0000-0000-0000-000000000001','Cli');
INSERT INTO totum_system.task_statuses (organization_id,key,label,color,position) VALUES ('11111111-1111-1111-1111-111111111111','refazer_x1','Refazer/Alterar','#f59e0b',2);
INSERT INTO totum_system.task_statuses (organization_id,key,label,is_system) VALUES ('11111111-1111-1111-1111-111111111111','pausado','Aguardando',true);
INSERT INTO totum_system.tasks (id,title,client_id,organization_id) VALUES
 ('70000000-0000-0000-0000-000000000001','T1','c0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111'),
 ('70000000-0000-0000-0000-000000000002','T2','c0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111'),
 ('70000000-0000-0000-0000-000000000003','T3','c0000000-0000-0000-0000-000000000001','22222222-2222-2222-2222-222222222222');
\echo == 0 insert nao gera evento (esperado 0)
SELECT count(*) FROM totum_system.task_status_events;
\echo == 1 usuario logado move T1 para status personalizado (actor user, labels resolvidos)
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"a0000000-0000-0000-0000-000000000001"}';
UPDATE totum_system.tasks SET status='refazer_x1' WHERE id='70000000-0000-0000-0000-000000000001'; COMMIT;
SELECT task_title,from_status,from_label,to_status,to_label,actor_type,actor_user_id FROM totum_system.task_status_events ORDER BY id DESC LIMIT 1;
\echo == 2 usuario logado tenta forjar header de api key (deve continuar actor user)
BEGIN; SET LOCAL role authenticated; SET LOCAL request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001'; SET LOCAL request.jwt.claims='{"role":"authenticated"}'; SET LOCAL request.headers='{"x-totum-api-key-id":"99999999-9999-4999-8999-999999999999"}';
UPDATE totum_system.tasks SET status='pausado' WHERE id='70000000-0000-0000-0000-000000000001'; COMMIT;
SELECT from_status,to_status,to_label,actor_type,actor_api_key_id FROM totum_system.task_status_events ORDER BY id DESC LIMIT 1;
\echo == 3 service_role com header (API): actor api_key
BEGIN; SET LOCAL role service_role; SET LOCAL request.jwt.claims='{"role":"service_role"}'; SET LOCAL request.headers='{"x-totum-api-key-id":"99999999-9999-4999-8999-999999999999","user-agent":"x"}';
UPDATE totum_system.tasks SET status='concluido' WHERE id='70000000-0000-0000-0000-000000000001'; COMMIT;
SELECT from_status,to_status,actor_type,actor_api_key_id FROM totum_system.task_status_events ORDER BY id DESC LIMIT 1;
\echo == 4 service_role sem header (edge function) e header lixo: actor system
BEGIN; SET LOCAL role service_role; SET LOCAL request.jwt.claims='{"role":"service_role"}'; SET LOCAL request.headers='{"x-totum-api-key-id":"abc; drop"}';
UPDATE totum_system.tasks SET status='arquivado' WHERE id='70000000-0000-0000-0000-000000000001'; COMMIT;
SELECT from_status,to_status,to_label,actor_type,actor_api_key_id IS NULL FROM totum_system.task_status_events ORDER BY id DESC LIMIT 1;
\echo == 5 request.headers com JSON invalido nao quebra o update (WARNING, tarefa salva)
BEGIN; SET LOCAL role service_role; SET LOCAL request.jwt.claims='{"role":"service_role"}'; SET LOCAL request.headers='nao-e-json';
UPDATE totum_system.tasks SET status='pendente' WHERE id='70000000-0000-0000-0000-000000000001'; COMMIT;
SELECT 'status salvo=', status FROM totum_system.tasks WHERE id='70000000-0000-0000-0000-000000000001';
\echo == 6 update sem mudar status e update de outro campo: nenhum evento novo
SELECT count(*) AS antes FROM totum_system.task_status_events \gset
UPDATE totum_system.tasks SET status='pendente' WHERE id='70000000-0000-0000-0000-000000000001';
UPDATE totum_system.tasks SET title='T1 renomeada' WHERE id='70000000-0000-0000-0000-000000000001';
SELECT 'novos=', count(*) - :antes FROM totum_system.task_status_events;
\echo == 7 movimento em massa (1 statement, 2 tarefas da org1) gera 2 eventos, actor system (psql direto)
UPDATE totum_system.tasks SET status='em_andamento' WHERE organization_id='11111111-1111-1111-1111-111111111111';
SELECT 'novos=', count(*) - :antes FROM totum_system.task_status_events;
\echo == 8 isolamento: evento da org2 so na org2
UPDATE totum_system.tasks SET status='concluido' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT organization_id, count(*) FROM totum_system.task_status_events GROUP BY 1 ORDER BY 1;
\echo == 9 authenticated e anon nao leem tabela nem view (esperado: permission denied x4)
SET role authenticated; SELECT count(*) FROM totum_system.task_status_events; SELECT count(*) FROM totum_system.task_status_events_feed;
SET role anon; SELECT count(*) FROM totum_system.task_status_events; SELECT count(*) FROM totum_system.task_status_events_feed; RESET role;
\echo == 10 service_role le; view esconde eventos com menos de 2s
SET role service_role; SELECT 'tabela=', count(*) FROM totum_system.task_status_events; SELECT 'feed agora=', count(*) FROM totum_system.task_status_events_feed; RESET role;
SELECT pg_sleep(2.2);
SET role service_role; SELECT 'feed depois de 2s=', count(*) FROM totum_system.task_status_events_feed; RESET role;
\echo == 11 status invalido continua barrado pelo validate_task_status e nao gera evento
UPDATE totum_system.tasks SET status='nao_existe' WHERE id='70000000-0000-0000-0000-000000000002';
\echo == 12 excluir tarefa preserva eventos
DELETE FROM totum_system.tasks WHERE id='70000000-0000-0000-0000-000000000002';
SELECT 'eventos da tarefa excluida=', count(*) FROM totum_system.task_status_events WHERE task_id='70000000-0000-0000-0000-000000000002';
\echo == 13 falha forcada no insert do evento (constraint) nao bloqueia o update
ALTER TABLE totum_system.task_status_events ADD CONSTRAINT tmp_break CHECK (to_status <> 'pausado') NOT VALID;
UPDATE totum_system.tasks SET status='pausado' WHERE id='70000000-0000-0000-0000-000000000001';
SELECT 'status salvo=', status FROM totum_system.tasks WHERE id='70000000-0000-0000-0000-000000000001';
ALTER TABLE totum_system.task_status_events DROP CONSTRAINT tmp_break;
