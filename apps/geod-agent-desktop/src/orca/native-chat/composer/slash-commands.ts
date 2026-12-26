/** Local commands only. Paths, prose and pasted URLs are regular messages. */
export const commands = [
  {id:'map', label:'地图选范围', aliases:'地图 选区 范围 绘制 框选 地图选区 ditu xuanqu draw area'},
  {id:'import', label:'导入范围', aliases:'导入 文件 数据库 链接 矢量 数据源 导入文件 导入数据库 daoru file database postgis'},
  {id:'sources', label:'图源管理', aliases:'图源 底图 瓦片 影像 tuyuan layers tiles'},
  {id:'tasks', label:'任务与成果', aliases:'任务 下载 进度 成果 当前任务 renwu jobs downloads results'},
  {id:'model', label:'切换模型', aliases:'模型 渠道 更换模型 moxing provider channels'},
  {id:'skills', label:'选择技能', aliases:'技能 扩展 插件 连接器 jineng extensions'},
  {id:'compact', label:'压缩上下文', aliases:'上下文 压缩 整理 历史 yasuo summarize compress'},
  {id:'new', label:'新对话', aliases:'新建 新会话 新建会话 新建对话 新聊天 xinjian chat conversation'},
  {id:'status', label:'上下文与额度', aliases:'状态 余额 额度 用量 上下文 费用 zhuangtai context credits usage balance'}
] as const

export type CommandId = typeof commands[number]['id']
export type LocalAction = Exclude<CommandId, 'model'|'skills'|'status'>

function normalized(s: string) {
  return s.normalize('NFKC').toLowerCase()
}

/** Only the first token owns the command. Preserve a trailing draft verbatim.
 * A path like /map/data and a slash inside ordinary text must never be intercepted. */
export function slashInput(text: string) {
  const match = /^[ \t\u3000]*[/／]([\p{L}\p{M}\p{N}_-]{0,48})(?:[ \t\u3000]+([^]*))?$/u.exec(text)
  if (!match) return null
  const query = normalized(match[1])
  const exact = commands.find(c => c.id === query)
  // Some IMEs commit an extra space after the candidate. A trailing space
  // should not turn a local keyword into a model request.
  if (match[2] !== undefined && !exact && (match[2] || !matchCommands(query).length)) return null
  return {query, remainder: match[2] ?? '', exact: exact?.id}
}

export function matchCommands(query: string) {
  const term = normalized(query)
  const score = (c: typeof commands[number]) =>
    !term || c.id === term ? 0 :
    c.id.startsWith(term) ? 1 :
    c.label.startsWith(term) ? 2 :
    c.label.includes(term) || c.id.includes(term) ? 3 :
    c.aliases.split(' ').some(alias => alias.includes(term)) ? 4 : 5
  return commands.filter(c => score(c)<5).sort((a,b)=>score(a)-score(b))
}
