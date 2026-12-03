# BUGS.md — Totum System
> Vibe Coding Totum v3.0 · Atualizado: 2026-11-03

## 🔴 CRÍTICOS (resolver antes de qualquer release)

| # | Status | Arquivo | Problema | Commit fix |
|---|---|---|---|---|
| B-001 | ✅ RESOLVIDO | `src/services/asaasService.ts` | URL Supabase hardcoded apontando para projeto antigo (`sugulxjfkhibuddmoyzr`) | `8de4f1a` |
| B-002 | ✅ RESOLVIDO | `src/index.css` | `@import` Google Fonts após diretivas `@tailwind` causava warning de build | `364bbbb` |
| B-003 | ✅ RESOLVIDO | Supabase RLS | Recursão infinita na policy `user_roles` — causava sidebar incompleta para todos os usuários | Fixado via SQL |
| B-004 | ✅ RESOLVIDO | `src/contexts/AuthContext.tsx` | Segundo `AuthProvider` duplicado nunca montado — 9 arquivos importavam contexto errado | `408315d` |
| B-005 | ✅ RESOLVIDO | `src/components/layout/AppSidebar.tsx` | `window.location` em vez de `useLocation()` — sidebar não reativava ao trocar rota | `408315d` |
| B-006 | ✅ RESOLVIDO | `src/pages/Tasks.tsx` | Filter short-circuit: `return true` em `responsibleFilter` bypassa filtros de status/prioridade | `408315d` |
| B-007 | ✅ RESOLVIDO | `src/hooks/useAuth.tsx` | `.single()` crashava com `PGRST116` quando profile não existia | `408315d` |
| B-008 | ✅ RESOLVIDO | `src/App.tsx` | 2.5MB bundle único — sem code splitting | `c15595d` |
| B-009 | ✅ RESOLVIDO | `src/stark-api/node_modules/` | 2187 arquivos binários (~65MB) trackeados no git | `948c250c` |
| B-010 | ✅ RESOLVIDO | 23 arquivos `* 2.*` | Duplicatas byte-identical causavam 695+ erros de lint e risco de import errado | `bd676aeb` |
| B-024 | ✅ RESOLVIDO | Supabase RLS | Policies de filhos de tarefas/checklists e storage `task-attachments` tinham inserts amplos para `authenticated` | Hotfix remoto `20260513_remote_task_child_rls_hotfix.sql` |
| B-026 | ✅ RESOLVIDO | `src/pages/NewClient.tsx`, `src/pages/EditClient.tsx` | Cadastro/edição de cliente quebrava com `Could not find the 'additional_info' column of 'clients' in the schema cache` — coluna nunca existiu no banco | `supabase/patches/20260804_add_clients_additional_info.sql` |
| B-027 | ✅ RESOLVIDO | `src/pages/Tasks.tsx` | `handleTaskUpdate` não incluía `title`/`responsible_id` no payload de `updateTask` — editar título ou responsável na `TaskDetailDialog` não persistia no Supabase | Ver CHANGELOG [Unreleased] |

## 🔴 CRÍTICOS — drift de schema entre o código e o banco self-hosted (revisão 2026-11-03)

