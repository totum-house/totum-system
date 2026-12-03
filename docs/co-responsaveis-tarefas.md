# Co-responsáveis em Tarefas, Projetos e Metas — Handoff

> Criado: 2026-12-03 · Branch `claude/supabase-anon-key-mismatch-qkfkwu` · Ver B-052 em `BUGS.md`

## O que foi pedido

Permitir mais de um usuário responsável por uma tarefa (e, por extensão, projeto e meta),
em vez do único `responsible_id` que existia em cada entidade.

## Decisão de escopo (tomada com Israel antes de implementar)

1. **Escopo:** `tasks`, `projects` e `task_goals`. `subtasks` entra só com o schema do
   banco pronto — hoje não existe nenhuma UI de responsável (nem único) em subtarefas,
   então a UI de co-responsável para subtarefas fica de fora desta entrega.
   `clients` e `contracts` ficaram de fora: também não tinham UI editável de responsável
   hoje (só filtro em `clients`, auto-set em `contracts`), então entrariam como feature
   nova do zero, não como extensão — decidido não fazer nesta entrega.
2. **Modelo:** o responsável principal (`responsible_id`) continua existindo e
   funcionando exatamente como antes em `tasks`/`projects`/`task_goals`. Co-responsáveis
   são uma tabela de junção adicional por entidade — zero breaking change em
   `api-v1`, nas edge functions de geração de tarefas (`generate-tasks`,
   `generate-recurring-tasks`, `generate-checklists`) e nos relatórios/dashboards que já
   leem `responsible_id`.
3. **API pública:** `api-v1` continua só com `responsible_id`. Co-responsáveis não
   são expostos nela nesta entrega.

## O que foi implementado (neste repositório)

### Banco de dados — **requer ação manual, ver abaixo**

Nova migration `supabase/migrations/20261203190000_add_co_responsibles.sql`, com 4
tabelas de junção:

- `totum_system.task_co_responsibles` (`task_id`, `user_id`, `organization_id`)
- `totum_system.project_co_responsibles` (`project_id`, `user_id`, `organization_id`)
- `totum_system.task_goal_co_responsibles` (`task_goal_id`, `user_id`, `organization_id`)
- `totum_system.subtask_co_responsibles` (`subtask_id`, `user_id`, `organization_id`) —
  schema pronto, sem UI (ver decisão de escopo acima)

RLS: `task_co_responsibles` e `subtask_co_responsibles` usam
`totum_system.can_access_task(...)`, igual aos demais satélites de `tasks`
(`subtasks`, `task_checklist_items`, `task_comments`, `task_history`).
`project_co_responsibles` e `task_goal_co_responsibles` usam a mesma política
"Tenant isolation" por `organization_id` já aplicada a `projects`/`task_goals`.

### Frontend

- `src/integrations/supabase/types.ts` — tipos das 4 tabelas novas (adicionados à mão;
  não há acesso de banco nesta sessão para rodar `generate_typescript_types`).
- `src/components/tasks/taskData.ts` — `Task.coResponsibles?: { id, name, avatarUrl? }[]`.
- `src/hooks/useSupabaseTasks.ts` — `TASK_SELECT` passa a trazer
  `task_co_responsibles(user_id)`; nova função `syncTaskCoResponsibles(taskId, userIds)`
  (diff: remove quem saiu, insere quem entrou).
- `src/components/tasks/TaskFormDialog.tsx` e `TaskDetailDialog.tsx` — campo
  "Co-responsáveis" (multi-select, reaproveita `MultiSelect.tsx`) ao lado do campo
  "Responsável".
- `src/pages/Tasks.tsx` — `handleTaskUpdate` grava os co-responsáveis antes do
  `updateTask`, igual já fazia com o checklist.
- `src/components/tasks/TaskKanban.tsx` e `TaskListView.tsx` — badge "+N" ao lado do
  avatar do responsável principal (tooltip com os nomes). `TaskCalendar.tsx` — nomes
  no tooltip do evento (card do calendário é pequeno demais para um badge).
- `src/hooks/useProjects.ts` — `addProject`/`updateProject` aceitam
  `co_responsible_ids?: string[]` no payload (campo removido antes do insert/update em
  `projects`, gravado em `project_co_responsibles`).
