import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { useDemo } from "@/contexts/DemoContext";
import { demoRegistryData } from "@/data/demoData";
import { useTenant } from "@/contexts/TenantContext";
import { attachOrganizationId } from "@/lib/tenant";

type ValidTable =
  | "banks" | "bank_accounts" | "cost_centers" | "financial_categories"
  | "expense_types" | "client_types" | "contract_types" | "plans"
  | "project_types" | "service_types" | "product_types" | "general_categories"
  | "suppliers" | "partners" | "departments" | "tags"
  | "cancellation_reasons" | "delinquency_reasons" | "delay_reasons"
  | "revenue_types";

// Maps frontend registry keys to Supabase table names and column mappings
export interface RegistryTableConfig {
  table: ValidTable;
  columns: Record<string, string>;
  statusField?: string;
  /** Tabela sem coluna is_active — não enviar o campo nem permitir ativar/desativar. */
  noActiveFlag?: boolean;
  /** Tabela com RLS por organization_id — o insert precisa carregar o tenant. */
  orgScoped?: boolean;
}

export const registryTableMap: Record<string, RegistryTableConfig> = {
  bancos: { table: "banks", columns: { name: "name", codigo: "code" } },
  contas_bancarias: { table: "bank_accounts", columns: { name: "name", agencia: "agency", conta: "account_number", tipo_conta: "account_type" } },
  centros_custo: { 
    table: "cost_centers", 
    columns: { 
      name: "name", 
      descricao: "description",
    } 
  },
  categorias_financeiras: { table: "financial_categories", columns: { name: "name", tipo: "type" } },
  tipos_despesa: { table: "expense_types", columns: { name: "name", recorrencia: "recurrence", descricao: "description" } },
  tipos_cliente: { table: "client_types", columns: { name: "name", descricao: "description" } },
  tipos_contrato: { table: "contract_types", columns: { name: "name", descricao: "description" } },
  planos_recorrentes: { table: "plans", columns: { name: "name", valor: "value", entregas: "description" } },
  tipos_projeto: { table: "project_types", columns: { name: "name", descricao: "description", tipo_servico: "service_type_id", tipo_receita: "revenue_type_id" } },
  tipos_receita: { table: "revenue_types", columns: { name: "name", descricao: "description" } },
  tipos_servico: { table: "service_types", columns: { name: "name", descricao: "description" } },
  tipos_produto: { table: "product_types", columns: { name: "name", descricao: "description" } },
  categorias_gerais: { table: "general_categories", columns: { name: "name", modulo: "module", cor: "color", descricao: "description" } },
  fornecedores: { table: "suppliers", columns: { name: "name", servico: "document", contato: "email" } },
  parceiros: { table: "partners", columns: { name: "name", tipo: "description" } },
  departamentos: { table: "departments", columns: { name: "name" }, noActiveFlag: true, orgScoped: true },
  tags: { table: "tags", columns: { name: "name", cor: "color" } },
  motivos_cancelamento: { table: "cancellation_reasons", columns: { name: "name", descricao: "description" } },
  motivos_inadimplencia: { table: "delinquency_reasons", columns: { name: "name", descricao: "description" } },
  motivos_nao_entrega: { table: "delay_reasons", columns: { name: "name", descricao: "description" } },
};


export interface RegistryRow {
  id: string;
  name: string;
  status: "ativo" | "inativo";
  [key: string]: any;
}

const DEMO_TOAST = { title: "🎭 Modo Demonstração", description: "Ação simulada — nenhuma alteração foi salva." };

function dbToFrontend(dbRow: any, config: RegistryTableConfig): RegistryRow {
  const result: RegistryRow = {
    id: dbRow.id,
    name: dbRow.name || "",
    status: dbRow.is_active !== false ? "ativo" : "inativo",
  };
  
  for (const [frontKey, dbKey] of Object.entries(config.columns)) {
    if (frontKey === "name") continue;
    result[frontKey] = dbRow[dbKey] ?? "";
  }
  
  return result;
}

