window.__ModuleLoader__.load({
  id: '@local/datasource',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const zh = {
      nav: '数据源',
      deskMissing: '知识库插件未加载，数据源卡片暂不可用',
    }
    const en = {
      nav: 'Data sources',
      deskMissing: 'The knowledge plugin is not loaded, so source cards are unavailable',
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const ns = 'local.datasource'
        ctx.effect(() => ctx.locale.register(ns, { zh, en }), 'datasource.locale')
        const t = () => ctx.locale.bind(ns)
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'local-datasource',
          order: 40,
          label: () => t()('nav'),
          locale: ns,
        }, function DatasourceSettings() {
          // 知识库面板由 @local/wiki 通过 ctx.provide('localSourceDesk') 提供。
          // 缺失时（wiki 未装或未启用）不再渲染占位页，而是提示后保持空态。
          const desk = ctx.get('localSourceDesk')
          if (!desk?.create) return h('p', { className: 'lds-wait' }, t()('deskMissing'))
          // create() 每次返回一个新的函数标识；直接当组件用会让 React 认为类型变了，
          // 每次父级渲染都卸载重挂，知识库面板里的 tab/选中等状态全丢。
          // useMemo 把它固定下来，只在 desk 服务本身变化时才重建。
          const Desk = React.useMemo(() => desk.create(), [desk])
          return h(Desk)
        })), 'datasource.settings')
      },
    }
  },
  meta: () => ({
    stylesheets: {
      'datasource/client.js': {
        // 内联文本：不引用 factory 内的变量，也不新增顶层 const
        // （combo 会把多个包的脚本拼成同一段，顶层同名声明会 SyntaxError）。
        // 模板字面量：CSS 原文直接嵌入，不需要 JSON 转义。
        text: () => `
.lds-wait { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
`,
      },
    },
  }),
})