- `src/components/projects/ProjectFormDialog.tsx` — mesmo campo "Co-responsáveis".
- `src/hooks/useTaskGoals.ts` — `createGoal`/`updateGoal` recebem um 2º parâmetro
  `coResponsibleIds`. Semântica de meta é diferente de tarefa/projeto: aqui
  `responsible_id` já era um **filtro** ("conta só tarefas deste responsável"), não um
  "dono" da meta — então co-responsável estende esse filtro: tarefas de qualquer um dos
  usuários (principal + co-responsáveis) passam a contar para o progresso da meta.
- `src/components/tasks/TaskGoals.tsx` — campo "Co-responsáveis" só aparece quando um
  responsável principal está selecionado (sem responsável = meta já é "todos", não faz
  sentido ter co-responsável nesse caso).

### Verificado nesta sessão

- `npm run build` ✅
- `npx tsc --build --noEmit tsconfig.app.json` — mesma contagem de erros de antes das
  mudanças (pré-existentes, documentados em `BUGS.md`/`CLAUDE.md`); zero erro novo.
- `npm run lint` — **482 problems antes e depois**, idêntico; zero problema novo.

## ✅ Aplicada em produção — 2026-12-03

Aplicada no container `supa-core-db` (VPS Nova) com
`docker exec -i supa-core-db psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 -1 < migration.sql`
(transação única). Verificação: as 4 tabelas `*_co_responsibles` existem com
`relrowsecurity = t`, 1 policy cada e `has_table_privilege('authenticated', ..., 'INSERT') = t`.
Obs.: o container do Postgres do supa se chama `supa-core-db`, não `supabase-db`.

## ⚠️ Atualização 2026-12-03 (revisão pré-aplicação)

- O PR #30 foi mergeado na `main` **antes** da migration existir no banco. O
  `TASK_SELECT` embute `task_co_responsibles(user_id)` na query de tarefas, então
  enquanto a tabela não existir o PostgREST tende a falhar a query inteira: a lista
  de tarefas pode estar quebrada em produção até a migration ser aplicada.
- A migration original não tinha `GRANT` para `authenticated`/`service_role` nem
  `NOTIFY pgrst, 'reload schema'`. Como a baseline foi dumpada sem privilégios, as
  tabelas poderiam nascer com RLS correto e ainda assim devolver 42501. Os dois
  foram adicionados ao fim da migration.
- Script de aplicação com pré-checagem, transação única e verificação:
  `aplicar-co-responsaveis.sh` (pasta vps-totum do Rael). Sem argumento só checa;
  com `--aplicar` aplica.

## O que falta — ação manual no servidor (No-Fly Zone: banco de dados)

Esta sessão não tem acesso de execução ao Postgres self-hosted
(`supa.grupototum.com` / `supa-core.grupototum.cloud`) — só ao repositório. Falta:

1. **Aplicar a migration** `supabase/migrations/20261203190000_add_co_responsibles.sql`
   em produção (via `supabase db push`, ou rodando o SQL direto no servidor/Studio).
2. **Conferir RLS**: depois de aplicada, um `SELECT` autenticado em
   `task_co_responsibles`/`project_co_responsibles`/`task_goal_co_responsibles` deve
   devolver só linhas de tarefas/projetos/metas da própria organização (mesmo
   comportamento de `subtasks`/`task_checklist_items` para tasks, e de
   `projects`/`task_goals` para os outros dois).
3. Depois de aplicada, o frontend já funciona sem redeploy adicional — o código já
   está pronto para consumir as tabelas novas; só falta elas existirem no banco.

## O que foi conscientemente deixado de fora

- UI de co-responsável em **subtarefas** (schema pronto, sem UI — ver decisão de
  escopo).
- UI de responsável (único ou múltiplo) em **clients** e **contracts** (não existia
  antes, feature nova para outra entrega).
- Co-responsáveis na **API pública `api-v1`** (continua só `responsible_id`).
- Co-responsáveis no **ranking "por Responsável"** do `TaskDashboard` (continua
  contando só o responsável principal, pra não ambiguar "de quem é a tarefa" num
  gráfico que hoje assume 1 responsável por linha).
