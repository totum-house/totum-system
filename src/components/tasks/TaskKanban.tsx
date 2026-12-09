import { motion } from "framer-motion";
import { memo } from "react";
import { DragDropContext, Droppable, Draggable, DropResult } from "@hello-pangea/dnd";
import { Task, TaskStatus, TaskStatusDef, defaultStatusDefs, priorityConfig, recurrenceLabels } from "./taskData";
import { ArrowLeft, ArrowRight, Clock, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDateOnly, isPastDateOnly } from "@/lib/dates";

interface TaskKanbanProps {
  tasks: Task[];
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void;
  onTaskClick: (task: Task) => void;
  /** Ids das tarefas selecionadas. A seleção em massa só aparece com onToggleTask definido. */
  selectedIds?: string[];
  onToggleTask?: (taskId: string) => void;
  /** Seleciona/limpa uma coluna inteira. */
  onToggleColumn?: (taskIds: string[], select: boolean) => void;
  /** Colunas na ordem de exibição. Padrão: os 4 status de sistema. */
  statuses?: TaskStatusDef[];
  /** Mostra os controles de gerenciar colunas (só admin/diretor/master). */
  canManageStatuses?: boolean;
  onAddStatus?: () => void;
  onEditStatus?: (status: TaskStatusDef) => void;
  onMoveStatus?: (status: TaskStatusDef, direction: -1 | 1) => void;
  onDeleteStatus?: (status: TaskStatusDef) => void;
}