| # | Status | Arquivo | Problema | Prioridade |
|---|---|---|---|---|
| B-038 | ✅ RESOLVIDO 2026-11-04 — patch `supabase/patches/20261103_add_clients_briefing_columns.sql` aplicado em `supa-core-db` (via `20261104_aplicar_todos_B038_B039_B043.sql`); `clients?select=additional_info,company_name` responde 200 | `src/pages/NewClient.tsx`, `src/pages/EditClient.tsx`, `src/hooks/useImportData.ts` | **Ninguém consegue cadastrar/editar/importar cliente.** O formulário envia ~30 colunas (`company_name`, `cnpj`, `contact_name`, `user_id`, `industry`, …, `terms_accepted`) que não existem em `totum_system.clients` no banco de produção (`supa.grupototum.com`), e não envia `name` (NOT NULL). A tabela real tem só as colunas da baseline (`name`, `document`, `segment`, `notes`…). Confirmado por GET no PostgREST: `column clients.company_name does not exist` (42703). O patch de B-026 (`additional_info`) também nunca foi aplicado nesse banco. `QuickAddDialog` funciona porque envia só `name` | Crítica |
| B-039 | ✅ RESOLVIDO 2026-11-04 — código em `main` (PR #20) e os 4 patches aplicados em `supa-core-db` via `20261104_aplicar_todos_B038_B039_B043.sql`; todos os selects reconfirmados com 200 (inclusive `contracts.plans(name)` sem ambiguidade) | `asaasService.ts`, `useAsaas.ts`, `checklistService.ts`, `useContracts.ts`, `useProjectFormData.ts`, `useReports.ts`, `useAdminSettings.ts`, `usePackages.ts`, `Packages.tsx`, `useContractFormData.ts`, `FinancialFormDialog.tsx` | Drift de schema em 9 pontos de query (reconfirmado por GET em produção em 2026-11-03, todos faltando). Decisão (Israel, 2026-11-03): todas as telas em uso. Asaas → patch aditivo + código grava `asaas_id` e resolve o uuid de `asaas_customers` (`asaas_payment_id`/`asaas_subscription_id` viram colunas geradas, webhook intocado); Contratos → patch (`title`, `billing_frequency`, `package_id` sem FK para não ambiguar `plans(name)`); Pacotes → sem patch em `plans` (código usa `price`/`billing_cycle`) + patch em `delivery_model_items` (`plan_id` FK, `sort_order`, `task_type`, `suggested_priority`, `suggested_responsible_id`); Financeiro → patch (`entry_class`, `nature`, `installment_number`, `total_installments`, `created_by`; criar lançamento falhava em prod); Admin → só código (`organization_settings` não existe; `company_settings` filtrado por `organization_id`). `tsc` 90 → 33 erros (restantes pré-existentes, fora do drift: `demoData.ts` 20, null-safety de datas, `marketing_analysis`) | Alta |
| B-043 | ✅ RESOLVIDO 2026-11-04 — patch `20261103_add_delivery_checklist_items_columns.sql` aplicado em `supa-core-db`; `delivery_checklist_items?select=responsible_id,justification,completed_at` responde 200 | `src/services/checklistService.ts`, `src/hooks/useContracts.ts`, `src/hooks/useDeliveryChecklists.ts`, `src/hooks/useClientDeliveries.ts`, `src/pages/Fulfillment.tsx` | Vizinho de B-039 achado na mesma verificação: itens de checklist de entrega eram inseridos com `name`/`responsible_id` e atualizados com `justification`/`completed_at`, mas em produção `delivery_checklist_items` só tem `title`/`status`/`notes`/`sort_order`, e `delivery_checklists.title` é NOT NULL e nunca era enviado — gerar checklist ao ativar contrato falhava. Código passa a enviar `title` nos dois casos; patch aditivo cria `responsible_id`, `justification`, `observation`, `completed_at` | Alta |

## 🟡 PERFORMANCE — achados da revisão 2026-11-03 (dependem de decisão)

| # | Status | Arquivo | Problema | Prioridade |
|---|---|---|---|---|
| B-040 | 🟡 ABERTO | Infra (Coolify/Hostinger) | O banco `supa.grupototum.com` resolve para `2.24.206.161` — Hostinger, **Boston/EUA** (ipinfo). Usuários e a edge da Vercel estão em São Paulo (`gru1`). Cada chamada do navegador ao PostgREST paga ~0,42 s de ida e volta (TCP 0,14 s + TLS 0,28 s medidos), antes de qualquer custo de dados. Mover a VPS para uma região em SP/BR é o maior ganho de latência disponível | Alta |
| B-041 | ✅ RESOLVIDO | `src/hooks/useSupabaseTasks.ts`, `src/hooks/useTaskActivity.ts`, `TaskDetailDialog.tsx` | A listagem carregava `task_comments(*)` e `task_history(*)` de **todas** as tarefas e refazia o fetch completo após cada mutação (inclusive cada drag). Agora: comentários/histórico carregam por tarefa ao abrir o detalhe (`useTaskActivity`); drag/status e exclusão atualizam só o estado local; edição recarrega 1 linha (`refreshTask`); conclusão só refaz a lista se criou tarefas novas. Bônus: comentário do diálogo passa a ser gravado em `task_comments` (antes era só local) | Ver CHANGELOG [Unreleased] |
| B-050 | 🟡 CORRIGIDO NO CÓDIGO, AGUARDA DEPLOY | `src/hooks/useSupabaseTasks.ts`, `src/pages/Tasks.tsx`, `src/lib/checklist.ts` | Checklist adicionado em tarefa existente sumia ao recarregar: o diálogo só alterava o estado local e `handleTaskUpdate` nunca gravava `task_checklist_items` (o `refreshTask` depois do update ainda sobrescrevia com a lista vazia do banco). Fix: `syncChecklist` (delete dos itens removidos + upsert com `sort_order`) chamado antes do update quando o checklist muda; leitura ordena por `sort_order`. Testes em `src/test/checklist.test.ts` | Alta |
| B-051 | 🟡 CORRIGIDO NO CÓDIGO, AGUARDA DEPLOY | `src/lib/dates.ts`, `TaskDetailDialog`, `TaskKanban`, `TaskListView`, `TaskDashboard`, `Tasks.tsx`, `ExecutiveDashboard`, `useExecutiveDashboard`, `ProjectDetailSheet`, `ClientHubPendencies` | Datas de tarefa (`date`, `YYYY-MM-DD`) apareciam 1 dia antes em America/Sao_Paulo: `new Date("2026-11-22")` é meia-noite UTC e exibe 21/11. O valor salvo estava certo (conferido no banco: tarefa Cenova 10/11–22/11 = Notion); no modo edição o input mostrava o valor real, parecendo "+1". Fix: `formatDateOnly`/`isPastDateOnly` leem a data como local; atraso passa a contar só a partir do dia seguinte ao vencimento. Testes em `src/test/dates.test.ts`. Pendente: `ProjectDetailSheet` ainda formata `project.due_date` com `new Date` | Alta |
| B-052 | ✅ RESOLVIDO (migration aplicada 2026-12-03) | `supabase/migrations/20261203190000_add_co_responsibles.sql`, `useSupabaseTasks.ts`, `useProjects.ts`, `useTaskGoals.ts`, `TaskFormDialog.tsx`, `TaskDetailDialog.tsx`, `ProjectFormDialog.tsx`, `TaskGoals.tsx` | Tarefa/projeto/meta só aceitavam 1 responsável (`responsible_id`). Feature pedida: permitir co-responsáveis. Nova migration cria `task_co_responsibles`/`project_co_responsibles`/`task_goal_co_responsibles`/`subtask_co_responsibles` (RLS igual à tabela principal correspondente); `responsible_id` continua existindo sem mudança — zero breaking change em `api-v1` e nas edge functions de geração de tarefas. Frontend (hooks + multi-select na UI) já lê/grava as tabelas novas. Subtarefas, `clients` e `contracts` ficaram de fora (não tinham UI de responsável nem único). **Aplicar:** a migration em `supa.grupototum.com` — ver `docs/co-responsaveis-tarefas.md`. ⚠️ Frontend já está na main e embute `task_co_responsibles` no select de tarefas: sem a migration a lista de tarefas pode falhar. Migration agora inclui GRANTs e reload do PostgREST Migration aplicada em produção (`supa-core-db`) em 2026-12-03: 4 tabelas com RLS ligado, 1 policy cada, GRANT para `authenticated` confirmado | Alta |
| B-049 | ✅ RESOLVIDO 2026-11-24 (aguarda deploy da edge function) | `src/pages/UsersPermissions.tsx`, `supabase/functions/create-user/` | "Novo Usuário" em /usuarios não criava nada: `handleSaveUser` só tratava usuário existente, e para um novo apenas fechava o dialog sem erro. Não havia nenhum caminho de criação por admin (self-signup foi removido e `admin-update-user` só atualiza). Nova edge function `create-user` (só admin/master; organização sempre a do chamador; `is_master` nunca aceito; cria login com senha aleatória, faz upsert do profile e devolve link para o usuário definir a senha, sem depender de SMTP) e o formulário passa a chamá-la, copiando o link. **Aplicar:** `supabase functions deploy create-user` em `supa.grupototum.com` | Alta |
| B-048 | 🟡 CÓDIGO EM PRODUÇÃO (PR #26), FALTA ENV DA VERCEL | `api/tarefas/index.js` | Toda API key nova e ativa recebia 401 "API key inválida ou revogada" em `/api/tarefas`: o client Supabase da função Vercel não definia `db.schema`, então o PostgREST consultava `public.api_keys` (inexistente; a tabela vive em `totum_system`), o erro era descartado e `key` ficava `null`. Fix: `db.schema = SUPABASE_SCHEMA \|\| 'totum_system'` e erro de consulta de chaves vira 500 (não mais 401 enganoso). Testes em `src/test/api-tarefas.test.ts`. Requer `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` da Vercel apontando para o self-hosted | Alta |
| B-047 | ✅ RESOLVIDO 2026-11-24 | `src/components/shared/QuickAddDialog.tsx`, `src/hooks/useRegistryData.ts` | Criar departamento (pelo "+" do formulário de usuário ou em Cadastros → Departamentos) falhava com `Could not find the 'is_active' column of 'departments' in the schema cache`. O código enviava `is_active` para toda tabela de cadastro, mas `departments` não tem a coluna; além disso o insert ia sem `organization_id`, que a policy de RLS da tabela exige. Agora `departments` não recebe `is_active` e recebe o `organization_id` do tenant; ativar/desativar departamento mostra aviso em vez de estourar erro. Sem alteração no banco | Alta |
| B-046 | ✅ RESOLVIDO 2026-11-04 | `src/pages/NewClient.tsx`, `src/hooks/useImportData.ts`, `src/hooks/useSupabaseTasks.ts`, `src/hooks/useDashboard.ts` | Cliente recém-cadastrado não aparecia no seletor de cliente das Tarefas nem na contagem de ativos do Dashboard. O cadastro e a importação gravavam `status = "active"` enquanto o banco (default `ativo`) e essas consultas usam `ativo`. Cadastro e importação passam a gravar `ativo`; Tarefas e Dashboard aceitam `ativo` e `active` para cobrir os clientes já gravados. Legado normalizado em produção em 2026-11-04 com aprovação do Israel: `UPDATE totum_system.clients SET status = 'ativo' WHERE status = 'active'` (2 clientes; agora 18 `ativo`, 0 `active`) | Alta |
| B-045 | ✅ RESOLVIDO 2026-11-04 | `src/pages/Clients.tsx`, `src/hooks/useClients.ts` | Excluir cliente com contratos/tarefas/lançamentos estourava `update or delete on table "clients" violates foreign key constraint "contracts_client_id_fkey"` (FKs de `contracts`, `financial_entries`, `tasks`, `projects`, `task_goals` são NO ACTION, de propósito). Não era permissão: a usuária já tinha `cli_geral.deletar`. Decisão (Israel): sem cascata no banco. O botão Excluir agora conta os vínculos (`countClientLinks`) e, se houver, mostra o diálogo com as quantidades e oferece **Desativar cliente** (soft delete, `status = inativo`); sem vínculos, confirma a exclusão num AlertDialog em vez do `confirm()` nativo | Média |
| B-044 | 🔴 ABERTO | `src/pages/Tasks.tsx` (`handleTaskUpdate`), `TaskDetailDialog.tsx` | Subtarefas e itens de checklist adicionados/alterados no diálogo de detalhe **nunca são persistidos**: `handleTaskUpdate` envia só campos da tabela `tasks`; nenhum insert em `subtasks`/`task_checklist_items` existe fora de `completeTask`. O usuário vê a alteração até fechar o diálogo e perde ao recarregar. Pré-existente (achado durante B-041) | Alta |
| B-042 | 🟡 ABERTO | `supabase/migrations/...baseline` | Só 2 `CREATE INDEX` em todo o schema. Filtros frequentes sem índice: `tasks(organization_id, status)`, `tasks(responsible_id)`, `task_comments(task_id)`, `task_history(task_id)`, `subtasks(task_id)`, `clients(organization_id)`, `financial_entries(organization_id, due_date)` | Média |

## 🔴 CRÍTICOS — achados da auditoria de permissões (2026-08-10, ver `docs/PERMISSION_MATRIX.md`)

| # | Status | Arquivo | Problema | Prioridade |
|---|---|---|---|---|
| B-028 | 🔴 ABERTO | `src/App.tsx` (`ProtectedRoutes`) | Nenhuma rota é protegida por permissão — só por sessão. Qualquer usuário autenticado acessa `/admin`, `/usuarios`, `/dashboard-executivo` etc. digitando a URL direta, independente de role/permissão. O filtro de menu (`AppSidebar`) é só cosmético/de descoberta | Crítica |
| B-029 | 🔴 ABERTO | RLS de `tasks`, `clients`, `financial_entries`, `projects`, `contracts` | Policies de INSERT usam `WITH CHECK (true)` — não valida que o `organization_id` inserido bate com a org do usuário. Em tese permite inserir registros com `organization_id` de outra organização | Alta |
| B-030 | ✅ RESOLVIDO | `src/hooks/usePermissions.ts` | `isAdmin` passa a usar a RPC `is_admin()` (mesma fonte das RLS policies) + `profile.is_master` síncrono; string match vira só fallback até a RPC responder | `3ae655ca` |
| B-031 | 🟡 ABERTO | RLS de `user_roles` | Qualquer membro autenticado da mesma org pode ler/editar `user_roles` de qualquer outro membro (policy "Tenant isolation" não restringe por role, só por org) | Alta |
| B-032 | 🟡 ABERTO | RLS de `profiles` (UPDATE) | Policy `Users update own profile` permite ao próprio usuário editar seu profile sem restringir colunas — em tese permite alterar `role_id`/`is_master` | Alta |
| B-033 | 🟢 ABERTO | Tabela `roles` (RLS) | Sem `organization_id` — todas as organizações compartilham o mesmo espaço de leitura de `roles` (`SELECT USING (true)`) | Média |
| B-034 | 🟢 ABERTO | Funções SQL `has_permission()`/`get_user_permissions()` | Existem no schema mas não são referenciadas por nenhuma `CREATE POLICY` — o sistema de permissões granulares (`roles.permissions`) não é enforced no banco, só no client (`usePermissions.ts`), que pode ser contornado por chamadas diretas à API | Média |

## 🟡 ALTOS — achados da auditoria api-v1/agentes (2026-08-10, ver `docs/AGENTS_API_AUDIT.md`)

| # | Status | Arquivo | Problema | Prioridade |
|---|---|---|---|---|
| B-035 | 🟡 ABERTO | `supabase/functions/api-v1/`, `api/tarefas/index.js` | Dois endpoints paralelos para o mesmo propósito (agentes externos), com contratos de resposta diferentes (RFC 7807 vs envelope custom), superfícies diferentes (projects+tasks vs só tasks) e nenhum consumidor real identificado no repo. `api-v1` não tem documentação em `docs/` | Média |
| B-036 | 🟡 ABERTO | `supabase/functions/api-v1/index.ts` (catch global) | Erro 500 expõe `String(e)` no campo `detail` da resposta RFC 7807 — pode vazar detalhes internos de erro | Média |
| B-037 | 🟢 ABERTO | `api-v1` e `api/tarefas` | Nenhum rate limiting em nenhum dos dois endpoints autenticados por API key | Baixa |

## 🟡 ALTOS (esta sprint)

| # | Status | Arquivo | Problema | Prioridade |
|---|---|---|---|---|
| B-011 | 🔴 ABERTO | `tsconfig.app.json` | `strict: false`, `noImplicitAny: false` — toda salvaguarda TypeScript desligada | Alta |
| B-012 | 🔴 ABERTO | `src/pages/AgenteDetail.tsx` | God Component 756 LOC: UI + gráficos + state + Supabase | Alta |
| B-013 | 🔴 ABERTO | `src/components/ui/sidebar.tsx` | 637 LOC monolítico | Alta |
| B-014 | 🔴 ABERTO | `src/services/asaasService.ts` | 615 LOC — **No-Fly Zone** | Alta |
| B-015 | ✅ RESOLVIDO | `src/components/tasks/TaskGoals.tsx:67` | `useEffect` com deps incompletas (`fetchGoals` fora do array) | `fetchGoals` movido para `useCallback`, incluído nas deps do `useEffect` — Rodada 1 |
| B-016 | ✅ RESOLVIDO (achado obsoleto) | `src/components/financial/FinancialFormDialog.tsx:46` | Já tinha `[open]` nas deps — descrição do bug não correspondia ao código auditado em 2026-08-10 | — |
| B-017 | ✅ RESOLVIDO (achado obsoleto) | — | `src/components/clients/ClientFormDialog.tsx` não existe no repositório; equivalente funcional (`src/pages/NewClient.tsx:229`) já trata erro do Supabase | — |
| B-018 | ✅ RESOLVIDO (achado obsoleto) | `supabase/functions/asaas-webhook/index.ts:21` | Já valida `asaas-access-token` fail-closed contra `asaas_config.webhook_token`. Asaas não oferece HMAC — o controle correto pro provedor já está implementado | — |
| B-019 | ✅ RESOLVIDO | `package.json` | `xlsx@0.18.5` (Prototype Pollution, sem fix upstream) substituído por `exceljs@4.4.0` em `src/hooks/useImportData.ts` — único consumidor no repo | Rodada 1 |
| B-025 | ✅ RESOLVIDO (achado obsoleto) | `supabase/migrations/` | Migrations já consolidadas em baseline único (`00000000000000_baseline_totum_system.sql`, commit `03eeddd5`). Bloqueador real era outro — ver B-028 | — |

## 🟢 MÉDIOS (próximas semanas)

| # | Status | Localização | Problema |
|---|---|---|---|
| B-020 | 🟡 ABERTO | `src/pages/DataImport.tsx` | Heights fixas (`h-[400px]`) quebram mobile |
| B-021 | 🟡 ABERTO | `src/hooks/useDashboardData.ts:93-123` | 11× `as unknown as Type[]` — casting duplo inseguro |
| B-022 | 🟡 ABERTO | `tailwind.config.ts:114` | `require()` style import — 1 erro de lint |
| B-023 | ✅ RESOLVIDO | ~~`src/services/embeddingService.ts:17`~~ | TODO antigo de OpenAI Embedding API não implementado — arquivo não existe mais no repositório (removido em limpeza anterior de código morto) |

## 📌 COMO REGISTRAR NOVOS BUGS

```
| B-XXX | 🔴 ABERTO | arquivo:linha | Descrição clara do problema | Prioridade |
```

Status: `🔴 ABERTO` → `🟡 EM ANDAMENTO` → `✅ RESOLVIDO`
