import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TaskStatusDef, statusColorOptions } from "./taskData";

const MAX_LABEL = 40;

interface TaskStatusFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sem `status`: criação. Com `status`: edição. */
  status?: TaskStatusDef | null;
  existingLabels: string[];
  onSubmit: (label: string, color: string) => Promise<void>;
}

export function TaskStatusFormDialog({ open, onOpenChange, status, existingLabels, onSubmit }: TaskStatusFormDialogProps) {
  const isEdit = Boolean(status);
  const [label, setLabel] = useState("");
  const [color, setColor] = useState(statusColorOptions[1]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLabel(status?.label ?? "");
    setColor(status?.color ?? statusColorOptions[1]);
  }, [open, status]);

  const trimmed = label.trim();
  const duplicate = existingLabels.some(
    (l) => l.trim().toLowerCase() === trimmed.toLowerCase() && l.trim().toLowerCase() !== status?.label.trim().toLowerCase(),
  );
  const canSave = trimmed.length > 0 && trimmed.length <= MAX_LABEL && !duplicate && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      await onSubmit(trimmed, color);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
      <DialogContent className="max-w-sm bg-card border-border text-foreground">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{isEdit ? "Editar coluna" : "Nova coluna"}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? "O nome e a cor mudam para toda a equipe. As tarefas continuam onde estão."
                : "A coluna aparece no Kanban de toda a equipe e pode receber tarefas na hora."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="task-status-label">Nome</Label>
            <Input
              id="task-status-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={MAX_LABEL}
              placeholder="Ex.: Em revisão"
              autoFocus
            />
            {duplicate && <p className="text-xs text-destructive">Já existe uma coluna com esse nome.</p>}
          </div>

          <div className="space-y-2">
            <Label>Cor</Label>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cor da coluna">
              {statusColorOptions.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={`Cor ${c}`}
                  onClick={() => setColor(c)}
                  className={`h-7 w-7 rounded-full border-2 transition-transform ${
                    color === c ? "border-foreground scale-110" : "border-transparent hover:scale-105"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!canSave}>
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              {isEdit ? "Salvar" : "Criar coluna"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DeleteTaskStatusDialogProps {
  status: TaskStatusDef | null;
  taskCount: number;
  otherStatuses: TaskStatusDef[];
  onOpenChange: (open: boolean) => void;
  onConfirm: (moveTasksTo?: string) => Promise<void>;
}

export function DeleteTaskStatusDialog({ status, taskCount, otherStatuses, onOpenChange, onConfirm }: DeleteTaskStatusDialogProps) {
  const [target, setTarget] = useState<string>("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (status) setTarget(otherStatuses[0]?.key ?? "");
  }, [status, otherStatuses]);

  const needsTarget = taskCount > 0;

  const handleConfirm = async () => {
    if (needsTarget && !target) return;
    setDeleting(true);
    try {
      await onConfirm(needsTarget ? target : undefined);
      onOpenChange(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={Boolean(status)} onOpenChange={(v) => !deleting && onOpenChange(v)}>
      <DialogContent className="max-w-sm bg-card border-border text-foreground">
        <DialogHeader>
          <DialogTitle>Excluir coluna "{status?.label}"?</DialogTitle>
          <DialogDescription>
            {needsTarget
              ? `Essa coluna tem ${taskCount} ${taskCount === 1 ? "tarefa" : "tarefas"} (sem contar arquivadas). Escolha para onde elas vão antes de excluir.`
              : "A coluna está vazia. Essa ação não pode ser desfeita."}
          </DialogDescription>
        </DialogHeader>

        {needsTarget && (
          <div className="space-y-2">
            <Label>Mover tarefas para</Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger>
                <SelectValue placeholder="Escolha a coluna" />
              </SelectTrigger>
              <SelectContent>
                {otherStatuses.map((s) => (
                  <SelectItem key={s.key} value={s.key}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={deleting}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" onClick={handleConfirm} disabled={deleting || (needsTarget && !target)}>
            {deleting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Excluir coluna
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
