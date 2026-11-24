/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de teste (req/res/query builder) */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Banco falso que respeita o schema: api_keys/tasks só existem em `totum_system`,
// como no banco self-hosted. Um client criado sem esse schema (bug B-047) não acha a tabela.
const db = vi.hoisted(() => ({
  rows: { api_keys: [] as Record<string, unknown>[], tasks: [] as Record<string, unknown>[] },
  tables: ["api_keys", "tasks", "clients"],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, opts?: { db?: { schema?: string } }) => {
    const schema = opts?.db?.schema ?? "public";
    return {
      from(table: string) {
        const filters: [string, unknown][] = [];
        let patch: Record<string, unknown> | null = null;
        const run = () => {
          if (schema !== "totum_system" || !db.tables.includes(table)) {
            return { data: null, count: null, error: { code: "PGRST205", message: `relation ${schema}.${table} not found` } };
          }
          const all = (db.rows[table as "api_keys" | "tasks"] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
          if (patch) all.forEach((r) => Object.assign(r, patch));
          return { data: all, count: all.length, error: null };
        };
        const q: any = {
          select: () => q,
          update: (p: Record<string, unknown>) => ((patch = p), q),
          eq: (c: string, v: unknown) => (filters.push([c, v]), q),
          order: () => q,
          range: () => q,
          maybeSingle: () => {
            const r = run();
            return Promise.resolve({ ...r, data: r.data?.[0] ?? null });
          },
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
        };
        return q;
      },
    };
  },
}));

const ORG = "11111111-1111-4111-8111-111111111111";

// Mesmo formato/hash que supabase/functions/generate-api-key: totum_sk_<32 hex>, sha256 hex.
function createKey(scopes = ["read"]) {
  const key = `totum_sk_${"ab".repeat(16)}`;
  const row = {
    id: "k1", organization_id: ORG, key_prefix: key.slice(0, 16),
    key_hash: createHash("sha256").update(key).digest("hex"),
    scopes, is_active: true, expires_at: null,
  };
  db.rows.api_keys.push(row);
  return { key, row };
}

function call(handler: (req: any, res: any) => Promise<unknown>, key: string, method = "GET") {
  return new Promise<{ status: number; body: any }>((resolve) => {
    let status = 200;
    const res: any = {
      setHeader: () => res,
      status: (s: number) => ((status = s), res),
      json: (body: unknown) => resolve({ status, body }),
      end: () => resolve({ status, body: null }),
    };
    handler({ method, headers: { authorization: `Bearer ${key}` }, query: {}, body: {} }, res);
  });
}

describe("GET /api/tarefas com API key", () => {
  let handler: (req: any, res: any) => Promise<unknown>;
  beforeEach(async () => {
    db.rows.api_keys.length = 0;
    db.rows.tasks.length = 0;
    vi.resetModules();
    handler = (await import("../../api/tarefas/index.js")).default;
  });

  it("chave nova e ativa retorna 200 com as tarefas da organização", async () => {
    const { key } = createKey();
    db.rows.tasks.push({ id: "t1", organization_id: ORG, title: "Teste" });
    const r = await call(handler, key);
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.data).toHaveLength(1);
  });

  it("chave revogada retorna 401", async () => {
    const { key, row } = createKey();
    row.is_active = false;
    const r = await call(handler, key);
    expect(r.status).toBe(401);
    expect(r.body.error).toBe("unauthorized");
  });

  it("chave inexistente retorna 401", async () => {
    const r = await call(handler, `totum_sk_${"00".repeat(16)}`);
    expect(r.status).toBe(401);
  });

  it("falha de infraestrutura na consulta de chaves retorna 500, não 401", async () => {
    const { key } = createKey();
    db.tables.splice(db.tables.indexOf("api_keys"), 1);
    const r = await call(handler, key);
    db.tables.push("api_keys");
    expect(r.status).toBe(500);
  });
});
