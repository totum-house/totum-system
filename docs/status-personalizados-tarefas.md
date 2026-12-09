# Status personalizados de tarefas (colunas do Kanban)

## O que faz

Em `/tarefas`, no Kanban, quem é **admin**, **diretor** ou **master** vê:

- botão **+ Nova coluna** no fim do quadro;
- menu `⋯` em cada coluna: **Renomear / cor**, **Mover para a esquerda/direita** e, só nas colunas personalizadas, **Excluir coluna**.

Os demais cargos veem e usam as colunas (arrastar tarefa, mover em massa, selecionar no detalhe), mas não gerenciam.

As 4 colunas padrão (Pendente, Em andamento, Pausado, Concluído) podem ser renomeadas, recoloridas e reordenadas, mas não excluídas: "Concluído" dispara o diálogo de conclusão e a barra de progresso, e o código referencia essas chaves. "Arquivado" não é coluna e continua fixo (usado pela edge function `archive-tasks`).

## Modelo de dados

| Peça | Onde |
|---|---|
| Tabela `totum_system.task_statuses` | `organization_id`, `key` (imutável), `label`, `color` (hex), `position`, `is_system` |
| Permissão | função `can_manage_task_statuses()` = master OU `has_role('admin')` OU `has_role('diretor')`. Usada nas policies de INSERT/UPDATE/DELETE e pelo front via RPC |
| Leitura | qualquer membro da organização (mesma regra de tenant de `tasks`) |
| `tasks.status` | passou de ENUM para `text`. Trigger `validate_task_status` aceita os 5 valores de sistema ou um status personalizado da **mesma** organização da tarefa |
| Exclusão | trigger `guard_task_status_change` bloqueia excluir status padrão, status com tarefas, e alterar `key`/organização |

Organização sem nenhuma linha em `task_statuses` continua vendo as 4 colunas padrão: o front completa com os defaults (`src/lib/taskStatuses.ts`). Não há seed por tenant.

## Aplicar em produção

> **Status: aplicada em 2026-12-09** no `supa-core-db` via script na VPS (`docker exec supa-core-db psql ... --single-transaction`). Backup: `/root/backup_tasks_status_20261209-144806.dump` e tabela `totum_system._bkp_tasks_status_20261209` (snapshot `id, status`; pode ser removida após validação). Conferência: `tasks.status` = `text`, 0 de 741 tarefas com status alterado, `task_statuses` e as 3 funções criadas.

1. Backup (o projeto tem a regra de backup antes de mexer em produção):
   ```bash
   pg_dump --schema=totum_system --table=totum_system.tasks -Fc -f tasks_antes_status.dump "$DATABASE_URL"
   ```
2. Rodar `supabase/migrations/20261209120000_custom_task_statuses.sql` no `supa-core-db` (schema `totum_system`).
3. Conferir:
   ```sql
   SELECT data_type FROM information_schema.columns
   WHERE table_schema = 'totum_system' AND table_name = 'tasks' AND column_name = 'status';  -- text
   SELECT status, count(*) FROM totum_system.tasks GROUP BY 1;  -- mesmos números de antes
   ```
4. Só então fazer merge do front (o front antigo continua funcionando com o banco novo; o front novo com o banco antigo dá erro ao ler `task_statuses`, mas cai nas 4 colunas padrão).

Testado num Postgres 16 descartável com a baseline + migrations: gestor recebe erro de RLS ao criar, diretor e admin criam/renomeiam, admin de outra organização não enxerga nem grava, tarefa recusa status inexistente ou de outra organização, exclusão com tarefas é recusada.

## Rollback

Só é possível voltar ao ENUM depois de tirar as tarefas dos status personalizados:

```sql
BEGIN;
UPDATE totum_system.tasks SET status = 'pendente'
 WHERE status NOT IN ('pendente','em_andamento','pausado','concluido','arquivado');
DROP TRIGGER validate_task_status ON totum_system.tasks;
DROP FUNCTION totum_system.validate_task_status();
ALTER TABLE totum_system.tasks ALTER COLUMN status DROP DEFAULT;
ALTER TABLE totum_system.tasks ALTER COLUMN status TYPE totum_system.task_status USING status::totum_system.task_status;
ALTER TABLE totum_system.tasks ALTER COLUMN status SET DEFAULT 'pendente'::totum_system.task_status;
DROP TABLE totum_system.task_statuses;
DROP FUNCTION totum_system.guard_task_status_change();
DROP FUNCTION totum_system.can_manage_task_statuses();
DROP INDEX IF EXISTS totum_system.idx_tasks_organization_status;
COMMIT;
NOTIFY pgrst, 'reload schema';
```

## Fora do escopo

- `projects.status` e `subtasks.status` continuam no ENUM (subtarefas só aceitam status padrão).
- Relatórios e dashboards que contam por status (`em_andamento`, `concluido`) não somam colunas personalizadas: uma tarefa numa coluna personalizada conta como "não concluída".
- Mover em massa ou excluir coluna movendo tarefas para "Concluído" não abre o diálogo de conclusão (mesmo comportamento que o "Mover para..." em massa já tinha).
