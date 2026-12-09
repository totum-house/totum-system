# Plano: eventos e webhooks de tarefas para agentes

> Escrito em 2026-12-09. Para ser executado por um agente (Sonnet) em sessão nova, um PR por vez.
> Dono e aprovador: Israel (Rael). Recurso interno, só para a Totum.

## 0. Como usar este plano (leia antes de qualquer coisa)

Você é o agente executor. Regras que valem para todos os PRs:

1. **Um PR por vez, na ordem** (PR 0, PR 1, PR 2, PR 3). Não comece o próximo antes do anterior estar mergeado e, quando houver migration, aplicado em produção pelo Israel.
2. **Projeto em PRODUÇÃO.** Leia `CLAUDE.md` inteiro. Migrations, RLS e edge functions são No-Fly Zone: você escreve, mostra ao Israel e **espera o "pode" dele antes de commitar** os arquivos em `supabase/migrations/`. Os PRs 1 e 2 têm esse portão.
3. **Você nunca aplica nada em produção.** Você não tem acesso ao banco. Quem aplica é o Israel, na VPS, com o script que você entrega (seção 8).
4. **O SQL já está pronto e testado** em `docs/plano-eventos-webhooks/sql/`. Copie, não reescreva. Se achar que precisa mudar algo no SQL, pare, explique o motivo ao Israel e rode de novo os testes de SQL antes de propor.
5. **Antes de cada commit:** `npm run build`, `npx vitest run` e `npx tsc --noEmit -p tsconfig.app.json` (hoje são 33 erros antigos; o número não pode subir e nenhum pode estar em arquivo que você tocou). Rode `npx eslint` só nos arquivos que você criou ou alterou.
6. **Branch:** crie `claude/<assunto>-$(date +%s)$RANDOM` a partir de `origin/main` para cada PR. Abra o PR como rascunho. Nunca force-push.
7. **Documente:** cada PR atualiza `CHANGELOG.md` (seção `[Unreleased]`) e, quando corrigir bug, `BUGS.md` (use o próximo número livre de `B-xxx`).
8. **Segredos:** nunca escreva chave, token ou segredo em arquivo, commit, PR ou chat. Nunca peça ao Israel para colar a service_role key.
9. **Texto:** escreva em português direto. Nunca use o caractere travessão longo em texto nenhum (chat, docs, commits, PR).
10. **Comandos para o Israel:** sempre com valores reais, prontos para copiar. Nunca deixe marcador do tipo `NOME_DO_CONTAINER` para ele trocar. O container do banco é `supa-core-db`.
11. Se algo do plano não bater com o que você encontrar no repo, pare e pergunte. Não improvise em área crítica.

Contexto fixo:

