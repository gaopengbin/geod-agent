import { getLocale } from '@/i18n'

const translations: Record<string, string> = {
  'Close tab {{value0}}': '关闭标签页 {{value0}}',
  'Resize split': '调整分屏大小',
  'New split': '新建分屏',
  'Show less': '收起',
  'Show full message': '展开完整消息',
  'Edit message': '编辑消息',
  'More chat controls': '更多对话操作',
  'Delete': '移除待发送消息'
}

// Keep upstream keys intact. GeoD controls the language of the desktop window.
export function useTranslate() {
  return (_key: string, fallback: string, args?: {value0: string}) =>
    (getLocale() === 'zh-CN' ? translations[fallback] ?? fallback : fallback).replace('{{value0}}', () => args?.value0 ?? '')
}
