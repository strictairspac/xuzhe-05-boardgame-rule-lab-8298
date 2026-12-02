import config from '../../brief.json'

export const meta = config
export const routes = ['/', '/records', '/trial', '/workbench', '/handoff'] as const
// 与 routes 顺序对齐的导航标签（meta.modules 仍是四个业务模块，首页等位置继续按原索引使用）。
export const navLabels = [meta.modules[0], meta.modules[1], meta.modules[2], '规则演算', meta.modules[3]] as const
export const roles = [
  { value: 'operator', label: '录入员' },
  { value: 'reviewer', label: '复核员' },
  { value: 'reader', label: '访客' },
] as const

export function numberLabel(value: number) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
}

export function rowTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