- Stack: Vite + React + TS, Supabase self-hosted (`supa.grupototum.com`, schema `totum_system`), deploy na Vercel (push em `main` publica).
- Organização da Totum: `c3d8f5a2-1b4e-4f9c-8e7d-6a5b2c1d0e9f`.
- Funções Vercel ficam em `api/` (ESM, `"type": "module"`). Hoje só existe `api/tarefas/index.js`.
- Variáveis já existentes na Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_SCHEMA` (opcional).

## 1. Diagnóstico da API hoje (pesquisa e testes de 2026-12-09)

O que foi feito: leitura completa de `api/tarefas/index.js`, `supabase/functions/api-v1/index.ts`, `supabase/functions/generate-api-key/index.ts`, `docs/api-tarefas.md`, `docs/AGENTS_API_AUDIT.md`, schema de `api_keys` e triggers da baseline; sonda automatizada no handler; suíte atual (44 testes, todos verdes); protótipo dos dois SQLs num Postgres descartável.

| # | Achado | Como foi confirmado | Gravidade | Onde resolve |
|---|---|---|---|---|
| 1 | `/api/tarefas` recusa status personalizado em POST e PATCH: `validateFields` compara com lista fixa de 5 valores. Um agente não consegue mover tarefa para "Refazer/Alterar". | Teste: `PATCH {status:"refazer_alterar_m02o5"}` devolve 400 `validation_error` | Alta (bloqueia o caso de uso) | PR 0 |
| 2 | Não existe rota para o agente descobrir as colunas (chaves e nomes) da organização. | Leitura do código | Alta | PR 0 |
| 3 | A API é só "puxar": não há eventos, webhooks nem filtro `atualizado_desde`. Um agente conectado por API key **não recebe aviso nenhum** quando uma tarefa muda de coluna. | Leitura do código | Alta | PR 1 e PR 2 |
| 4 | Nenhum registro confiável de mudança de status no banco. `task_history` é gravado pelo front, então mudanças por API e por edge function não aparecem lá. | Leitura de `useSupabaseTasks.ts` e das edge functions | Média | PR 1 |
| 5 | Não dá para saber quem mudou (usuário, API key ou sistema). Sem isso, um agente que move tarefa recebe o próprio evento e pode entrar em loop. | Desenho | Alta para multiagente | PR 1 |
| 6 | Duas APIs paralelas (`/api/tarefas` na Vercel e `api-v1` como edge function) com contratos diferentes (B-035). | Auditoria existente | Média | Decisão: tudo novo vai em `/api/*`; `api-v1` fica congelada |
| 7 | `api-v1` vaza `String(e)` no erro 500 (B-036) e trata falha de infraestrutura na consulta da chave como 401. | Leitura do código | Média | Fora deste plano |
| 8 | Sem rate limit em nenhuma das duas (B-037). | Auditoria existente | Baixa para uso interno | Fora deste plano |
| 9 | `PATCH` sem nenhum campo além do `id` responde 200 "atualizada" no teste com banco falso. Em produção o comportamento depende do PostgREST. | Sonda | Baixa | Fora deste plano |
| 10 | `docs/api-tarefas.md` ainda lista só os 5 status fixos. | Leitura | Baixa | PR 0 |
| 11 | Na baseline só `api_keys` tem trigger de `updated_at`. Se em produção `tasks.updated_at` não for atualizado por trigger, um filtro "alterado desde" seria furado. Por isso o plano usa tabela de eventos e não `updated_at`. | `grep CREATE TRIGGER` na baseline (hipótese sobre produção, não verificada) | Informativo | PR 1 |

O que está bom e deve ser preservado: autenticação por API key com hash sha256, escopos `read`/`write`, organização sempre derivada da chave, allowlist de campos, erro de infraestrutura virando 500, soft delete.

## 2. Decisões de arquitetura

1. **O banco é a fonte dos eventos.** Um trigger em `tasks` grava em `task_status_events` toda mudança real de status. Motivo: é o único ponto por onde passam todas as origens (Kanban, lista, mover em massa, excluir coluna, `/api/tarefas`, `api-v1`, edge functions de arquivamento e recorrência, SQL manual).
2. **Notificar nunca pode travar o Kanban.** Os triggers engolem qualquer erro e emitem `WARNING`. Mover tarefa funciona mesmo que a tabela de eventos, o pg_net ou o dispatcher estejam quebrados. Testado.
3. **Duas formas de consumir, mesmo formato de evento:**
   - Puxar: `GET /api/tarefas/eventos?desde=<cursor>` (serve para qualquer agente, inclusive sem endereço público).
   - Empurrar: webhook com assinatura HMAC e retentativas (precisa de URL https pública do lado do agente).
4. **O dispatcher é uma função Vercel** (`/api/webhooks/dispatch`), não SQL. Motivo: a lógica de assinar, enviar e tratar resposta fica em JavaScript testável com vitest. O banco só guarda a fila e decide o backoff.
5. **Quem acorda o dispatcher:** o banco, via `pg_net`, uma vez por transação. Para as retentativas, uma varredura a cada minuto (pg_cron, ou um workflow do n8n se o pg_cron não existir). Sem `pg_net` nada quebra: as entregas esperam a varredura.
6. **Padrão de assinatura: Standard Webhooks** (headers `webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`; conteúdo assinado `id.timestamp.corpo`; segredo `whsec_<base64>`). Motivo: tem biblioteca pronta em várias linguagens e o n8n verifica com 5 linhas. A função de assinatura deste plano foi conferida contra o vetor de teste oficial.
7. **Retentativas:** 1 tentativa imediata e mais 5 (após 1 min, 5 min, 30 min, 2 h, 5 h). A 6ª falha encerra a entrega (`dead`). HTTP 410 desativa a assinatura. Sucesso é qualquer 2xx. Redirecionamento não é seguido.
8. **Recurso só da Totum:**
   - Pela interface, só usuário master vê e gerencia webhooks (RLS).
   - Pela API, as rotas `/api/webhooks*` só respondem para organizações listadas na variável `WEBHOOKS_ALLOWED_ORG_IDS`.
   - Os eventos em si são gravados para todas as organizações (custo de bytes por movimento). Isso deixa o recurso pronto caso um dia vire produto, sem migração de dados.
9. **Ator do evento:** `user` (JWT de usuário), `api_key` (a rota manda o header `x-totum-api-key-id`, aceito só quando a requisição é `service_role`, então usuário logado não consegue forjar) ou `system` (edge functions, SQL direto). Testado.
10. **Segredo do webhook fica em texto no banco** (é necessário para assinar). Proteção: a coluna `secret` não tem grant para `authenticated`; o segredo aparece uma única vez, na criação.

Alternativas descartadas e por quê:

- *Supabase Realtime para os agentes:* exige cliente websocket sempre conectado e credencial de banco no agente. Pior para agente de terceiros.
- *Disparar o webhook direto do trigger com pg_net, sem fila:* sem retentativa, sem registro de falha.
- *Dispatcher todo em SQL (pg_net + pg_cron):* funciona, mas a assinatura dependeria de como o pg_net serializa o corpo e a lógica ficaria difícil de testar.
- *Versão enxuta (contraponto honesto):* como o uso é interno, daria para parar no PR 1 e deixar o n8n consultando `GET /api/tarefas/eventos` a cada minuto e distribuindo para os agentes. Entrega 80% do valor com um terço do código. O PR 2 só se paga se a Totum quiser aviso em segundos e sem depender do n8n. Decisão do Israel antes de começar o PR 2.

## 3. Contratos

### 3.1 Formato do evento (igual no polling e no corpo do webhook)

```json
{
  "id": "evt_1234",
  "type": "task.status_changed",
  "timestamp": "2026-12-10T14:03:22.123456+00:00",
  "data": {
    "event_id": 1234,
    "organization_id": "c3d8f5a2-1b4e-4f9c-8e7d-6a5b2c1d0e9f",
    "task": {
      "id": "uuid", "title": "texto",
      "client_id": "uuid", "project_id": null, "responsible_id": "uuid"
    },
    "from": { "status": "em_andamento", "label": "Em andamento" },
    "to": { "status": "refazer_alterar_m02o5", "label": "Refazer/Alterar" },
    "actor": { "type": "user", "user_id": "uuid", "api_key_id": null }
  }
}
```

- `status` é a chave imutável da coluna; `label` é o nome no momento do evento (colunas podem ser renomeadas depois).
- Arquivar uma tarefa é um evento com `to.status = "arquivado"`.
- Criar tarefa **não** gera evento (só mudança de status). Excluir tarefa também não.
- Não há garantia de ordem entre retentativas. Quem consome deve usar `data.event_id` para ordenar e para ignorar repetidos.

### 3.2 Rotas novas

| Rota | PR | Escopo | O que faz |
|---|---|---|---|
| `GET /api/tarefas/status` | 0 | read | Lista as colunas da organização, na ordem do Kanban |
| `GET /api/tarefas/eventos` | 1 | read | Eventos depois de um cursor |
| `GET /api/webhooks` | 2 | write + org liberada | Lista assinaturas (sem o segredo) |
| `POST /api/webhooks` | 2 | write + org liberada | Cria assinatura; devolve o segredo uma única vez |
| `PATCH /api/webhooks` | 2 | write + org liberada | Altera `name`, `url`, `is_active` |
| `DELETE /api/webhooks` | 2 | write + org liberada | Remove assinatura |
| `POST /api/webhooks/testar` | 2 | write + org liberada | Enfileira um `webhook.ping` |
| `POST /api/webhooks/dispatch` | 2 | header `x-dispatch-secret` | Processa a fila. Não usa API key |

Todas (menos `dispatch`) usam o envelope atual: `{ success, data, error, message }` e, em listas, `meta`.

### 3.3 Headers do webhook enviado

```
Content-Type: application/json
User-Agent: Totum-Webhooks/1.0
webhook-id: evt_1234            (ou ping_<id da entrega> no teste)
webhook-timestamp: 1765375402   (segundos Unix do envio)
webhook-signature: v1,<base64 de HMAC-SHA256(chave, "webhook-id.webhook-timestamp.corpo")>
```

A chave do HMAC é o segredo sem o prefixo `whsec_`, decodificado de base64.

## 4. PR 0: a API aceita colunas personalizadas

**Objetivo:** um agente consegue listar as colunas e mover tarefa para qualquer uma. Só JavaScript, sem banco. Não é No-Fly Zone.

**Branch:** `claude/api-status-personalizados-<sufixo>`

### Arquivos

| Ação | Arquivo |
|---|---|
| Criar | `api/_lib/core.js` (cliente Supabase, auth e respostas, extraídos de `api/tarefas/index.js`) |
| Criar | `api/_lib/statuses.js` |
| Criar | `api/tarefas/status.js` |
| Alterar | `api/tarefas/index.js` (importa de `_lib`, valida status por formato, traduz erro do trigger) |
| Alterar | `src/test/api-tarefas.test.ts` (novos casos) |
| Criar | `src/test/api-statuses.test.ts` |
| Alterar | `docs/api-tarefas.md`, `CHANGELOG.md`, `BUGS.md` |

Arquivos e pastas com `_` no início dentro de `api/` não viram rota na Vercel, por isso `_lib`.

### Passo 1: `api/_lib/core.js`

Mova para cá, sem mudar comportamento: criação do cliente (`DB_SCHEMA`, `supabase`), `UUID_RE`, `reply`, `fail`, `ok`, `authenticate`, `requireWrite`. Exporte tudo. Acrescente:

```js
export function setCors(res, methods) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
}
```

`api/tarefas/index.js` passa a importar de `../_lib/core.js`. Rode `npx vitest run src/test/api-tarefas.test.ts`: os 4 testes atuais têm que continuar verdes antes de seguir (prova que a extração não mudou nada).

### Passo 2: `api/_lib/statuses.js`

```js
// Espelho de src/lib/taskStatuses.ts (mergeStatusRows) para as funções da Vercel.
// Se mudar um, mude o outro: src/test/api-statuses.test.ts compara os dois.
export const STATUS_KEY_RE = /^[a-z0-9_]{1,40}$/

const DEFAULTS = [
  { key: 'pendente', label: 'Pendente', color: '#9ca3af', position: 0, is_system: true },
  { key: 'em_andamento', label: 'Em andamento', color: '#3b82f6', position: 1, is_system: true },
  { key: 'pausado', label: 'Pausado', color: '#f59e0b', position: 2, is_system: true },
  { key: 'concluido', label: 'Concluído', color: '#10b981', position: 3, is_system: true },
]

export function mergeStatuses(rows) {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const merged = DEFAULTS.map((d) => {
    const row = byKey.get(d.key)
    return row ? { ...d, label: row.label, color: row.color || d.color, position: row.position } : { ...d }
  })
  for (const r of rows) {
    if (!r.is_system && r.key !== 'arquivado') {
      merged.push({ key: r.key, label: r.label, color: r.color || '#9ca3af', position: r.position, is_system: false })
    }
  }
  return merged.sort((a, b) => a.position - b.position || Number(b.is_system) - Number(a.is_system))
}
```

### Passo 3: `api/tarefas/status.js`

```js
import { supabase, authenticate, fail, reply, setCors } from '../_lib/core.js'
import { mergeStatuses } from '../_lib/statuses.js'

// GET /api/tarefas/status: colunas do Kanban da organização da API key, na ordem da tela.
export default async function handler(req, res) {
  setCors(res, 'GET, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'GET') return fail(res, 405, 'method_not_allowed', `Método ${req.method} não suportado`)

  const { key, error: authError } = await authenticate(req)
  if (authError) return fail(res, authError.status, authError.code, authError.message)

  const { data, error } = await supabase
    .from('task_statuses')
    .select('key, label, color, position, is_system')
    .eq('organization_id', key.organization_id)

  if (error) {
    console.error('[api/tarefas/status] erro ao consultar task_statuses:', error.code, error.message)
    return fail(res, 500, 'internal_error', 'Erro interno ao listar os status')
  }
  return reply(res, 200, { success: true, data: mergeStatuses(data || []), error: null, message: null })
}
```

### Passo 4: `api/tarefas/index.js`

1. Apague `STATUS_VALUES`. Em `validateFields`, troque a regra de status por:

```js
if ('status' in fields && fields.status !== null &&
    (typeof fields.status !== 'string' || !STATUS_KEY_RE.test(fields.status))) {
  return 'status deve ser a chave de uma coluna (minúsculas, números e _). Liste as válidas em GET /api/tarefas/status'
}
```

2. O banco continua sendo quem decide se o status existe (trigger `validate_task_status`, erro `23514`, mensagem começando com `Status de tarefa inválido`). Em POST, PATCH e DELETE, antes do `fail(res, 400, 'bad_request', error.message)`, acrescente:

```js
if (error.code === '23514' && /^Status de tarefa inválido/.test(error.message || '')) {
  return fail(res, 400, 'validation_error', 'status não existe nesta organização. Liste os válidos em GET /api/tarefas/status')
}
```

Extraia isso para uma função local `statusError(res, error)` para não repetir três vezes.

### Passo 5: testes

Em `src/test/api-tarefas.test.ts` (o banco falso precisa ganhar `insert` e, no helper `call`, parâmetros `body` e `query`):

- PATCH com `status: "refazer_alterar_m02o5"` e chave `write` devolve 200 (antes era 400).
- PATCH com `status: "Refazer Alterar"` devolve 400 `validation_error` (formato inválido).
- Banco falso devolvendo `{ code: '23514', message: 'Status de tarefa inválido: xyz' }` no update: resposta 400 `validation_error` com a mensagem amigável.
- PATCH com chave só `read` continua 403.

Em `src/test/api-statuses.test.ts`:

- `mergeStatuses([])` devolve as 4 padrão na ordem.
- Paridade: para um conjunto de linhas (override de `pausado` com label "Aguardando", personalizado `refazer_x1` na posição 2, linha `arquivado` que deve ser ignorada), `mergeStatuses(rows).map(s => [s.key, s.label, s.color, s.position])` é igual ao resultado de `mergeStatusRows(rows)` de `src/lib/taskStatuses.ts`.
- `GET /api/tarefas/status` com chave válida devolve 200 e a lista; sem chave, 401; método POST, 405.

### Passo 6: docs

- `docs/api-tarefas.md`: nova seção `GET /api/tarefas/status` com exemplo de resposta; em todos os lugares que listam `pendente|em_andamento|pausado|concluido|arquivado`, trocar por "a chave de qualquer coluna da organização (ver `GET /api/tarefas/status`) ou `arquivado`".
- `BUGS.md`: novo `B-xxx` "API recusava status personalizado em POST/PATCH", marcado como resolvido.
- `CHANGELOG.md`: entrada em `### fix`.

### Verificação depois do deploy (Israel roda, com uma API key real em `TOTUM_KEY`)

```bash
curl -s "https://totum.pixelsystem.online/api/tarefas/status" -H "Authorization: Bearer $TOTUM_KEY"
```

Esperado: 5 colunas, incluindo `refazer_alterar_m02o5` com label "Refazer/Alterar" e `pausado` com label "Aguardando".

## 5. PR 1: tabela de eventos, trigger e rota de eventos

**Objetivo:** toda mudança de status vira um evento consultável por `GET /api/tarefas/eventos`.

**Branch:** `claude/eventos-status-tarefas-<sufixo>`

**PORTÃO NO-FLY:** contém migration. Mostre o SQL ao Israel e espere a aprovação antes de commitar `supabase/migrations/`.

### Arquivos

| Ação | Arquivo |
|---|---|
| Criar | `supabase/migrations/<AAAAMMDDHHMMSS>_task_status_events.sql` (cópia exata de `docs/plano-eventos-webhooks/sql/pr1_task_status_events.sql`; o timestamp tem que ser maior que `20261209120000`) |
| Criar | `api/_lib/events.js` |
| Criar | `api/tarefas/eventos.js` |
| Alterar | `api/tarefas/index.js` (header de ator em PATCH e DELETE) |
| Criar | `src/test/api-eventos.test.ts` |
| Alterar | `src/test/api-tarefas.test.ts` (banco falso aceita `setHeader`) |
| Alterar | `src/integrations/supabase/types.ts` (tabela `task_status_events`, view `task_status_events_feed`, funções `request_jwt_role`, `task_status_label`) |
| Criar | `docs/eventos-webhooks-tarefas.md` |
| Alterar | `docs/api-tarefas.md`, `CHANGELOG.md` |

### Passo 1: validar o SQL no banco descartável

```bash
cp docs/plano-eventos-webhooks/sql/pr1_task_status_events.sql supabase/migrations/20261210120000_task_status_events.sql
```

```bash
bash docs/plano-eventos-webhooks/sql/banco-rascunho.sh
```

```bash
cd docs/plano-eventos-webhooks/sql && /usr/lib/postgresql/16/bin/psql -h 127.0.0.1 -p 5499 -U postgres -f pr1_teste.sql 2>&1 | diff - pr1_teste.esperado.txt && echo SQL-PR1-OK; cd -
```

Tem que imprimir `SQL-PR1-OK` sem diferença nenhuma. O script precisa de root e dos binários do Postgres (em `/usr/lib/postgresql/<versão>/bin`). Se o ambiente não tiver Postgres, avise o Israel em vez de pular o teste.

O que o teste cobre (14 cenários): insert não gera evento; usuário logado gera ator `user` com labels resolvidos; usuário logado não consegue forjar ator `api_key`; `service_role` com header gera `api_key`; sem header ou header inválido gera `system`; header corrompido não bloqueia o update; update sem mudança real não gera evento; mover em massa gera um evento por tarefa; isolamento entre organizações; `authenticated` e `anon` sem acesso; a view esconde eventos com menos de 2 segundos; status inválido continua barrado; excluir tarefa preserva eventos; falha forçada ao gravar evento não bloqueia mover a tarefa.

### Passo 2: `api/_lib/events.js`

```js
// Formato único do evento: usado pelo polling (GET /api/tarefas/eventos) e pelo corpo do webhook.
export function toEventPayload(row) {
  return {
    id: `evt_${row.id}`,
    type: row.event_type,
    timestamp: row.created_at,
    data: {
      event_id: Number(row.id),
      organization_id: row.organization_id,
      task: {
        id: row.task_id,
        title: row.task_title,
        client_id: row.client_id ?? null,
        project_id: row.project_id ?? null,
        responsible_id: row.responsible_id ?? null,
      },
      from: { status: row.from_status ?? null, label: row.from_label ?? null },
      to: { status: row.to_status, label: row.to_label },
      actor: {
        type: row.actor_type,
        user_id: row.actor_user_id ?? null,
        api_key_id: row.actor_api_key_id ?? null,
      },
    },
  }
}
```

### Passo 3: `api/tarefas/eventos.js`

```js
import { supabase, authenticate, fail, reply, setCors, UUID_RE } from '../_lib/core.js'
import { STATUS_KEY_RE } from '../_lib/statuses.js'
import { toEventPayload } from '../_lib/events.js'

const FEED = 'task_status_events_feed' // view: só eventos com mais de 2s (ver a migration)

// GET /api/tarefas/eventos?desde=<cursor>&limit=<1..200>&task_id=<uuid>&to_status=<chave>
//   desde=0 (padrão): do evento mais antigo. desde=fim: não devolve eventos, só o cursor atual.
export default async function handler(req, res) {
  setCors(res, 'GET, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'GET') return fail(res, 405, 'method_not_allowed', `Método ${req.method} não suportado`)

  const { key, error: authError } = await authenticate(req)
  if (authError) return fail(res, authError.status, authError.code, authError.message)
  const orgId = key.organization_id
  const q = req.query || {}

  try {
    if (q.desde === 'fim') {
      const { data, error } = await supabase
        .from(FEED).select('id').eq('organization_id', orgId)
        .order('id', { ascending: false }).limit(1)
      if (error) throw error
      const cursor = data?.[0]?.id ? Number(data[0].id) : 0
      return reply(res, 200, { success: true, data: [], error: null, message: null, meta: { next_cursor: cursor, has_more: false } })
    }

    const desde = q.desde === undefined || q.desde === '' ? 0 : Number(q.desde)
    if (!Number.isSafeInteger(desde) || desde < 0) {
      return fail(res, 400, 'validation_error', "desde deve ser um inteiro >= 0 ou 'fim'")
    }
    if (q.task_id && !UUID_RE.test(String(q.task_id))) {
      return fail(res, 400, 'validation_error', 'task_id deve ser um UUID válido')
    }
    if (q.to_status && !STATUS_KEY_RE.test(String(q.to_status))) {
      return fail(res, 400, 'validation_error', 'to_status deve ser a chave de uma coluna')
    }
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 200)

    let query = supabase.from(FEED).select('*').eq('organization_id', orgId).gt('id', desde)
    if (q.task_id) query = query.eq('task_id', q.task_id)
    if (q.to_status) query = query.eq('to_status', q.to_status)

    // Pede um a mais para saber se há próxima página sem fazer count.
    const { data, error } = await query.order('id', { ascending: true }).limit(limit + 1)
    if (error) throw error

    const rows = data || []
    const page = rows.slice(0, limit)
    const nextCursor = page.length ? Number(page[page.length - 1].id) : desde
    return reply(res, 200, {
      success: true, data: page.map(toEventPayload), error: null, message: null,
      meta: { next_cursor: nextCursor, has_more: rows.length > limit },
    })
  } catch (error) {
    console.error('[api/tarefas/eventos] erro:', error?.code, error?.message)
    return fail(res, 500, 'internal_error', 'Erro interno ao listar eventos')
  }
}
```

### Passo 4: ator `api_key` nas escritas de `api/tarefas/index.js`

Nos dois `update` (PATCH e DELETE), acrescente o header logo depois do `.update(...)`:

```js
.update(fields)
.setHeader('x-totum-api-key-id', key.id)
```

O trigger só confia nesse header quando a requisição é `service_role`. No banco falso dos testes, acrescente `setHeader: () => q`.

### Passo 5: testes (`src/test/api-eventos.test.ts`)

O banco falso precisa de `gt`, `limit` e ordenação real por `id` para a view `task_status_events_feed`. Casos:

- sem chave: 401; método POST: 405.
- `desde` ausente devolve do começo, em ordem crescente de `id`, no formato da seção 3.1 (conferir `id: "evt_<n>"`, `data.from`, `data.to`, `data.actor`).
- `desde=2` devolve só `id > 2`; `meta.next_cursor` é o último `id` da página; com página vazia, `next_cursor` repete o `desde`.
- `limit=1` com 3 eventos: 1 item e `has_more: true`.
- eventos de outra organização nunca aparecem.
- `desde=abc` e `desde=-1`: 400. `task_id` inválido: 400.
- `desde=fim`: `data: []` e `next_cursor` igual ao maior `id` da organização.
- `toEventPayload`: teste unitário direto com uma linha completa e uma com nulos.

### Passo 6: docs

`docs/eventos-webhooks-tarefas.md` (documento novo, para quem integra agente): o que gera evento e o que não gera; formato (seção 3.1); `GET /api/tarefas/eventos` com exemplos de curl; receita de polling (seção 10.1); aviso sobre loop (ignorar eventos cujo `actor.api_key_id` é a própria chave); atraso de 2 segundos da view; rollback (SQL abaixo). `docs/api-tarefas.md` ganha um link para ele. `CHANGELOG.md`: entrada em `### feat`.

Rollback do PR 1 (documentar, não executar):

```sql
DROP TRIGGER IF EXISTS log_task_status_event ON totum_system.tasks;
DROP FUNCTION IF EXISTS totum_system.log_task_status_event();
DROP VIEW IF EXISTS totum_system.task_status_events_feed;
DROP TABLE IF EXISTS totum_system.task_status_events;
DROP FUNCTION IF EXISTS totum_system.task_status_label(uuid, text);
DROP FUNCTION IF EXISTS totum_system.request_jwt_role();
NOTIFY pgrst, 'reload schema';
```

### Passo 7: entrega

1. Mostre o SQL ao Israel, espere o "pode", commite e abra o PR em rascunho.
2. Gere o script de aplicação para a VPS (seção 8.2) e entregue ao Israel.
3. Ordem recomendada: Israel aplica na VPS, confere, e só então o PR é mergeado.

### Verificação em produção (Israel)

Mova uma tarefa de coluna na tela e rode:

```bash
curl -s "https://totum.pixelsystem.online/api/tarefas/eventos?desde=0&limit=5" -H "Authorization: Bearer $TOTUM_KEY"
```

Esperado: o evento aparece depois de uns 2 segundos, com `actor.type` igual a `user`. Depois mova uma tarefa pela API (`PATCH /api/tarefas`) e confira que o evento novo tem `actor.type` igual a `api_key`. Se vier `system`, o header não está chegando ao banco pelo Kong: o recurso funciona igual, só perde a identificação do agente; registre em `BUGS.md` e avise o Israel.

## 6. PR 2: webhooks (assinaturas, fila e dispatcher)

**Antes de começar:** confirme com o Israel se ele quer o PR 2 ou a versão enxuta (seção 2, último item) e peça o resultado do comando de pré-checagem da seção 9.

**Objetivo:** cada evento é enviado por POST assinado para as URLs cadastradas, com retentativas.

**Branch:** `claude/webhooks-tarefas-<sufixo>`

**PORTÃO NO-FLY:** contém migration e toca em permissões. Mesma regra do PR 1.

### Arquivos

| Ação | Arquivo |
|---|---|
| Criar | `supabase/migrations/<AAAAMMDDHHMMSS>_task_webhooks.sql` (cópia exata de `docs/plano-eventos-webhooks/sql/pr2_task_webhooks.sql`) |
| Criar | `api/_lib/webhooks.js` |
| Criar | `api/webhooks/index.js`, `api/webhooks/testar.js`, `api/webhooks/dispatch.js` |
| Alterar | `vercel.json` (duração máxima do dispatcher) |
| Criar | `src/test/api-webhooks.test.ts`, `src/test/webhook-dispatch.test.ts` |
| Alterar | `src/integrations/supabase/types.ts` (tabelas `webhook_subscriptions`, `webhook_deliveries`; funções `create_webhook_subscription`, `enqueue_webhook_ping`) |
| Alterar | `docs/eventos-webhooks-tarefas.md`, `CHANGELOG.md`, `.env.example` (só os nomes das variáveis novas, sem valor) |

### Passo 1: validar o SQL

```bash
cp docs/plano-eventos-webhooks/sql/pr2_task_webhooks.sql supabase/migrations/20261211120000_task_webhooks.sql
```

```bash
bash docs/plano-eventos-webhooks/sql/banco-rascunho.sh
```

```bash
cd docs/plano-eventos-webhooks/sql && P="/usr/lib/postgresql/16/bin/psql -h 127.0.0.1 -p 5499 -U postgres" && $P -f pr1_teste.sql >/dev/null 2>&1; $P -f pr2_teste.sql 2>&1 | diff - pr2_teste.esperado.txt && echo SQL-PR2-OK; cd -
```

O `pr2_teste.sql` depende dos dados criados pelo `pr1_teste.sql`, por isso os dois rodam em sequência no banco recém-criado. Tem que imprimir `SQL-PR2-OK`.

O que o teste cobre (19 cenários): validação de URL; admin comum não cria, não lê e não insere; master cria e nunca mais lê o segredo; `service_role` cria; fan-out só para a organização do evento; `claim` restrito a `service_role`; trava de 2 minutos; sucesso e falha; backoff completo até `dead`; idempotência de `complete`; ping de teste; assinatura desativada; HTTP 410; aviso único por transação mesmo movendo 31 tarefas; pg_net quebrado não bloqueia mover tarefa; varredura; `service_role` não lê a configuração do dispatcher; cascade.

### Passo 2: `api/_lib/webhooks.js`

```js
import { createHmac, timingSafeEqual } from 'node:crypto'
import { toEventPayload } from './events.js'

// Assinatura no padrão Standard Webhooks. Conferida contra o vetor oficial:
// signWebhook('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}')
//   === 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE='
export function signWebhook(secret, id, timestamp, body) {
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')
  return 'v1,' + createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')
}

// Comparação em tempo constante para o segredo do dispatcher.
export function secretsMatch(given, expected) {
  const a = Buffer.from(String(given || ''))
  const b = Buffer.from(String(expected || ''))
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

// Recurso interno: só organizações listadas em WEBHOOKS_ALLOWED_ORG_IDS (uuids separados por vírgula).
export function isAllowedOrg(orgId) {
  const allowed = (process.env.WEBHOOKS_ALLOWED_ORG_IDS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return allowed.includes(String(orgId).toLowerCase())
}

// Monta id e corpo da mensagem a partir de uma linha devolvida por claim_webhook_deliveries.
export function buildMessage(claim, now = new Date()) {
  if (claim.event_type === 'webhook.ping') {
    const id = `ping_${claim.delivery_id}`
    return {
      id,
      body: JSON.stringify({
        id, type: 'webhook.ping', timestamp: now.toISOString(),
        data: { subscription_id: claim.subscription_id, message: 'Teste de webhook do Totum System' },
      }),
    }
  }
  const payload = toEventPayload(claim.event)
  return { id: payload.id, body: JSON.stringify(payload) }
}
```

### Passo 3: `api/webhooks/dispatch.js`

```js
import { supabase, fail, reply } from '../_lib/core.js'
import { signWebhook, secretsMatch, buildMessage } from '../_lib/webhooks.js'

const BATCH = 20
const ATTEMPT_TIMEOUT_MS = 8000
const BUDGET_MS = 20000 // a função tem 30s (vercel.json); para de pegar lote novo aos 20s

async function deliver(claim) {
  const { id, body } = buildMessage(claim)
  const timestamp = Math.floor(Date.now() / 1000)
  try {
    const r = await fetch(claim.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Totum-Webhooks/1.0',
        'webhook-id': id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signWebhook(claim.secret, id, timestamp, body),
      },
      body,
    })
    const success = r.status >= 200 && r.status < 300
    return { success, status: r.status, error: success ? null : `HTTP ${r.status}` }
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError'
    return { success: false, status: null, error: timeout ? 'timeout' : String(e?.message || e).slice(0, 200) }
  }
}

// POST /api/webhooks/dispatch: chamado pelo banco (pg_net) e pela varredura. Não usa API key.
export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'Use POST')

  const expected = process.env.WEBHOOK_DISPATCH_SECRET
  if (!expected) return fail(res, 503, 'not_configured', 'Dispatcher não configurado')
  if (!secretsMatch(req.headers['x-dispatch-secret'], expected)) {
    return fail(res, 401, 'unauthorized', 'Segredo do dispatcher inválido')
  }

  const started = Date.now()
  const totals = { processed: 0, delivered: 0, failed: 0 }
  try {
    while (Date.now() - started < BUDGET_MS) {
      const { data: claims, error } = await supabase.rpc('claim_webhook_deliveries', { p_limit: BATCH })
      if (error) throw error
      if (!claims || claims.length === 0) break

      const results = await Promise.all(claims.map(deliver))
      await Promise.all(claims.map((c, i) => supabase.rpc('complete_webhook_delivery', {
        p_delivery_id: c.delivery_id,
        p_success: results[i].success,
        p_status_code: results[i].status,
        p_error: results[i].error,
      })))

      totals.processed += claims.length
      totals.delivered += results.filter((r) => r.success).length
      totals.failed += results.filter((r) => !r.success).length
    }
    return reply(res, 200, { success: true, data: totals, error: null, message: null })
  } catch (error) {
    console.error('[api/webhooks/dispatch] erro:', error?.code, error?.message)
    return fail(res, 500, 'internal_error', 'Erro interno no dispatcher')
  }
}
```

Nunca escreva `claim.secret` nem a assinatura em log.

Em `vercel.json`, acrescente no objeto raiz (confira na documentação atual da Vercel se a chave continua sendo `functions`):

```json
"functions": { "api/webhooks/dispatch.js": { "maxDuration": 30 } }
```

### Passo 4: `api/webhooks/index.js` e `api/webhooks/testar.js`

Regras comuns: `setCors`, `authenticate`, `requireWrite` (inclusive no GET, porque a lista mostra URLs internas) e, logo depois, `if (!isAllowedOrg(orgId)) return fail(res, 403, 'forbidden', 'Webhooks não estão habilitados para esta organização')`.

Colunas que podem ser devolvidas (nunca `secret`):
`id, name, url, event_types, is_active, consecutive_failures, last_success_at, last_failure_at, created_at, updated_at`.

- **GET**: lista da organização, ordenada por `created_at`.
- **POST** `{ name, url }`: `supabase.rpc('create_webhook_subscription', { p_name, p_url, p_organization_id: orgId })`. A função devolve `[{ id, secret }]`. Responda 201 com `{ id, name, url, secret }` e a mensagem "Guarde o segredo: ele não será exibido de novo". Erro com `code` `22023` ou `23514` vira 400 `validation_error` com a mensagem do banco.
- **PATCH** `{ id, name?, url?, is_active? }`: valide `id` (UUID), aceite só esses três campos, `update(...).eq('id', id).eq('organization_id', orgId)`. Sem linha: 404. URL inválida cai no `CHECK` do banco (`23514`) e vira 400.
- **DELETE** `{ id }` no body ou na query: `delete().eq('id', id).eq('organization_id', orgId).select('id').maybeSingle()`. Sem linha: 404.
- **`testar.js`, POST** `{ id }`: confirme que a assinatura é da organização (select por `id` e `organization_id`; sem linha, 404) e chame `supabase.rpc('enqueue_webhook_ping', { p_subscription_id: id })`. Responda 202 com `{ delivery_id }`.

### Passo 5: testes

`src/test/webhook-dispatch.test.ts` (use `vi.stubGlobal('fetch', ...)` e um banco falso com `rpc`):

- `signWebhook` reproduz o vetor oficial do comentário.
- sem `WEBHOOK_DISPATCH_SECRET`: 503. Header errado ou ausente: 401. GET: 405.
- fila vazia: 200 com `processed: 0` e `fetch` não é chamado.
- 2 entregas, uma responde 200 e outra 500: `complete_webhook_delivery` é chamado com `p_success` `true` e `false`, com `p_status_code` 200 e 500.
- o `fetch` recebe `redirect: 'manual'`, os três headers `webhook-*`, e a assinatura confere com `signWebhook(secret, id, timestamp, body)` recalculada no teste a partir do corpo realmente enviado.
- `fetch` que rejeita com `TimeoutError`: `p_success: false`, `p_status_code: null`, `p_error: 'timeout'`.
- resposta 302: conta como falha (`HTTP 302`).
- entrega `webhook.ping`: corpo com `type: 'webhook.ping'` e `webhook-id` começando com `ping_`.
- o segredo não aparece em nenhuma chamada de `console.error` (espione o console).

`src/test/api-webhooks.test.ts`:

- organização fora de `WEBHOOKS_ALLOWED_ORG_IDS`: 403 em todos os métodos.
- chave só `read`: 403.
- POST devolve o segredo; GET nunca devolve o campo `secret`.
- PATCH e DELETE de assinatura de outra organização: 404.
- erro `22023` do banco vira 400.

### Passo 6: docs

Em `docs/eventos-webhooks-tarefas.md`: como cadastrar um webhook pela API, headers, como verificar a assinatura (seção 10.2), tabela de retentativas, o que é `dead`, como reenviar (`UPDATE ... SET status='pending', next_attempt_at=now(), attempts=0` feito pelo Israel na VPS), variáveis de ambiente, varredura, rollback:

```sql
DROP TRIGGER IF EXISTS enqueue_webhook_deliveries ON totum_system.task_status_events;
DROP TABLE IF EXISTS totum_system.webhook_deliveries;
DROP TABLE IF EXISTS totum_system.webhook_subscriptions;
DROP TABLE IF EXISTS totum_system.webhook_dispatch_config;
DROP FUNCTION IF EXISTS totum_system.enqueue_webhook_deliveries();
DROP FUNCTION IF EXISTS totum_system.notify_webhook_dispatcher();
DROP FUNCTION IF EXISTS totum_system.sweep_webhook_deliveries();
DROP FUNCTION IF EXISTS totum_system.ping_webhook_dispatcher();
DROP FUNCTION IF EXISTS totum_system.claim_webhook_deliveries(integer);
DROP FUNCTION IF EXISTS totum_system.complete_webhook_delivery(bigint, boolean, integer, text);
DROP FUNCTION IF EXISTS totum_system.create_webhook_subscription(text, text, uuid, text[]);
DROP FUNCTION IF EXISTS totum_system.enqueue_webhook_ping(uuid);
DROP FUNCTION IF EXISTS totum_system.assert_can_manage_webhooks();
DROP FUNCTION IF EXISTS totum_system.is_safe_webhook_url(text);
NOTIFY pgrst, 'reload schema';
```

### Passo 7: entrega e ativação (ordem importa)

1. Israel aprova o SQL. Commit, PR em rascunho.
2. Israel aplica a migration na VPS (script da seção 8.3). O script gera o segredo do dispatcher, grava em `webhook_dispatch_config` e mostra o valor uma vez.
3. Israel cria na Vercel (Production) as variáveis `WEBHOOK_DISPATCH_SECRET` (o valor mostrado pelo script) e `WEBHOOKS_ALLOWED_ORG_IDS` = `c3d8f5a2-1b4e-4f9c-8e7d-6a5b2c1d0e9f`.
4. Merge do PR (deploy automático).
5. Israel agenda a varredura (seção 8.4).
6. Teste ponta a ponta (abaixo).

### Verificação em produção (Israel)

Crie um webhook apontando para um endereço de teste do n8n (workflow com nó Webhook em modo teste):

```bash
curl -s -X POST "https://totum.pixelsystem.online/api/webhooks" -H "Authorization: Bearer $TOTUM_KEY" -H "Content-Type: application/json" -d '{"name":"Teste n8n","url":"https://COLE_AQUI_A_URL_DO_NO_WEBHOOK_DO_N8N"}'
```

(Esse é o único comando do plano em que o Israel precisa trocar um valor, porque a URL só existe depois que ele cria o nó no n8n. Diga isso a ele com todas as letras.)

Depois mova uma tarefa de coluna. Esperado: o n8n recebe o POST em poucos segundos com os três headers `webhook-*`. Se demorar cerca de 1 minuto, o aviso por `pg_net` não está funcionando e quem entregou foi a varredura: funciona, mas vale investigar.

## 7. PR 3: tela de webhooks (opcional)

**Só frontend.** As permissões e funções já foram criadas no PR 2. Não é No-Fly Zone, mas não toque em `useAuth` nem em `TenantContext`.

**Branch:** `claude/tela-webhooks-<sufixo>`

### Arquivos

| Ação | Arquivo |
|---|---|
| Criar | `src/hooks/useWebhooks.ts` (React Query, no molde de `src/hooks/useTaskStatuses.ts`) |
| Criar | `src/components/admin-settings/WebhooksSection.tsx` |
| Alterar | `src/components/admin-settings/AdminIntegrationsTab.tsx` (renderiza a seção só para master) |
| Criar | `src/test/webhooks-ui.test.ts` (funções puras: validação de URL, rótulo de status da entrega) |
| Alterar | `CHANGELOG.md`, `docs/eventos-webhooks-tarefas.md` |

### Regras

- A seção só aparece quando `profile.is_master` é verdadeiro (mesmo critério do banco: a RLS devolve zero linhas para quem não é master, então esconder é só acabamento).
- **Nunca use `select('*')` em `webhook_subscriptions`.** A coluna `secret` não tem permissão de leitura e o PostgREST responde erro de permissão. Liste as colunas: `id, organization_id, name, url, event_types, is_active, consecutive_failures, last_success_at, last_failure_at, created_at`.
- Filtre sempre por `tenant.organization_id` (master enxerga todas as organizações pela RLS).
- Criar: `supabase.rpc('create_webhook_subscription', { p_name, p_url, p_organization_id: tenant.organization_id })`. Mostre o segredo devolvido num diálogo de "copie agora, não será exibido de novo" (reaproveite o padrão de `CreatedKeyDialog` em `ApiKeysTab.tsx`).
- Ativar/desativar e editar nome/URL: `update` direto (a RLS e o `CHECK` de URL protegem).
- Excluir: `AlertDialog` de confirmação.
- "Enviar teste": `supabase.rpc('enqueue_webhook_ping', { p_subscription_id })` e um toast "Teste enfileirado".
- Últimas entregas: ao expandir uma assinatura, `webhook_deliveries` filtrado por `subscription_id`, ordem `id desc`, limite 20. Mostre tipo, status (pendente, entregue, encerrada), tentativas, código HTTP, erro e data.
- Design system: componentes shadcn já usados na pasta, variáveis CSS de `src/index.css`, nada de cor fixa no código.
- Validação de URL no cliente só para dar retorno rápido (https e domínio com ponto); a regra de verdade é a do banco.

### Verificação

`npm run build`, vitest, tsc. Depois, com `npm run dev -- --host 127.0.0.1` e Playwright, tire prints da seção (lista vazia, diálogo de criação, diálogo do segredo). Sem acesso ao banco de produção na sessão, descreva ao Israel o roteiro de teste manual: criar, copiar segredo, enviar teste, ver entrega como "entregue", desativar, excluir.

## 8. Aplicação em produção (quem roda é o Israel, na VPS)

### 8.1 Padrão dos scripts

Mesmo padrão que funcionou na migration de status personalizados (2026-12-09): um script bash único, com backup, pré-checagem, migration em transação única (`--single-transaction` com `ON_ERROR_STOP=1`, então ou aplica tudo ou não muda nada) e conferência no final.

Como entregar: gere o arquivo completo e passe ao Israel um bloco único para colar no terminal da VPS, no formato abaixo. O delimitador de fora (`FIM_DO_SCRIPT`) tem que ser diferente do de dentro (`SQL`).

```bash
cat > /root/aplicar-eventos-tarefas.sh <<'FIM_DO_SCRIPT'
#!/usr/bin/env bash
... conteúdo ...
FIM_DO_SCRIPT
```

```bash
bash /root/aplicar-eventos-tarefas.sh
```

Antes de entregar, rode `bash -n` no script e confira que o SQL embutido é idêntico ao arquivo da migration (`diff`).

### 8.2 Script do PR 1 (esqueleto)

```bash
#!/usr/bin/env bash
# Aplica a migration de eventos de status de tarefa no Supabase self-hosted (VPS Nova).
set -euo pipefail
C="supa-core-db"
TS=$(date +%Y%m%d-%H%M%S)
PSQL="docker exec -i $C psql -U postgres -d postgres -v ON_ERROR_STOP=1"

echo "== 1/4 backup da estrutura do schema"
docker exec "$C" pg_dump -U postgres -d postgres -n totum_system --schema-only > "/root/backup_schema_totum_${TS}.sql"
ls -lh "/root/backup_schema_totum_${TS}.sql"

echo "== 2/4 pre-checagem"
JA=$($PSQL -Atc "select count(*) from pg_tables where schemaname='totum_system' and tablename='task_status_events'")
if [ "$JA" != "0" ]; then echo "task_status_events ja existe. Nada a fazer."; exit 1; fi

echo "== 3/4 migration (transacao unica: se falhar, nada muda)"
$PSQL --single-transaction <<'SQL'
-- COLE AQUI, SEM ALTERAR, O CONTEUDO DE supabase/migrations/<timestamp>_task_status_events.sql
SQL

echo "== 4/4 conferencia"
$PSQL <<'SQL'
\echo -- trigger (esperado 1) e eventos (esperado 0)
SELECT count(*) FROM pg_trigger WHERE tgname = 'log_task_status_event' AND NOT tgisinternal;
SELECT count(*) FROM totum_system.task_status_events;
\echo -- ensaio dentro de transacao desfeita: muda o status de 1 tarefa, confere 1 evento e desfaz
BEGIN;
UPDATE totum_system.tasks
   SET status = CASE WHEN status = 'pendente' THEN 'em_andamento' ELSE 'pendente' END
 WHERE id = (SELECT id FROM totum_system.tasks WHERE status IN ('pendente', 'em_andamento') ORDER BY created_at DESC LIMIT 1);
SELECT task_title, from_status, to_status, actor_type FROM totum_system.task_status_events;
ROLLBACK;
\echo -- depois do rollback (esperado 0)
SELECT count(*) FROM totum_system.task_status_events;
SQL
echo "== FIM. Backup em /root/backup_schema_totum_${TS}.sql"
```

(O comentário "COLE AQUI" é instrução para você, executor: o script entregue ao Israel já vai com o SQL embutido.)

### 8.3 Script do PR 2 (o que muda em relação ao 8.2)

- Pré-checagem: aborta se `task_status_events` **não** existir (PR 1 não aplicado) ou se `webhook_subscriptions` já existir.
- Migration: conteúdo de `<timestamp>_task_webhooks.sql`.
- Depois da migration, gera e grava o segredo do dispatcher, mostrando o valor uma única vez:

```bash
SEGREDO=$(openssl rand -hex 32)
$PSQL -v s="$SEGREDO" <<'SQL'
INSERT INTO totum_system.webhook_dispatch_config (url, secret)
VALUES ('https://totum.pixelsystem.online/api/webhooks/dispatch', :'s');
SQL
echo "=================================================================="
echo "Copie este valor para a variavel WEBHOOK_DISPATCH_SECRET na Vercel:"
echo "$SEGREDO"
echo "=================================================================="
```

- Habilita o `pg_net` só se a pré-checagem da seção 9 mostrou que ele está disponível e ainda não instalado (em 2026-12-09 ele **já estava instalado**, então este comando fica de fora):

```bash
docker exec -i "$C" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_net;"
```

- Conferência: 3 tabelas novas existem; 0 assinaturas; `SELECT to_regproc('net.http_post') IS NOT NULL` (diz se o aviso imediato vai funcionar); ensaio em transação desfeita: cria uma assinatura com `create_webhook_subscription('Ensaio', 'https://example.com/hook', 'c3d8f5a2-1b4e-4f9c-8e7d-6a5b2c1d0e9f')`, muda o status de uma tarefa da Totum, confere 1 linha em `webhook_deliveries`, `ROLLBACK`.

O segredo nunca vai para o chat, para o repo nem para o PR. O Israel copia do terminal direto para a Vercel.

### 8.4 Varredura das retentativas (uma das duas)

**Com pg_cron** (é o caso da VPS: disponível e pré-carregado, falta só instalar, e o comando abaixo instala):

```bash
docker exec -i supa-core-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_cron; SELECT cron.schedule('totum-webhook-sweep', '* * * * *', 'SELECT totum_system.sweep_webhook_deliveries()');"
```

**Sem pg_cron:** workflow no n8n com Schedule Trigger a cada 1 minuto e um nó HTTP Request `POST https://totum.pixelsystem.online/api/webhooks/dispatch`, com o header `x-dispatch-secret` guardado numa credencial Header Auth do n8n (nunca em campo de texto do nó). Use as skills do n8n para montar.

## 9. Pendências e perguntas para o Israel

**Pré-checagem (só leitura, rodar na VPS antes do PR 2):**

```bash
docker exec supa-core-db psql -U postgres -d postgres -c "select name, default_version, installed_version from pg_available_extensions where name in ('pg_net','pg_cron') order by 1; show server_version; show shared_preload_libraries;"
```

Como ler o resultado:

- `pg_net` aparece e está em `shared_preload_libraries`: aviso imediato disponível (se `installed_version` estiver vazio, o script do PR 2 instala).
- `pg_net` não aparece: o PR 2 funciona só com a varredura (atraso de até 1 minuto). Não mexa na configuração do Postgres para forçar; avise o Israel e siga.
- `pg_cron` aparece: use a varredura por pg_cron. Senão, n8n.

**Resultado da pré-checagem (rodada pelo Israel em 2026-12-09):**

| Item | Resultado | O que significa |
|---|---|---|
| `pg_net` | instalado, versão 0.20.3, e está em `shared_preload_libraries` | Aviso imediato ao dispatcher disponível. **Não rode** o `CREATE EXTENSION pg_net` da seção 8.3 |
| `pg_cron` | disponível (1.6.4) e pré-carregado, mas **não instalado** | A varredura usa pg_cron (primeiro comando da seção 8.4, que instala a extensão). Não precisa de n8n para isso |
| Postgres | 17.6 | O SQL foi testado em Postgres 16. Não usa nada que mude no 17, mas o ensaio em transação desfeita do script da VPS é a confirmação real |

Então, no PR 2: caminho com `pg_net` para o aviso imediato e `pg_cron` para a varredura. Ponto de atenção na conferência do script: se `to_regproc('net.http_post')` vier verdadeiro mas o primeiro webhook demorar cerca de 1 minuto, o dono das funções não tem permissão de executar `net.http_post`; nesse caso pare e avise o Israel, não saia concedendo permissão por conta própria.

**Perguntas em aberto (o executor deve perguntar antes do PR 2):**

1. Onde o Grok Bot roda e qual URL https pública vai receber o webhook? O dispatcher roda na Vercel, então **não alcança endereço interno da VPS** (nada de `127.0.0.1`, IP de container ou nome de rede Docker). Agente sem endereço público usa o polling.
2. Os agentes da Hermes vão receber direto ou via n8n distribuindo?
3. Quer o PR 2 completo ou a versão enxuta (PR 1 + n8n fazendo polling)?
4. Quer o PR 3 (tela) ou basta cadastrar webhooks pela API?

**Limpezas antigas, fora deste plano:** apagar `totum_system._bkp_tasks_status_20261209` depois de alguns dias; decidir o destino do `.mcp.json` local.

## 10. Receitas para quem consome

### 10.1 Polling (qualquer agente)

1. Na primeira execução: `GET /api/tarefas/eventos?desde=fim`. Guarde `meta.next_cursor`.
2. A cada ciclo (30 a 60 segundos): `GET /api/tarefas/eventos?desde=<cursor guardado>`.
3. Processe `data` em ordem. Ignore eventos em que `data.actor.api_key_id` é o id da sua própria chave (evita loop).
4. Guarde o novo `meta.next_cursor` só depois de processar tudo. Se `meta.has_more` for `true`, repita na hora.

### 10.2 Verificar a assinatura do webhook (Node)

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

// rawBody: o corpo exatamente como chegou (string), antes de qualquer JSON.parse.
export function verifyTotumWebhook(secret, headers, rawBody) {
  const id = headers['webhook-id']
  const timestamp = headers['webhook-timestamp']
  const received = String(headers['webhook-signature'] || '')
  if (!id || !timestamp || !received) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false // janela de 5 minutos

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64')
  return received.split(' ').some((part) => {
    const sig = part.startsWith('v1,') ? part.slice(3) : ''
    const a = Buffer.from(sig); const b = Buffer.from(expected)
    return a.length === b.length && timingSafeEqual(a, b)
  })
}
```

Regras para quem recebe: responder 2xx em até 8 segundos (processar depois, em fila); tratar `webhook-id` repetido como já processado; responder 410 só se quiser desativar a assinatura de vez.

No n8n: nó Webhook com a opção de corpo bruto ligada, seguido de um nó Code com a função acima. O segredo fica em credencial, não no código.

## 11. Definição de pronto (vale para cada PR)

- [ ] Build, vitest e tsc dentro do limite; eslint limpo nos arquivos tocados.
- [ ] Testes de SQL com `SQL-PR1-OK` / `SQL-PR2-OK` (quando houver migration).
- [ ] SQL da migration idêntico ao de `docs/plano-eventos-webhooks/sql/` (ou diferença aprovada pelo Israel).
- [ ] `CHANGELOG.md` e docs atualizados; `BUGS.md` quando for correção.
- [ ] Nenhum segredo em arquivo, commit, PR ou chat.
- [ ] PR em rascunho aberto, com o que foi testado e o que ficou para o Israel verificar em produção.
- [ ] Script da VPS entregue e conferido com `bash -n` (quando houver migration).
- [ ] Ao final, sugerir próximos passos ao Israel.

## Fontes da pesquisa

- Standard Webhooks, especificação v1: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
- pg_net (requisições HTTP assíncronas no Postgres): https://github.com/supabase/pg_net
- Supabase Database Webhooks: https://supabase.com/docs/guides/database/webhooks
- OWASP Webhook Security Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html