function TaskKanbanComponent({
  tasks,
  onStatusChange,
  onTaskClick,
  selectedIds,
  onToggleTask,
  onToggleColumn,
  statuses = defaultStatusDefs,
  canManageStatuses = false,
  onAddStatus,
  onEditStatus,
  onMoveStatus,
  onDeleteStatus,
}: TaskKanbanProps) {
  const selectable = Boolean(onToggleTask);
  const selectedSet = new Set(selectedIds || []);
  const columns = statuses.map((def) => ({
    status: def.key,
    label: def.label,
    color: def.color,
    def,
    tasks: tasks.filter((t) => t.status === def.key),
  }));

  const handleDragEnd = (result: DropResult) => {
    if (!result.destination) return;
    const taskId = result.draggableId;
    const newStatus = result.destination.droppableId as TaskStatus;
    onStatusChange(taskId, newStatus);
  };

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      {/* Até 4 colunas preenchem a largura; a partir daí o quadro rola na horizontal. */}
      <div className="flex gap-4 h-full min-h-[500px] overflow-x-auto pb-2 scrollbar-thin">
        {columns.map((col, colIndex) => (
          <div key={col.status} className="flex flex-col flex-1 min-w-[260px]">
            <div className="group/col flex items-center gap-2 mb-3 px-1 min-h-6">
              <div className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: col.color }} />
              <span className="text-xs font-semibold uppercase tracking-wider truncate" style={{ color: col.color }} title={col.label}>
                {col.label}
              </span>
              <span className="text-[10px] text-muted-foreground/80 font-heading">{col.tasks.length}</span>
              {canManageStatuses && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="ml-auto rounded p-0.5 text-muted-foreground/70 opacity-60 hover:opacity-100 hover:bg-white/[0.06] focus-visible:opacity-100 group-hover/col:opacity-100"
                      aria-label={`Opções da coluna ${col.label}`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem onSelect={() => onEditStatus?.(col.def)}>
                      <Pencil className="h-3.5 w-3.5 mr-2" /> Renomear / cor
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={colIndex === 0} onSelect={() => onMoveStatus?.(col.def, -1)}>
                      <ArrowLeft className="h-3.5 w-3.5 mr-2" /> Mover para a esquerda
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={colIndex === columns.length - 1} onSelect={() => onMoveStatus?.(col.def, 1)}>
                      <ArrowRight className="h-3.5 w-3.5 mr-2" /> Mover para a direita
                    </DropdownMenuItem>
                    {!col.def.isSystem && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() => onDeleteStatus?.(col.def)}
                          className="text-destructive focus:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-2" /> Excluir coluna
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {selectable && col.tasks.length > 0 && (() => {
                const columnIds = col.tasks.map((t) => t.id);
                const allSelected = columnIds.every((id) => selectedSet.has(id));
                return (
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={() => onToggleColumn?.(columnIds, !allSelected)}
                    aria-label={`Selecionar todas as tarefas de ${col.label}`}
                    title={allSelected ? "Limpar seleção da coluna" : "Selecionar coluna inteira"}
                    className={`${canManageStatuses ? "" : "ml-auto "}h-3.5 w-3.5 border-white/30`}
                  />
                );
              })()}
            </div>

            <Droppable droppableId={col.status}>
              {(provided, snapshot) => (
                <div
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                  className={`flex-1 rounded-xl p-2 space-y-2 border transition-colors ${
                    snapshot.isDraggingOver
                      ? "bg-primary/[0.06] border-primary/30"
                      : "bg-white/[0.01] border-transparent"
                  }`}
                >
                  {col.tasks.length === 0 && !snapshot.isDraggingOver && (
                    <div className="flex items-center justify-center h-20 rounded-lg border border-dashed border-white/[0.08]">
                      <span className="text-[11px] text-muted-foreground/60">Sem tarefas</span>
                    </div>
                  )}
                  {col.tasks.map((task, index) => (
                    <Draggable key={task.id} draggableId={task.id} index={index}>
                      {(provided, snapshot) => {
                        const isOverdue = isPastDateOnly(task.dueDate) && task.status !== "concluido";
                        const priorityColor = priorityConfig[task.priority]?.color || "text-muted-foreground";

                        return (
                          <div
                            ref={provided.innerRef}
                            {...provided.draggableProps}
                            {...provided.dragHandleProps}
                            onClick={() => onTaskClick(task)}
                            className={`glass-card rounded-xl p-3 cursor-grab active:cursor-grabbing hover:bg-white/[0.06] hover:-translate-y-0.5 transition-all relative overflow-hidden group border-l-4 ${priorityColor.replace('text-', 'border-')} ${
                              snapshot.isDragging ? "opacity-70 shadow-2xl shadow-black/50 rotate-2 scale-105 z-50 border-white/20" : ""
                            } ${isOverdue ? "pulse-red" : ""} ${
                              selectedSet.has(task.id) ? "ring-2 ring-primary bg-white/[0.06]" : ""
                            }`}
                            style={{
                              ...provided.draggableProps.style,
                            }}
                          >
                            {/* Inner priority trim */}
                            <div className={`absolute top-0 left-0 bottom-0 w-1 ${priorityColor.replace('text-', 'bg-')}`} />
                            
                            <div className="flex items-center gap-1.5 mb-2 pl-1">
                              {selectable && (
                                // stopPropagation no mousedown evita que o clique no
                                // checkbox inicie o drag do card; no click evita abrir
                                // o detalhe da tarefa.
                                <span
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center"
                                >
                                  <Checkbox
                                    checked={selectedSet.has(task.id)}
                                    onCheckedChange={() => onToggleTask?.(task.id)}
                                    aria-label={`Selecionar tarefa ${task.title}`}
                                    className="h-3.5 w-3.5 border-white/30"
                                  />
                                </span>
                              )}
                              <div className={`h-1.5 w-1.5 rounded-full ${priorityConfig[task.priority]?.dot || "bg-muted-foreground"}`} />
                              <span className="text-[10px] text-muted-foreground/85 flex-1 truncate font-medium uppercase tracking-tight">{task.clientName}</span>
                              {(task.isRecurring || task.parentTaskId) && (
                                <span className="inline-flex items-center gap-0.5 text-[9px] text-primary/70" title={task.isRecurring ? `Recorrente: ${task.recurrenceType ? (recurrenceLabels[task.recurrenceType] || task.recurrenceType) : ''}` : 'Ocorrência de tarefa recorrente'}>
                                  <RefreshCw className="h-3 w-3" />
                                </span>
                              )}
                            </div>
                            
                            <p className="text-sm font-semibold mb-2 line-clamp-2 pl-1 text-foreground group-hover:text-foreground transition-colors">{task.title}</p>
                            
                            <div className="flex items-center justify-between pl-1">
                              {task.responsible ? (
                                <span className="text-[10px] text-muted-foreground flex items-center gap-1.5">
                                  <Avatar className="h-4 w-4 border border-border">
                                    {task.responsibleAvatarUrl && <AvatarImage src={task.responsibleAvatarUrl} />}
                                    <AvatarFallback className="text-[6px] bg-white/[0.1] text-muted-foreground">{task.responsible[0]}</AvatarFallback>
                                  </Avatar>
                                  {task.responsible.split(" ")[0]}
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
                                <span className="text-[10px] text-muted-foreground/80">Sem responsável</span>
                              )}
                              
                              {task.dueDate && (
                                <span className={`text-[10px] flex items-center gap-1 font-heading ${
                                  isOverdue ? "text-red-400 font-bold" : "text-muted-foreground/85"
                                }`}>
                                  <Clock className="h-3 w-3" />
                                  {formatDateOnly(task.dueDate, { day: "2-digit", month: "2-digit" })}
                                </span>
                              )}
                            </div>
                            
                            {task.checklist.length > 0 && (
                              <div className="mt-2 flex items-center gap-1.5 pl-1">
                                <div className="flex-1 h-1 rounded-full bg-white/[0.08] overflow-hidden">
                                  <motion.div
                                    className="h-full rounded-full bg-emerald-500/60"
                                    initial={{ width: 0 }}
                                    animate={{ width: `${(task.checklist.filter((c) => c.completed).length / task.checklist.length) * 100}%` }}
                                    transition={{ duration: 0.5 }}
                                  />
                                </div>
                                <span className="text-[10px] text-muted-foreground font-heading">
                                  {task.checklist.filter((c) => c.completed).length}/{task.checklist.length}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      }}
                    </Draggable>
                  ))}
                  {provided.placeholder}
                </div>
              )}
            </Droppable>
          </div>
        ))}
        {canManageStatuses && onAddStatus && (
          <div className="flex flex-col w-44 shrink-0">
            <div className="mb-3 min-h-6" />
            <button
              type="button"
              onClick={onAddStatus}
              className="flex h-20 items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.12] text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground hover:bg-white/[0.02] transition-colors"
            >
              <Plus className="h-4 w-4" /> Nova coluna
            </button>
          </div>
        )}
      </div>
    </DragDropContext>
  );
}

export const TaskKanban = memo(TaskKanbanComponent);
