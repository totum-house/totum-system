import { Task, priorityConfig, recurrenceLabels } from "./taskData";
import { useTaskStatuses } from "@/hooks/useTaskStatuses";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateOnly, isPastDateOnly } from "@/lib/dates";

interface TaskListViewProps {
  tasks: Task[];
  onTaskClick: (task: Task) => void;
  showUnarchive?: boolean;
  onUnarchive?: (taskId: string) => void;
}

export function TaskListView({ tasks, onTaskClick, showUnarchive, onUnarchive }: TaskListViewProps) {
  const { getStatusMeta } = useTaskStatuses();
  return (
    <div className="glass-card rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Tarefa</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Cliente</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Responsável</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Prioridade</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Status</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">Prazo</th>
              <th className="text-left p-3.5 text-xs font-medium text-muted-foreground/70 uppercase tracking-wider">{showUnarchive ? "Ação" : "Progresso"}</th>
            </tr>
          </thead>
          <tbody>
            {tasks.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-muted-foreground/50">Nenhuma tarefa encontrada</td></tr>
            ) : (
              tasks.map((task) => {
                const st = getStatusMeta(task.status);
                const pr = priorityConfig[task.priority] || { label: task.priority, color: "text-muted-foreground", dot: "bg-muted-foreground" };
                const isOverdue = isPastDateOnly(task.dueDate) && task.status !== "concluido";
                const checkProgress = task.checklist.length > 0
                  ? Math.round((task.checklist.filter((c) => c.completed).length / task.checklist.length) * 100)
                  : null;

                return (
                  <tr
                    key={task.id}
                    onClick={() => onTaskClick(task)}
                    className="border-b border-white/[0.04] hover:bg-white/[0.03] transition-colors cursor-pointer"
                  >
                    <td className="p-3.5">
                      <div className="flex items-center gap-2">
                        <div className={`h-1.5 w-1.5 rounded-full shrink-0 ${pr.dot}`} />
                        <span className="font-medium truncate max-w-[250px]">{task.title}</span>
                        {(task.isRecurring || task.parentTaskId) && (
                          <RefreshCw className="h-3 w-3 text-primary/60 shrink-0" />
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-muted-foreground text-xs">{task.clientName}</td>
                    <td className="p-3.5">
                      {task.responsible ? (
                        <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                          <Avatar className="h-5 w-5">
                            {task.responsibleAvatarUrl && <AvatarImage src={task.responsibleAvatarUrl} />}
                            <AvatarFallback className="text-[7px] bg-white/[0.1]">{task.responsible[0]}</AvatarFallback>
                          </Avatar>
                          {task.responsible}
                          {task.coResponsibles && task.coResponsibles.length > 0 && (
                            <span
                              className="inline-flex items-center justify-center h-4 w-4 rounded-full bg-white/[0.08] text-[8px] text-muted-foreground/80"
                              title={task.coResponsibles.map((c) => c.name).join(", ")}
                            >
                              +{task.coResponsibles.length}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/40">—</span>
                      )}
                    </td>
                    <td className="p-3.5">
                      <span className={`text-xs font-medium ${pr.color}`}>{pr.label}</span>
                    </td>
                    <td className="p-3.5">
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium"
                        // Cor do status vem do banco (hex): fundo com ~10% de opacidade.
                        style={{ color: st.color, backgroundColor: `${st.color}1a` }}
                      >
                        {st.label}
                      </span>
                    </td>
                    <td className="p-3.5">
                      {task.dueDate ? (
                        <span className={`text-xs font-heading ${isOverdue ? "text-red-400" : "text-muted-foreground"}`}>
                          {formatDateOnly(task.dueDate)}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/40">—</span>
                      )}
                    </td>
                    <td className="p-3.5">
                      {showUnarchive ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5 text-xs border-border bg-white/[0.04] hover:bg-white/[0.08]"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUnarchive?.(task.id);
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restaurar
                        </Button>
                      ) : checkProgress !== null ? (
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                            <div className="h-full rounded-full bg-emerald-500/60" style={{ width: `${checkProgress}%` }} />
                          </div>
                          <span className="text-[10px] text-muted-foreground/70 font-heading">{checkProgress}%</span>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground/40">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
