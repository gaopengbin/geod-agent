"use client";
import { localize } from "../../i18n";
// beui.dev/components/agents/prompt-input

import { ArrowUp, Plus, Square, Loader2 } from "../../icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Fragment,
  type ClipboardEventHandler,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { NativeChatComposerToolbar, type NativeChatComposerControl } from "@/orca/native-chat/composer/controls/NativeChatComposerToolbar";
import { NativeChatComposerPrimaryButton } from "@/orca/native-chat/composer/controls/NativeChatComposerPrimaryButton";
import { useSlashCommands, type ComposerCommands } from "@/orca/native-chat/composer/use-slash-commands";
import { NativeChatPromptEditor, type PromptHandle } from "@/orca/native-chat/composer/editor/NativeChatPromptEditor";
import { Button } from "@/components/motion/button";
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from "@/components/motion/popover-morph";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/motion/select";
import { SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";

export interface PromptModel {
  value: string;
  label: ReactNode;
  shortLabel?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface PromptAction {
  value: string;
  group?: string;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface PromptInputProps {
  commands?: ComposerCommands;
  disabled?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  onPaste?: ClipboardEventHandler<HTMLDivElement>;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  models?: PromptModel[];
  model?: string;
  defaultModel?: string;
  onModelChange?: (model: string) => void;
  actions?: PromptAction[];
  onAction?: (action: string) => void;
  onSubmit?: (value: string, model?: string) => void | Promise<void>;
  loading?: boolean;
  stopping?:boolean;
  allowSteer?: boolean;
  loadingSubmitLabel?:string;
  hasAttachments?: boolean;
  onStop?: () => void;
  minRows?: number;
  maxRows?: number;
  leadingAction?: ReactNode;
  toolbarContent?: ReactNode;
  contextAction?: ReactNode;
  className?: string;
}

export function PromptInput({
  commands,
  value,
  defaultValue = "",
  onValueChange,
  models = [],
  model,
  defaultModel,
  onModelChange,
  actions = [],
  onAction,
  onSubmit,
  loading = false,
  stopping = false,
  allowSteer = false,
  loadingSubmitLabel = "补充指令",
  hasAttachments = false,
  onStop,
  minRows = 2,
  maxRows = 8,
  leadingAction,
  toolbarContent,
  contextAction,
  className,
  disabled,
  placeholder = "Ask the agent to do something…",
  "aria-label": ariaLabel = "Prompt",
  onPaste,
}: PromptInputProps) {
  const reduce = useReducedMotion() ?? false;
  const editorRef = useRef<PromptHandle>(null);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [internalModel, setInternalModel] = useState(
    defaultModel ?? models[0]?.value,
  );
  const [actionsOpen, setActionsOpen] = useState(false);
  const currentValue = value ?? internalValue;
  const currentModelValue = model ?? internalModel;
  const currentModel = models.find(
    (option) => option.value === currentModelValue,
  );
  const canSubmit = (Boolean(currentValue.trim())||hasAttachments) && !disabled && !stopping && (!loading || allowSteer);
  const stopButton=loading&&(!allowSteer||!(currentValue.trim()||hasAttachments)||stopping);

  const setValue = (next: string) => {
    if (value === undefined) setInternalValue(next);
    onValueChange?.(next);
  };

  const setModel = (next: string) => {
    if (model === undefined) setInternalModel(next);
    onModelChange?.(next);
  };

  const slash = useSlashCommands({
    commands, draft:currentValue, editor:editorRef, update:setValue, models,
    model:currentModelValue, selectModel:setModel, disabled:disabled||stopping, loading
  });

  const submit = (draft: string | null) => {
    if (draft === null || disabled || stopping || slash.intercept(draft) || (loading && !allowSteer)) return;
    const prompt = draft.trim();
    if (!prompt && !hasAttachments) return;
    onSubmit?.(prompt, currentModelValue);
    if (value === undefined) setInternalValue("");
    editorRef.current?.focus();
  };

  const left: NativeChatComposerControl[] = [];
  const right: NativeChatComposerControl[] = [];
  if (actions.length) left.push({ id: "attachments", content: (
    <MorphPopover open={actionsOpen} onOpenChange={setActionsOpen}>
      <MorphPopoverTrigger>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled || stopping || (loading&&!allowSteer)}
          aria-label={localize("添加附件或数据范围")}
          className="size-8 rounded-full"
        >
          <motion.span
            aria-hidden="true"
            animate={{ rotate: actionsOpen ? 45 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
          >
            <Plus className="size-4" />
          </motion.span>
        </Button>
      </MorphPopoverTrigger>

      <MorphPopoverContent
        side="top"
        align="start"
        sideOffset={8}
        radius={12}
        className="composer-add-menu w-60 p-1.5"
      >
        {actions.map((action,index) => (
        <Fragment key={action.value}>
          {action.group && action.group!==actions[index-1]?.group && <div className="composer-add-label">{localize(action.group)}</div>}
          <button
            type="button"
            disabled={action.disabled}
            onClick={() => {
              onAction?.(action.value);
              setActionsOpen(false);
            }}
            className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:bg-muted disabled:pointer-events-none disabled:opacity-50"
          >
            {action.icon ? (
              <span className="mt-0.5 grid size-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4">
                {action.icon}
              </span>
            ) : null}
            <span className="min-w-0">
              <span className="block text-sm text-foreground">
                {localize(action.label)}
              </span>
              {action.description ? (
                <span className="mt-0.5 block text-sm leading-4 text-muted-foreground">
                  {localize(action.description)}
                </span>
              ) : null}
            </span>
          </button>
        </Fragment>
        ))}
      </MorphPopoverContent>
    </MorphPopover>
  ) });
  if (leadingAction) left.push({ id: "leading", content: leadingAction });
  if (toolbarContent) left.push({ id: "permissions", content: toolbarContent });
  if (contextAction) right.push({ id: "usage", content: contextAction, priority: 0 });
  if (models.length) right.push({ id: "model", content: (
    <Select
      value={currentModelValue}
      onValueChange={setModel}
      disabled={disabled || loading}
      className="prompt-input-model min-w-0"
    >
      <SelectTrigger aria-label={typeof currentModel?.label === "string" ? currentModel.label : undefined} className="prompt-input-model-trigger h-8 w-auto max-w-52 rounded-xl border-0 bg-transparent px-2 py-0 text-sm hover:bg-muted focus-visible:ring-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {currentModel?.icon ? (
            <span className="grid size-4 shrink-0 place-items-center text-muted-foreground [&_svg]:size-3.5">
              {currentModel.icon}
            </span>
          ) : null}
          <span className="truncate text-muted-foreground">
            <span className="prompt-model-full">{currentModel?.label ?? "Choose model"}</span>
            <span className="prompt-model-short">{localize(currentModel?.shortLabel ?? currentModel?.label ?? "Choose model")}</span>
          </span>
        </span>
      </SelectTrigger>
      <SelectContent className="left-auto right-0 w-52">
        {models.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            className="py-2"
          >
            <span className="flex min-w-0 items-center gap-2">
              {option.icon ? (
                <span className="grid size-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4">
                  {option.icon}
                </span>
              ) : null}
              <span className="min-w-0 truncate text-sm text-foreground">
                {localize(option.label)}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ) });
  const primary = (
    <NativeChatComposerPrimaryButton
      type={stopButton ? "button" : "submit"}
      focusComposer={() => editorRef.current?.focus()}
      disabled={stopButton ? !onStop||stopping : !canSubmit}
      aria-label={localize(stopping&&loading?'正在停止':stopButton ? "停止回复" : slash.commandMode ? "执行快捷命令" : loading ? loadingSubmitLabel : "发送消息")}
      onClick={stopButton ? onStop : undefined}
    >
      {/* A spinner must unmount with the acknowledged stop. AnimatePresence
          otherwise keeps the outgoing infinite animation alive during exit. */}
      {stopping&&loading ? <Loader2 className="size-4 composer-stopping-icon"/> :
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={stopButton ? "stop" : "send"}
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 3, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.8 }}
          transition={reduce ? { duration: 0 } : SPRING_SWAP}
          className="grid place-items-center"
        >
          {stopButton ? (
            <Square className="size-3 fill-current" />
          ) : (
            <ArrowUp className="size-4" />
          )}
        </motion.span>
      </AnimatePresence>}
    </NativeChatComposerPrimaryButton>
  );

  return (
    <form
      ref={slash.anchor}
      data-composer-field=""
      onSubmit={event => { event.preventDefault(); submit(editorRef.current?.read() ?? null); }}
      className={cn(
        "relative w-full rounded-2xl border border-border/80 bg-background p-2 transition-colors focus-within:border-foreground/25",
        disabled && "opacity-60",
        className,
      )}
    >
      {slash.popup}
      <NativeChatPromptEditor
        {...slash.editorProps}
        ref={editorRef}
        value={currentValue}
        disabled={disabled}
        placeholder={placeholder}
        label={ariaLabel}
        minRows={minRows}
        maxRows={maxRows}
        onPaste={onPaste}
        onChange={setValue}
        onSubmit={submit}
      />
      <NativeChatComposerToolbar
        left={left}
        right={right}
        primary={primary}
        focusComposer={() => editorRef.current?.focus()}
      />
    </form>
  );
}
