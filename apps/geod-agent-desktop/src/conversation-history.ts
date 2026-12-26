import type { SavedChat, DisplayMessage } from "./pending-generations";

/** Reopening an unused page keeps its draft and attachments in the same session. */
export function canReuseEmptyConversation(chat:SavedChat,targetDirectory?:string,running=false):boolean {
  return !running && !chat.archived && !chat.pendingId && !chat.planId && !chat.planIds?.length
    && !chat.messages.length && !chat.display.length && !chat.queuedInputs?.length
    && !chat.title && !chat.forkFromConversationId
    && (!targetDirectory || chat.workspaceDirectory===targetDirectory);
}

export function conversationActivity(chat:Pick<SavedChat,'completedReplyId'|'readReplyId'>,running=false):'running'|'unread'|'idle'{
  if(running)return 'running';
  return chat.completedReplyId&&chat.completedReplyId!==chat.readReplyId?'unread':'idle';
}

type DisplayedText = Pick<DisplayMessage, "content" | "attachedBoundary">;

/** Only names and counts belong to a past message. A caption cannot select or authorize an area. */
export function userMessageParts(message: DisplayedText) {
  const { content, attachedBoundary } = message;
  if (attachedBoundary !== undefined) return { text: content, boundary: attachedBoundary };
  // Older versions appended this exact line. Leave quoted text and partial matches alone.
  const match = /\r?\n已附加边界：([^\r\n]+) · ([1-9]\d{0,8}) 个面$/u.exec(content);
  return match ? { text: content.slice(0, match.index), boundary: { name: match[1], polygonCount: Number(match[2]) } }
    : { text: content, boundary: null };
}

function portableText(message: DisplayMessage) {
  const area = message.role === "user" && message.attachedBoundary;
  return area ? message.content + "\n已附加边界：" + area.name + " · " + area.polygonCount + " 个面" : message.content;
}

export function conversationTitle(chat: Pick<SavedChat, "title" | "display">,fallback="新对话"): string {
  const first = chat.display.find(message => message.role === "user");
  return chat.title || (first && userMessageParts(first).text.slice(0,34)) || fallback;
}
export function orderedConversations(chats: SavedChat[]): SavedChat[] {
  return [...chats].sort((a,b) => Number(!!b.pinned)-Number(!!a.pinned) || (Date.parse(b.updatedAt ?? "") || 0)-(Date.parse(a.updatedAt ?? "") || 0));
}
export function searchConversations(chats: SavedChat[], query: string, archived = false): SavedChat[] {
  const words = query.trim().normalize("NFKC").toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return orderedConversations(chats.filter(chat => !!chat.archived === archived && (!words.length || words.every(word =>
    [conversationTitle(chat), ...chat.display.map(portableText)].join("\n").normalize("NFKC").toLocaleLowerCase().includes(word)))));
}
/** Portable text history never grants plan, file, image, tool or workspace ownership. */
export function exportConversation(chat: SavedChat, format: "json" | "markdown"): string {
  const title = conversationTitle(chat);
  if (format === "markdown") return `# ${title.replaceAll("\n", " ")}\n\n` + chat.display.filter(message => message.role !== "tool" && message.phase !== "progress").map(message => `## ${message.role === "user" ? "User" : "Assistant"}\n\n${portableText(message)}${message.images?.length ? `\n\n[${message.images.length} image attachment(s)]` : ""}${message.documents?.length?`\n\n[Document attachments: ${message.documents.map(file=>file.name).join(', ')}]`:''}`).join("\n\n");
  return JSON.stringify({ product:"geod-agent", schemaVersion:1, exportedAt:new Date().toISOString(), conversation:{
    title,
    messages:chat.messages.filter(message => message.role !== "tool" && typeof message.content === "string").map(message => ({role:message.role,content:message.content})),
    display:chat.display.map(message => ({role:message.role,content:portableText(message),phase:message.phase,
      ...(message.role === "user" && message.attachedBoundary === null ? { attachedBoundary: null } : {}),
      ...((message.images?.length||message.documents?.length) ? {attachmentNames:[...(message.images??[]).map(image=>image.name),...(message.documents??[]).map(file=>file.name)]} : {})})),
  } }, null, 2);
}
export function importConversation(text: string, id: string): SavedChat {
  if (new TextEncoder().encode(text).byteLength > 16*1024*1024) throw new Error("会话文件超过 16 MB，请拆分后导入。");
  let value;
  try { value = JSON.parse(text); } catch { throw new Error("会话文件不是有效的 JSON。"); }
  const chat = value?.product === "geod-agent" && value?.schemaVersion === 1 ? value.conversation : null;
  if (!chat || typeof chat !== "object" || !Array.isArray(chat.messages) || !Array.isArray(chat.display)
    || chat.messages.length > 100_000 || chat.display.length > 100_000) throw new Error("请选择 GeoD 导出的会话 JSON 文件。");
  const messages = chat.messages.map((message: Record<string,unknown>) => {
    if (!message || !["user","assistant"].includes(String(message.role)) || typeof message.content !== "string") throw new Error("会话文字历史损坏。");
    return {role:message.role as "user"|"assistant",content:message.content};
  });
  const display: DisplayMessage[] = chat.display.map((message: Record<string,unknown>, index: number) => {
    if (!message || !["user","assistant","tool"].includes(String(message.role)) || typeof message.content !== "string") throw new Error("会话显示记录损坏。");
    return {id:`import-${id}-${index}`,role:message.role as DisplayMessage["role"],content:message.content,
      // A literal caption stays ordinary text. Never trust imported metadata or geometry.
      ...(message.role === "user" && message.attachedBoundary === null ? { attachedBoundary: null } : {}),
      ...(message.phase === "progress" || message.phase === "final" ? {phase:message.phase} : {})};
  });
  return {conversationId:id, title:typeof chat.title === "string" ? chat.title.trim().slice(0,120) : undefined,
    messages,display,updatedAt:new Date().toISOString(),planIds:[],engine:"codex",archived:false,pinned:false};
}