function frontendToDb(frontRow: Record<string, any>, config: RegistryTableConfig): Record<string, any> {
  const result: Record<string, any> = {};
  
  for (const [frontKey, dbKey] of Object.entries(config.columns)) {
    if (frontRow[frontKey] !== undefined) {
      result[dbKey] = frontRow[frontKey];
    }
  }
  
  if (frontRow.status !== undefined && !config.noActiveFlag) {
    result.is_active = frontRow.status === "ativo";
  }
  
  return result;
}

export function useRegistryData(registryKey: string) {
  const { isDemoMode } = useDemo();
  const { tenant } = useTenant();
  const [data, setData] = useState<RegistryRow[]>([]);
  const [loading, setLoading] = useState(true);
  
  const config = registryTableMap[registryKey];
  const hasTable = !!config;
  
  const fetchData = useCallback(async () => {
    if (!config) {
      setLoading(false);
      return;
    }

    setLoading(true);

    if (isDemoMode) {
      const demoItems = demoRegistryData[registryKey] || [
        { id: `demo-reg-1`, name: "Exemplo 1", status: "ativo" },
        { id: `demo-reg-2`, name: "Exemplo 2", status: "ativo" },
        { id: `demo-reg-3`, name: "Exemplo 3", status: "inativo" },
      ];
      setData(demoItems as RegistryRow[]);
      setLoading(false);
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setData([]);
        return;
      }

      const { data: rows, error } = await supabase
        .from(config.table as ValidTable)
        .select("*")
        .order("name");

      if (error) throw error;
      setData((rows || []).map((r: any) => dbToFrontend(r, config)));
    } catch (error: any) {
      console.error(`Error fetching ${config.table}:`, error);
      toast({ title: "Erro ao carregar dados", description: error.message || "Falha ao carregar", variant: "destructive" });
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [config, isDemoMode, registryKey]);
  
  useEffect(() => {
    fetchData();
  }, [fetchData]);
  
  const addItem = async (values: Record<string, any>): Promise<boolean> => {
    if (isDemoMode) { toast(DEMO_TOAST); return true; }
    if (!config) return false;
    
    const dbValues = config.orgScoped
      ? attachOrganizationId(frontendToDb(values, config), tenant?.organization_id)
      : frontendToDb(values, config);
    if (!config.noActiveFlag) dbValues.is_active = true;
    
    if (config.table === "financial_categories" && !dbValues.type) {
      dbValues.type = "despesa";
    }
    if (config.table === "general_categories" && !dbValues.module) {
      dbValues.module = "geral";
    }
    
    const { error } = await supabase
      .from(config.table as ValidTable)
      .insert(dbValues as never);
      
    if (error) {
      if (error.code === "23505") {
        toast({ title: "Duplicidade detectada", description: `Já existe um registro com esse nome.`, variant: "destructive" });
      } else {
        toast({ title: "Erro ao criar", description: error.message, variant: "destructive" });
      }
      return false;
    }
    
    await fetchData();
    toast({ title: "Registro criado", description: `"${values.name}" adicionado com sucesso.` });
    return true;
  };
  
  const updateItem = async (id: string, values: Record<string, any>): Promise<boolean> => {
    if (isDemoMode) { toast(DEMO_TOAST); return true; }
    if (!config) return false;
    
    const dbValues = frontendToDb(values, config);
    
    const { error } = await supabase
      .from(config.table as ValidTable)
      .update(dbValues as never)
      .eq("id", id);
      
    if (error) {
      toast({ title: "Erro ao atualizar", description: error.message, variant: "destructive" });
      return false;
    }
    
    await fetchData();
    toast({ title: "Registro atualizado", description: `"${values.name}" salvo com sucesso.` });
    return true;
  };
  
  const deleteItem = async (id: string, name: string): Promise<boolean> => {
    if (isDemoMode) { toast(DEMO_TOAST); return true; }
    if (!config) return false;
    
    const { error } = await supabase
      .from(config.table as ValidTable)
      .delete()
      .eq("id", id);
      
    if (error) {
      toast({ title: "Erro ao excluir", description: error.message, variant: "destructive" });
      return false;
    }
    
    await fetchData();
    toast({ title: "Registro excluído", description: `"${name}" foi removido.` });
    return true;
  };
  
  const toggleStatus = async (id: string, currentStatus: string, name: string): Promise<boolean> => {
    if (isDemoMode) { toast(DEMO_TOAST); return true; }
    if (!config) return false;
    if (config.noActiveFlag) {
      toast({ title: "Ação indisponível", description: "Este cadastro não possui status ativo/inativo." });
      return false;
    }
    
    const newActive = currentStatus !== "ativo";
    
    const { error } = await supabase
      .from(config.table as ValidTable)
      .update({ is_active: newActive } as never)
      .eq("id", id);
      
    if (error) {
      toast({ title: "Erro ao alterar status", description: error.message, variant: "destructive" });
      return false;
    }
    
    await fetchData();
    toast({
      title: newActive ? "Ativado" : "Desativado",
      description: `"${name}" foi ${newActive ? "ativado" : "desativado"}.`,
    });
    return true;
  };
  
  return { data, loading, hasTable, addItem, updateItem, deleteItem, toggleStatus, refetch: fetchData };
}

export function useRegistryFKOptions(
  sourceTables: { key: string; table: string }[]
) {
  const [dynamicOptions, setDynamicOptions] = useState<Record<string, { label: string; value: string }[]>>({});
  const [fkNames, setFkNames] = useState<Record<string, Record<string, string>>>({});
  const [loading, setLoading] = useState(false);

  const registryKey = sourceTables.map((s) => `${s.key}:${s.table}`).join(",");

  useEffect(() => {
    if (sourceTables.length === 0) return;
    setLoading(true);

    const loadOptions = async () => {
      const opts: Record<string, { label: string; value: string }[]> = {};
      const names: Record<string, Record<string, string>> = {};
      await Promise.all(
        sourceTables.map(async ({ key, table }) => {
          const { data } = await (supabase.from(table as any) as any).select("id, name").eq("is_active", true).order("name");
          if (data) {
            opts[key] = data.map((r: any) => ({ label: r.name, value: r.id }));
            names[key] = {};
            data.forEach((r: any) => { names[key][r.id] = r.name; });
          }
        })
      );
      setDynamicOptions(opts);
      setFkNames(names);
      setLoading(false);
    };
    loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registryKey]);

  return { dynamicOptions, fkNames, loading };
}

export function useProjectTypeLookups(open: boolean) {
  const [serviceTypes, setServiceTypes] = useState<{ id: string; name: string }[]>([]);
  const [revenueTypes, setRevenueTypes] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    if (!open) return;
    Promise.all([
      supabase.from("service_types").select("id, name").eq("is_active", true).order("name"),
      supabase.from("revenue_types").select("id, name").eq("is_active", true).order("name"),
    ]).then(([st, rt]) => {
      setServiceTypes((st.data as any[]) || []);
      setRevenueTypes((rt.data as any[]) || []);
    });
  }, [open]);

  return { serviceTypes, revenueTypes };
}

export function useQuickAdd() {
  const { tenant } = useTenant();

  const quickAdd = async (
    tableName: string,
    payload: any,
    scopeOrg = false
  ): Promise<{ id: string; name: string }> => {
    const finalPayload = scopeOrg ? attachOrganizationId(payload, tenant?.organization_id) : payload;
    const { data, error } = await (supabase.from(tableName as any) as any).insert(finalPayload).select().single();
    if (error) throw error;
    return data as { id: string; name: string };
  };

  return { quickAdd };
}
