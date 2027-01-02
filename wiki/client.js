window.__ModuleLoader__.load({
  id: '@local/wiki',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React
    // 悬停卡要挂到 document.body，才能逃出面板的 overflow。react-dom 不可用时退回同层 fixed。
    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (typeof reactDom?.createPortal === 'function') createPortal = reactDom.createPortal
    } catch {
      createPortal = null
    }
    const zh = {
      nav: '知识库',
      intro: '每个知识库单独选择数据源。采集和编译只使用这个库绑定的来源',
      emptyBases: '还没有知识库',
      createBase: '新建知识库',
      createTitle: '新增知识库',
      baseName: '名称',
      baseDescription: '说明',
      unbind: '解除绑定',
      unbound: '已解除绑定',
      settings: '设置',
      baseConfig: '知识库配置',
      defaultMark: '默认',
      setDefault: '设为默认',
      pickBase: '知识库',
      pickBaseHint: '选择当前对话使用的知识库',
      pickBaseEmpty: '没有匹配的知识库',
      composerBase: '知识库',
      defaultsHint: '这里保存连接和默认采集范围。知识库绑定时先用这套，可以在知识库里单独调整',
      scopeInherited: '使用数据源默认范围',
      scopeOverride: '本知识库已单独调整范围',
      scopeDefaultTag: '默认范围',
      useDefaultScope: '恢复默认范围',
      confirmSource: '删除数据源「{name}」',
      confirmBodySource: '删除后各个知识库都不再使用这个连接',
      stepType: '选择类型',
      stepConfig: '配置数据源',
      stepScope: '选择范围',
      stepSync: '同步策略',
      existingTab: '已有数据源',
      newTab: '新增数据源',
      mysqlHint: '读取 MySQL 的表结构、字段和采样',
      pgHint: '读取 PostgreSQL 的表结构、字段和采样',
      mongoHint: '读取 MongoDB 的集合、字段和采样',
      syncLater: '稍后采集',
      syncNow: '保存后立即采集',
      syncHint: '保存后可以马上采集，也可以回到数据源卡片再采集',
      next: '下一步',
      prev: '上一步',
      wizardAdd: '添加数据源',
      wizardEdit: '编辑数据源',
      sectionBasic: '基本信息',
      sectionCredential: '凭证',
      more: '更多',
      removeBase: '删除知识库',
      emptyPages: '还没有页面。采集原料后可以编译',
      emptyMaterials: '还没有原料',
      emptySources: '还没有数据源',
      emptyProposals: '没有待处理的提议',
      sources: '数据源',
      materials: '原料',
      wiki: 'Wiki',
      proposals: '提议',
      search: '搜索页面',
      promote: '提升草稿',
      accept: '接受',
      reject: '拒绝',
      compile: '编译',
      compiling: '编译中',
      colName: '文件名',
      colTag: '标签',
      colStatus: '状态',
      aliases: '别名：',
      backlinks: '被链接',
      sourceDocs: '来源文档',
      groupBasic: '基础',
      groupStore: '存储与数据',
      sectionInfo: '基本信息',
      sectionSources: '数据源',
      sectionInfoHint: '名称和说明只属于这个知识库',
      sectionSourcesHint: '采集和编译只使用这里绑定的数据源',
      settingsLive: '数据源的绑定会立即生效',
      needSession: '先打开一个会话，再使用知识库',
      published: '已发布',
      draft_only: '草稿',
      published_with_draft: '有未发布草稿',
      archived: '已归档',
      captured: '待编译',
      decided: '已编译',
      failed: '失败',
      review: '待审核',
      reviewInProposals: '编译后到提议里审核',
      delete: '删除',
      entity: '实体',
      concept: '概念',
      relation: '关联',
      summary: '概览',
      synthesis: '综合',
      comparison: '对照',
      index: '索引',
      addSourceCard: '新增数据源',
      save: '保存',
      cancel: '取消',
      remove: '删除',
      collect: '采集',
      name: '名称',
      host: '主机',
      port: '端口',
      database: '库名',
      username: '用户名',
      password: '密码',
      passwordKeep: '密码（留空不修改）',
      collected: '新入库 {captured} 条，已有 {reused} 条',
      saved: '已保存',
      removed: '已删除',
      readerEmpty: '从左侧选择一个页面',
      traceEmpty: '还没有可核对的加工记录',
      traceUnabsorbed: '这份页面写成之后，原料又有了新的一代，这一页还没吸收。',
      traceOverview: '概览',
      traceInput: '输入',
      traceOutput: '输出',
      traceRaw: '原始 JSON',
      traceStarted: '开始',
      traceFinished: '结束',
      traceDuration: '耗时',
      traceStatus: '状态',
      traceError: '失败原因',
      traceKnowledge: '知识处理',
      traceCollect: '采集',
      traceCollectL0: '结构与剖析',
      traceScaffold: '规则抽取',
      traceExtractLead: '模型深挖',
      traceCompile: '编译',
      traceProject: '技术投影',
      traceCorroborate: '印证',
      traceDone: '已完成',
      traceRunning: '进行中',
      traceFailed: '失败',
      traceSkipped: '未执行',
      tracePartial: '部分完成',
      traceRefused: '已拒绝',
      tracePipeline: '处理流水线',
      traceHistory: '加工记录',
      traceChanges: '本次改动',
      traceChange_captured: '新入库',
      traceChange_updated: '更新',
      traceChange_refreshed: '内容已变',
      traceChange_kept: '沿用',
      traceChange_closed: '本代已写入',
      traceChange_open: '留下',
      traceChange_addressed: '已写入',
      traceChange_gap: '记下缺口',
      traceChange_published: '发布',
      traceChange_draft: '草稿',
      traceNote_kept: '深挖沿用上次',
      traceNote_extracted: '已深挖',
      traceNote_gap: '有缺口',
      traceIdentity: '同指',
      traceWrite: '写页',
      traceCheck: '核对',
      traceStages: '阶段',
      traceReason_lead_idle: '模型请求没有返回，深挖没有收束，规则脚手架仍在',
      traceReason_no_model: '模型未完成深挖，保留规则脚手架',
      traceReason_not_extracted: '尚未抽取',
      traceReason_no_corroboration: '尚未印证',
      traceReason_material_missing: '来源原料已不在库中',
      traceReason_lead_finished_without_model_extract: 'Lead 结束时仍没有模型抽取',
      traceReason_lead_finished_without_corroboration: 'Lead 结束时覆盖清单仍只有未建模缺口',
      scopeDbMenu: '选择库',
      scopeDbRatio: '（{selected}/{total}）',
      scopeTablesLabel: '选择库表',
      scopeSummary: '已选 {databases} 个库，{tables} 张表',
      scopeDefault: '默认库全部表',
      defaultDatabase: '默认库',
      alreadyAdded: '已添加',
      testConnection: '测试连接',
      connectReady: '连接成功，可以继续',
      connectRequired: '测试连接成功后才能继续',
      scopeLoading: '正在读取库和表',
      scopeEmpty: '没有可读的表',
      close: '关闭',
      stop: '取消任务',
      taskCollect: '正在采集',
      taskCompile: '正在编译',
      openLead: '查看详情',
      leads: '子智能体',
      openAside: '在侧栏打开',
      viewChat: '对话',
      viewTrajectory: '轨迹',
      sessionHierarchy: '会话层级',
      activity: '活动',
      subagentChat: '子智能体对话',
      activityEmpty: '当前没有正在执行的采集或编译',
      backgroundTask: '后台任务',
      unitHour: '时',
      unitMinute: '分',
      unitSecond: '秒',
      leadsDone: '{done}/{total} 已完成',
      leadsMore: '展开其余 {count} 个',
      leadsLess: '收起',
      leadRunning: '执行中',
      leadDone: '已完成',
      leadOwner: '负责人',
      leadContinuable: '可继续',
      taskDone: '任务完成',
      collectPartial: '已采集，还有缺口',
      collectCount: '已入库 {captured} / 范围 {scope}',
      compilePartial: '已投影，印证未完成',
      taskCancelled: '任务已取消',
      taskFailed: '任务失败',
      taskProgress: '{done}/{total}',
      collectOk: '采集成功',
      collectFail: '采集失败',
      collectFailDetail: '采集失败：{reason}',
      collectPhaseCatalog: '读取结构',
      collectPhaseCount: '统计行数',
      collectPhaseProfile: '剖析',
      collectProgressDetail: '({current}/{total}) {phase} {detail}',
      collectTable: '{table} 表',
      filterAll: '全部',
      stepSources: '点开数据源选择库和表，再开始采集',
      stepMaterials: '数据库原料先按数据源分开，再按表、值域、连接、字典列出',
      folderTable: '表',
      folderDomain: '值域',
      folderLink: '连接',
      folderDict: '字典',
      folderOther: '其他',
      unnamedSource: '数据源 {id}',
      stepWiki: '编译完成后，在这里按类型阅读页面',
      stepProposals: '需要人工确认的编译结果会出现在这里',
      reviewAsk: '请判断两列是不是同一个业务编号',
      reviewGuide: [
        '## 要判断的事',
        '',
        '请确认下面两列是不是同一个业务编号',
        '',
        '## 这些数字怎么看',
        '',
        '- 基数：这一列有多少个不同值',
        '- 区分度：基数占非空采样行的比例。接近 1 才像主键；远小于 1 表示一个值被很多行共用',
        '- 包含率：当前列记为 A，对面列记为 B，这一格是 |A∩B| / |A|。100% 只表示 A 的取值都出现在 B 里',
        '- Jaccard：两边取值集合的重合程度。接近 1 表示几乎是同一组值',
        '- 不同值很少时，重合也可能是碰巧，所以要人确认',
        '',
        '## 接受和拒绝',
        '',
        '接受：认可这层关联。这条提议如果带有关系页正文，会写成 Wiki 页；否则只关闭提议',
        '拒绝：不建立这层关联，已有页面不变',
      ].join('\n'),
      deleteKeeps: '接受只关闭这条删除提议，不会删除页面',
      confirmUnbind: '解除「{name}」的绑定',
      confirmDelete: '删除知识库「{name}」',
      confirmClear: '清空「{name}」的全部原料',
      confirmMaterial: '删除原料「{name}」',
      confirmBodyBase: '确认后删除这个知识库，以及它自己的原料、页面和数据源副本',
      confirmBodyClear: '只删除原料，已编译的页面会保留',
      confirmBodyMaterial: '删除后可以重新采集',
      confirmBodyUnbind: '解除后不再从这个数据源采集，已有原料和页面会保留',
      clearMaterials: '清空原料',
      removeMaterial: '删除这条',
      readerEmptyMaterial: '从左侧选择一条原料',
      collectNone: '未采集',
      connectUnknown: '未检测',
      connectOk: '已连通',
      connectFailed: '连接失败',
      modeColumns: '目录和列表',
      modeReader: '目录和正文',
      editScope: '编辑范围',
      noDesc: '暂无描述',
      failDetailTitle: '编译失败',
      failProcess: '编译过程',
      failReason: '失败原因',
      failStageCompile: '生成页面决策',
      failStageApply: '写入页面',
      failStageProject: '检索投影',
      failHint: '修好原因后，点「编译原料」可重试这条',
      failUnknown: '未记录失败原因',
    }
    const en = {
      nav: 'Knowledge',
      intro: 'Each knowledge base chooses its own data sources. Collect and compile use only the sources bound to that base',
      emptyBases: 'No knowledge bases yet',
      createBase: 'New knowledge base',
      createTitle: 'New knowledge base',
      baseName: 'Name',
      baseDescription: 'Description',
      unbind: 'Unbind',
      unbound: 'Unbound',
      settings: 'Settings',
      baseConfig: 'Knowledge base',
      defaultMark: 'Default',
      setDefault: 'Set as default',
      pickBase: 'Knowledge',
      pickBaseHint: 'Choose the knowledge base for this conversation',
      pickBaseEmpty: 'No matching knowledge base',
      composerBase: 'Knowledge',
      defaultsHint: 'Connections and the default collect scope live here. A knowledge base starts from this default and can change its own copy',
      scopeInherited: 'Using the data source default',
      scopeOverride: 'This knowledge base uses its own scope',
      scopeDefaultTag: 'default range',
      useDefaultScope: 'Use the default scope',
      confirmSource: 'Delete data source "{name}"',
      confirmBodySource: 'Knowledge bases will no longer use this connection',
      stepType: 'Choose type',
      stepConfig: 'Configure',
      stepScope: 'Choose scope',
      stepSync: 'Sync',
      existingTab: 'Existing sources',
      newTab: 'New source',
      mysqlHint: 'Read MySQL tables, columns and a sample',
      pgHint: 'Read PostgreSQL tables, columns and a sample',
      mongoHint: 'Read MongoDB collections, fields and a sample',
      syncLater: 'Collect later',
      syncNow: 'Collect after save',
      syncHint: 'Collect can start when you save, or later from the source card',
      next: 'Next',
      prev: 'Back',
      wizardAdd: 'Add data source',
      wizardEdit: 'Edit data source',
      sectionBasic: 'Profile',
      sectionCredential: 'Credentials',
      more: 'More',
      removeBase: 'Delete knowledge base',
      emptyPages: 'No pages yet. Collect materials, then compile',
      emptyMaterials: 'No materials yet',
      emptySources: 'No data sources yet',
      emptyProposals: 'No open proposals',
      sources: 'Sources',
      materials: 'Materials',
      wiki: 'Wiki',
      proposals: 'Proposals',
      search: 'Search pages',
      promote: 'Promote draft',
      accept: 'Accept',
      reject: 'Reject',
      compile: 'Compile',
      compiling: 'Compiling',
      colName: 'Name',
      colTag: 'Tag',
      colStatus: 'Status',
      aliases: 'Aliases: ',
      backlinks: 'Linked from',
      sourceDocs: 'Source documents',
      groupBasic: 'Basics',
      groupStore: 'Storage',
      sectionInfo: 'Profile',
      sectionSources: 'Sources',
      sectionInfoHint: 'Name and description belong to this knowledge base',
      sectionSourcesHint: 'Collect and compile use only the sources bound here',
      settingsLive: 'Source bindings apply immediately',
      needSession: 'Open a session before using Knowledge',
      published: 'Published',
      draft_only: 'Draft',
      published_with_draft: 'Unpublished draft',
      archived: 'Archived',
      captured: 'Captured',
      decided: 'Decided',
      failed: 'Failed',
      review: 'Review',
      reviewInProposals: 'Review in Proposals after compile',
      delete: 'Delete',
      entity: 'Entity',
      concept: 'Concept',
      relation: 'Relation',
      summary: 'Summary',
      synthesis: 'Synthesis',
      comparison: 'Comparison',
      index: 'Index',
      addSourceCard: 'New source',
      save: 'Save',
      cancel: 'Cancel',
      remove: 'Delete',
      collect: 'Collect',
      name: 'Name',
      host: 'Host',
      port: 'Port',
      database: 'Database',
      username: 'Username',
      password: 'Password',
      passwordKeep: 'Password (leave blank to keep)',
      collected: 'Captured {captured}, already stored {reused}',
      saved: 'Saved',
      removed: 'Deleted',
      readerEmpty: 'Choose a page from the list',
      traceEmpty: 'No processing trace to review yet',
      traceUnabsorbed: 'A newer material generation exists and is not part of this page version.',
      traceOverview: 'Overview',
      traceInput: 'Input',
      traceOutput: 'Output',
      traceRaw: 'Raw JSON',
      traceStarted: 'Started',
      traceFinished: 'Finished',
      traceDuration: 'Duration',
      traceStatus: 'Status',
      traceError: 'Failure',
      traceKnowledge: 'Knowledge processing',
      traceCollect: 'Collect',
      traceCollectL0: 'Schema and profile',
      traceScaffold: 'Rule extract',
      traceExtractLead: 'Model extract',
      traceCompile: 'Compile',
      traceProject: 'Technical projection',
      traceCorroborate: 'Corroboration',
      traceIdentity: 'Identity',
      traceWrite: 'Write',
      traceCheck: 'Check',
      traceChange_captured: 'Captured',
      traceChange_refreshed: 'Content changed',
      traceChange_kept: 'Kept',
      traceChange_closed: 'Generation closed',
      traceChange_open: 'Left open',
      traceChange_published: 'Published',
      traceChange_draft: 'Draft',
      traceNote_kept: 'Deep extract kept',
      traceNote_extracted: 'Deep extracted',
      traceNote_gap: 'Gap',
      traceDone: 'Done',
      traceRunning: 'Running',
      traceFailed: 'Failed',
      traceSkipped: 'Not run',
      tracePartial: 'Partial',
      traceRefused: 'Refused',
      tracePipeline: 'Processing pipeline',
      traceStages: 'Stages',
      traceReason_lead_idle: 'The model request returned nothing, so deep extract never closed and the rule scaffold remains',
      traceReason_no_model: 'Model extract did not finish; the rule scaffold remains',
      traceReason_not_extracted: 'Not extracted yet',
      traceReason_no_corroboration: 'Not corroborated yet',
      traceReason_material_missing: 'Source material is no longer stored',
      traceReason_lead_finished_without_model_extract: 'The lead finished without a model extract',
      traceReason_lead_finished_without_corroboration: 'The lead finished while coverage was still only the no-model gap',
      scopeDbMenu: 'Choose databases',
      scopeDbRatio: '({selected}/{total})',
      scopeTablesLabel: 'Choose tables',
      scopeSummary: '{databases} databases, {tables} tables selected',
      scopeDefault: 'All tables in the default database',
      defaultDatabase: 'Default database',
      alreadyAdded: 'Already added',
      testConnection: 'Test connection',
      connectReady: 'Connection succeeded. You can continue',
      connectRequired: 'Test the connection before continuing',
      scopeLoading: 'Reading databases and tables',
      scopeEmpty: 'No tables to read',
      close: 'Close',
      stop: 'Cancel task',
      taskCollect: 'Collecting',
      taskCompile: 'Compiling',
      openLead: 'View details',
      leads: 'Subagents',
      openAside: 'Open in sidebar',
      viewChat: 'Chat',
      viewTrajectory: 'Trajectory',
      sessionHierarchy: 'Session hierarchy',
      activity: 'Activity',
      subagentChat: 'Subagent conversation',
      activityEmpty: 'No collection or compile is running',
      backgroundTask: 'Background task',
      unitHour: 'h ',
      unitMinute: 'm ',
      unitSecond: 's',
      leadsDone: '{done}/{total} done',
      leadsMore: 'Show {count} more',
      leadsLess: 'Show less',
      leadRunning: 'Running',
      leadDone: 'Done',
      leadOwner: 'Owner',
      leadContinuable: 'continuable',
      taskDone: 'Task finished',
      collectPartial: 'Collected; some tables still open',
      collectCount: '{captured} stored / {scope} in scope',
      compilePartial: 'Projected; corroboration did not finish',
      taskCancelled: 'Task cancelled',
      taskFailed: 'Task failed',
      taskProgress: '{done}/{total}',
      collectOk: 'Collected',
      collectFail: 'Collect failed',
      collectFailDetail: 'Collect failed: {reason}',
      collectPhaseCatalog: 'Reading schema',
      collectPhaseCount: 'Counting rows',
      collectPhaseProfile: 'Profiling',
      collectProgressDetail: '({current}/{total}) {phase} {detail}',
      collectTable: 'table {table}',
      filterAll: 'All',
      stepSources: 'Open a source to choose tables, then collect',
      stepMaterials: 'Database materials are grouped by data source, then by table, values, link, and dictionary',
      folderTable: 'Table',
      folderDomain: 'Values',
      folderLink: 'Links',
      folderDict: 'Dictionaries',
      folderOther: 'Other',
      unnamedSource: 'Source {id}',
      stepWiki: 'Compiled pages are grouped here by type',
      stepProposals: 'Compile results that need a person show up here',
      reviewAsk: 'Decide whether the two columns are the same business identifier',
      reviewGuide: [
        '## What to decide',
        '',
        'Confirm whether the two columns below are the same business identifier',
        '',
        '## How to read the numbers',
        '',
        '- Cardinality: how many distinct values the column has',
        '- Selectivity: cardinality divided by non-null sampled rows. Near 1 looks like a key; far below 1 means one value is shared by many rows',
        '- Containment: for the current column A and the other column B, the cell is |A∩B| / |A|. 100% means every value of A appears in B',
        '- Jaccard: how much the two value sets overlap. Near 1 means almost the same set',
        '- A small number of distinct values can overlap by chance, so a person has to confirm',
        '',
        '## Accept and reject',
        '',
        'Accept agrees with the link. If this proposal carries a relation page, that page is written; otherwise the proposal is only closed',
        'Reject does not create the link. Existing pages stay as they are',
      ].join('\n'),
      deleteKeeps: 'Accept only closes this delete proposal. It does not delete the page',
      confirmUnbind: 'Unbind "{name}"',
      confirmDelete: 'Delete knowledge base "{name}"',
      confirmClear: 'Clear every material in "{name}"',
      confirmMaterial: 'Delete material "{name}"',
      confirmBodyBase: 'This deletes the knowledge base and its own materials, pages, and data source copy',
      confirmBodyClear: 'Materials are deleted. Compiled pages stay',
      confirmBodyMaterial: 'You can collect it again after deletion',
      confirmBodyUnbind: 'This base will stop collecting from the source. Materials and pages stay',
      clearMaterials: 'Clear materials',
      removeMaterial: 'Delete this',
      readerEmptyMaterial: 'Choose a material from the list',
      collectNone: 'Not collected',
      connectUnknown: 'Not checked',
      connectOk: 'Connected',
      connectFailed: 'Connection failed',
      modeColumns: 'Directory and list',
      modeReader: 'Directory and article',
      editScope: 'Edit scope',
      noDesc: 'No description',
      failDetailTitle: 'Compile failed',
      failProcess: 'Compile steps',
      failReason: 'Failure reason',
      failStageCompile: 'Build page decisions',
      failStageApply: 'Write pages',
      failStageProject: 'Retrieval projection',
      failHint: 'After fixing the cause, click Compile to retry this material',
      failUnknown: 'No failure reason was recorded',
    }
    const panelId = 'local-wiki'
    // 角标推导是纯函数，放在 src/panel-marks.js 里可被单测直接调用。
    // bundle 内不能 import 包内 ESM，所以这里内联实现（两者由 parity 测试守护）。
    function isMarkSeen(record) {
      if (!record) return true
      if (!record.createdAt) return false
      return record.seenAt === record.createdAt
    }
    function markFor(marks, knowledgeBaseId, slot) {
      const record = (marks ?? []).find((item) => (
        item.knowledgeBaseId === knowledgeBaseId && item.slot === slot && !isMarkSeen(item)
      ))
      if (!record) return null
      if (record.count > 0) return { kind: 'count', count: record.count, tone: record.tone }
      return { kind: 'tone', tone: record.tone }
    }
    function navMarkOf(marks) {
      const unread = (marks ?? []).filter((item) => !isMarkSeen(item))
      if (unread.length === 0) return null
      const tone = unread.some((item) => item.tone === 'error') ? 'error'
        : unread.some((item) => item.tone === 'warn') ? 'warn'
          : 'ok'
      return { kind: 'count', count: unread.length, tone }
    }
    function deriveMarks({ task, tasks, marks = [], base = null }) {
      const running = []
      const push = (item) => {
        if (!item || item.status !== 'running') return
        if (running.some((have) => have === item || (have.id && have.id === item.id))) return
        running.push(item)
      }
      for (const item of tasks ?? []) push(item)
      push(task)
      const mine = !base
        ? (running.length === 1 && running[0].knowledgeBaseId ? running[0] : null)
        : (running.find((item) => item.knowledgeBaseId === base.id) ?? null)
      return {
        nav: running.length > 0 ? { kind: 'spinner' } : navMarkOf(marks),
        sources: mine?.kind === 'collect' ? { kind: 'spinner' } : (base ? markFor(marks, base.id, 'sources') : null),
        materials: mine?.kind === 'compile' ? { kind: 'spinner' } : (base ? markFor(marks, base.id, 'materials') : null),
        wiki: base ? markFor(marks, base.id, 'wiki') : null,
      }
    }
    /**
     * 面板的卡片视图：数据源卡片与知识库卡片。
     * 两个卡片共用同一套「徽标 / 标题 / 状态行 / 进度行」骨架与固定行高，
     * 区别只在数据来源 —— 这样新增一类卡片不必再抄一遍布局。
     * @param {object} deps
     * @param {(key: string) => string} deps.t 字典
     * @param {object} deps.collectView createCollectView 的产物
     * @param {(text: string) => any} deps.statusChip 状态点
     * @param {(event: Event) => void} deps.onCancelTask 取消当前任务
     * @returns {{sourceCard: Function, baseCard: Function}}
     */
    function createCards({ t, collectView, statusChip, onCancelTask }) {
      const { typeLetter, connectLabel, connectTone } = collectView

      /** 进行中的停止按钮。阶段和进度条在会话面板里，卡片只留状态和停止。 */
      const stopButton = (task) => h('button', {
        type: 'button',
        className: 'lwiki-icon-btn lwiki-ds-cancel',
        'aria-label': t('stop'),
        title: t('stop'),
        onClick: (event) => {
          event.stopPropagation()
          onCancelTask(task)
        },
      }, h(CloseIcon))

      return {
        /**
         * 数据源卡片。
         * @param {object} row 数据源
         * @param {object} opts 见调用点
         * @returns {any}
         */
        sourceCard(row, opts) {
          const progress = opts.progress
          const collecting = Boolean(progress && progress.status === 'running')
          const detail = opts.detail || opts.meta || ''
          return h('div', { className: 'lwiki-kb-shell', key: row.id },
            h('button', {
              type: 'button', className: 'lwiki-ds',
              disabled: opts.disabled || undefined,
              'data-collecting': collecting ? 'true' : undefined,
              'aria-pressed': opts.disabled ? 'false' : (opts.pressed ? 'true' : 'false'),
              'aria-busy': collecting ? 'true' : undefined,
              onClick: opts.disabled ? undefined : opts.onOpen,
            },
              // 四行：① 徽标(右下角连接状态点) + 名称  ② 连接/采集状态  ③ 滚动进度  ④ 注脚(库表统计)
              h('span', { className: 'lwiki-card-head' },
                h('span', { className: 'lwiki-badge-wrap' },
                  h('span', { className: 'lwiki-badge' }, typeLetter(row.type)),
                  // 连接状态做成徽标右下角的小圆点：成功绿、失败红、其他橙。
                  h('span', {
                    className: 'lwiki-badge-dot',
                    'data-tone': connectTone(row.connection) ?? 'unknown',
                    title: connectLabel(row.connection),
                    'aria-label': connectLabel(row.connection),
                    role: 'img',
                  }),
                ),
                h('span', { className: 'lwiki-kb-title', title: row.name }, row.name),
              ),
              // 连接状态已经由徽标右下角的小圆点表达，这一行只放采集状态，不再重复「已连通」。
              h('span', { className: 'lwiki-ds-line' },
                opts.collectLabel ? statusChip(opts.collectLabel, opts.collectTone) : null,

              ),
              h('span', { className: 'lwiki-ds-foot' },
                detail ? h('span', { className: 'lwiki-ds-detail' }, detail) : null,
              ),
            ),
            collecting && !opts.menu ? stopButton(progress) : null,
            opts.menu || null,
          )
        },
        /**
         * 知识库卡片。三行：① 徽标 + 名称  ② 数据源或采集状态  ③ 说明。进行中只加停止，不画进度条。
         * @param {object} base 知识库
         * @param {object} opts 见调用点
         * @returns {any}
         */
        baseCard(base, opts) {
          const task = opts.task
          const label = task ? (task.kind === 'compile' ? t('taskCompile') : t('taskCollect')) : ''
          const sourceText = opts.sourceLabel ?? `${t('sources')} ${base.datasourceIds?.length ?? 0}`
          const metaText = opts.metaLabel ?? `${t('materials')} ${base.materialCount ?? 0}`
          return h('div', { className: 'lwiki-kb-shell', key: base.id },
            h('button', {
              type: 'button', className: 'lwiki-kb',
              'data-busy': task ? 'true' : undefined,
              'aria-busy': task ? 'true' : undefined,
              onClick: opts.onOpen,
            },
              h('span', { className: 'lwiki-card-head' },
                h('span', { className: 'lwiki-badge-wrap' },
                  h('span', { className: 'lwiki-badge lwiki-badge-kb' }, h(FolderIcon)),
                ),
                h('span', { className: 'lwiki-kb-title', title: base.name }, base.name),
                base.isDefault ? h('span', { className: 'lwiki-kb-mark' }, h(StarIcon), t('defaultMark')) : null,
              ),
              h('span', { className: 'lwiki-ds-line' },
                h('span', { className: 'lwiki-ds-status' },
                  h('span', { className: 'lwiki-ds-dot', 'aria-hidden': 'true' }),
                  h('span', null, sourceText),
                ),
                task
                  ? statusChip(label, 'active')
                  : h('span', { className: 'lwiki-ds-status' },
                    h('span', { className: 'lwiki-ds-dot', 'aria-hidden': 'true' }),
                    h('span', null, metaText),
                  ),

              ),
              h('span', { className: 'lwiki-kb-foot' }, opts.foot ?? (base.description || t('noDesc'))),
            ),
            task ? stopButton(task) : null,
            opts.menu || null,
          )
        },
      }
    }
    /**
     * 从会话列表里挑出属于本知识库的 lead 子代理。
     *
     * 判据：会话 id 带 wiki 前缀（宿主侧 pipeline-lead 生成），
     * 且（若记录了）`wikiKnowledgeBaseId` 指向当前知识库。
     * 后者是 pipeline-lead 通过 agents.create 的 meta 写进去的，
     * 有它才能把多个知识库的子代理区分开。
     *
     * @param {object} context 客户端上下文
     * @param {string|null} knowledgeBaseId 当前知识库
     * @returns {Array<{sessionId: string, label: string, activity: 'running'|'inactive'}>}
     */
    /**
     * 一个子代理会话已运行的毫秒数，口径对照 DSH 的 subagentTiming：
     * 已结算部分 + 当前活动段。拿不到 timing 时退回会话创建时间。
     * @param {object} summary 会话摘要
     * @returns {number|null}
     */
    /**
     * 会话累计 token 数，口径对照原生 tokenTotal：
     * uncachedInput + output + cacheRead + cacheWrite。
     * @param {object} summary 会话摘要
     * @returns {number|undefined}
     */
    function tokenTotalOf(summary) {
      const usage = summary?.projectionValues?.tokenUsage
      if (!usage) return undefined
      const sum = Number(usage.uncachedInputTokens ?? 0) + Number(usage.outputTokens ?? 0)
        + Number(usage.cacheReadTokens ?? 0) + Number(usage.cacheWriteTokens ?? 0)
      return Number.isFinite(sum) ? sum : undefined
    }
    function elapsedOf(summary, entry) {
      // 口径对照原生的 activityDuration：已结算部分 + 当前活动段。
      const timing = summary?.projectionValues?.subagentTiming
      if (timing) {
        const base = Number(timing.settledMs) || 0
        if (timing.active) return base + Math.max(0, Date.now() - Number(timing.active.since ?? Date.now()))
        return base
      }
      // 已经结束、又没有结算时长的，不要用「现在 − 创建时间」。
      // 那会把一次几十秒的采集显示成一百多小时。
      if (summary?.running !== true) return null
      const created = Number(entry?.createdAt ?? summary?.createdAt)
      if (!Number.isFinite(created) || created <= 0) return null
      return Math.max(0, Date.now() - created)
    }
    function leadEntriesOf(context, parentId) {
      const snapshot = context.sessions?.list?.getSnapshot?.()
      const byId = snapshot?.byId
      // 只读当前父会话那一格：与 wikiJobOf 的会话隔离口径一致。
      // 遍历所有父会话会把别的会话（甚至别的知识库）的子代理混进来 —— S8 同型错误。
      if (!byId || !parentId) return []
      const parent = snapshot?.projectionsBySession?.[parentId]
      // projection 尚未加载完（idle/loading）时走前缀退路；
      // 但 state === 'error' 时不能静默降级，否则真实的读取失败会被掩盖。
      if (parent?.state === 'error') return []
      const entries = parent?.values?.subagentCatalog
      const ready = parent?.state === 'ready'
      if (ready && (!entries || entries.length === 0)) return []
      const out = []
      const seen = new Set()
      /**
       * 先放知识库 lead，再沿它自己的 subagentCatalog 放下层 worker。
       * 下层目录挂在 lead 的投影上，不在知识库父会话上。
       * @param {object} entry 目录项
       * @param {string} ownerId 这条目录所属的父会话
       * @param {number} depth 0 是 lead，往下是它拉起的子代理
       */
      const visit = (entry, ownerId, depth) => {
        const id = String(entry?.id ?? '')
        if (!id || seen.has(id) || entry?.mode === 'external') return
        if (depth === 0 && !isPipelineLeadSessionId(id)) return
        seen.add(id)
        const summary = byId[id]
        out.push({
          sessionId: id,
          label: entry?.label
            ?? summary?.projectionValues?.subagent?.label
            ?? summary?.displayTitle
            ?? (id.startsWith('wiki-compile-') ? 'wiki compile' : id.startsWith('wiki-collect-') ? 'wiki collect' : id),
          activity: summary?.running === true ? 'running' : 'inactive',
          startedAt: entry?.createdAt ?? summary?.createdAt ?? null,
          elapsedMs: elapsedOf(summary, entry),
          parentSessionId: ownerId,
          mode: entry?.mode ?? 'continuable',
          tokens: tokenTotalOf(summary),
          depth,
        })
        const nested = snapshot?.projectionsBySession?.[id]
        if (nested?.state === 'error') return
        for (const child of nested?.values?.subagentCatalog ?? []) visit(child, id, depth + 1)
      }
      if (entries && entries.length > 0) {
        for (const entry of entries) visit(entry, parentId, 0)
      } else {
        for (const item of legacyLeadEntries(byId, parentId)) {
          visit({
            id: item.sessionId,
            label: item.label,
            mode: item.mode,
            createdAt: item.startedAt,
          }, item.parentSessionId || parentId, 0)
        }
      }
      return treeOrder(out)
    }
    /**
     * 运行中的 lead 仍排在前面，但它拉起的子代理留在自己下面，不跟别的 lead 混排。
     * @param {object[]} nodes
     * @returns {object[]}
     */
    function treeOrder(nodes) {
      const byParent = new Map()
      for (const node of nodes) {
        if (!node.depth) continue
        const list = byParent.get(node.parentSessionId) ?? []
        list.push(node)
        byParent.set(node.parentSessionId, list)
      }
      const ordered = []
      const walk = (node) => {
        ordered.push(node)
        const kids = (byParent.get(node.sessionId) ?? []).sort(compareLeads)
        for (const kid of kids) walk(kid)
      }
      for (const node of nodes.filter((node) => !node.depth).sort(compareLeads)) walk(node)
      return ordered
    }
    function sameLeadEntries(left, right) {
      if (left === right) return true
      if (!Array.isArray(left) || left.length !== right.length) return false
      for (let index = 0; index < left.length; index += 1) {
        const prev = left[index]
        const next = right[index]
        if (prev.sessionId !== next.sessionId || prev.activity !== next.activity || prev.label !== next.label
          || prev.mode !== next.mode || prev.tokens !== next.tokens || prev.depth !== next.depth
          || prev.parentSessionId !== next.parentSessionId || prev.startedAt !== next.startedAt) return false
      }
      return true
    }
    /**
     * 页面开着时留住已经出现的子代理连接，它们自己的目录更新才能继续进来。
     * @param {object} context
     * @param {Map<string, {release: Function}>} watched
     * @param {object[]} entries
     */
    let agentWatchBusy = false
    let agentWatchQueued = false
    let agentWatchPending = null
    function syncAgentWatch(context, watched, entries) {
      // 会话列表的通知和宿主连接是同一轮消息。在这轮里 retain 会再打开一条会话流，
      // 并同步回头通知这次订阅。先记下，等这轮消息返回后再留连接。
      agentWatchPending = { context, watched, entries }
      if (agentWatchQueued) return
      agentWatchQueued = true
      queueMicrotask(() => {
        agentWatchQueued = false
        const pending = agentWatchPending
        agentWatchPending = null
        if (!pending) return
        applyAgentWatch(pending.context, pending.watched, pending.entries)
      })
    }
    // retain / release 都会同步 list.set。一次留下或放下几十条历史子代理时，
    // React 会在同一次会话列表通知里嵌套重绘，超过 50 层就是 #185。
    const AGENT_WATCH_BATCH = 8
    function applyAgentWatch(context, watched, entries) {
      // retain 仍会同步通知会话列表。挡住重入，避免通知里再 retain 把栈打满。
      if (agentWatchBusy) return
      agentWatchBusy = true
      let deferred = false
      try {
        const next = new Set()
        for (const entry of entries ?? []) {
          if (!entry?.sessionId || !entry?.parentSessionId) continue
          // 已经结束的采集/编译不再占着会话流。目录从列表快照读，打开对话时再单独 retain。
          if (entry.activity !== 'running') continue
          next.add(entry.sessionId)
        }
        let changed = 0
        for (const entry of entries ?? []) {
          if (!next.has(entry?.sessionId)) continue
          if (watched.has(entry.sessionId) || typeof context.sessions?.retain !== 'function') continue
          if (changed >= AGENT_WATCH_BATCH) {
            deferred = true
            break
          }
          const mode = entry.mode || 'continuable'
          // 先占住，避免 retain 的同步通知里把同一条再留一次。
          watched.set(entry.sessionId, null)
          changed += 1
          try {
            watched.set(entry.sessionId, context.sessions.retain({
              parentSessionId: entry.parentSessionId,
              childSessionId: entry.sessionId,
              mode,
            }, { source: 'controllerOperation' }))
          } catch {
            watched.delete(entry.sessionId)
          }
        }
        for (const [id, reference] of watched) {
          if (next.has(id)) continue
          if (changed >= AGENT_WATCH_BATCH) {
            deferred = true
            break
          }
          watched.delete(id)
          changed += 1
          try { reference?.release?.() } catch { /* 连接已经放下 */ }
        }
      } finally {
        agentWatchBusy = false
      }
      if (deferred) syncAgentWatch(context, watched, entries)
    }
    function releaseAgentWatch(watched) {
      const refs = [...watched.values()]
      watched.clear()
      const step = () => {
        const batch = refs.splice(0, AGENT_WATCH_BATCH)
        for (const reference of batch) {
          try { reference?.release?.() } catch { /* 连接已经放下 */ }
        }
        if (refs.length) queueMicrotask(step)
      }
      step()
    }
    /**
     * 退路：catalog 还没投影时按 session id 前缀扫描。
     * @param {object} byId 会话摘要表
     * @returns {Array<object>}
     */
    function legacyLeadEntries(byId, parentId) {
      const out = []
      for (const summary of Object.values(byId)) {
        const id = String(summary?.id ?? '')
        if (!isPipelineLeadSessionId(id)) continue
        // 列表行上的父 id 是 parentId；退路同样只认当前父会话的孩子。
        const owner = summary?.parentId ?? summary?.parentSessionId
        if (parentId && owner !== parentId) continue
        out.push({
          sessionId: id,
          label: summary?.projectionValues?.subagent?.label
            ?? summary?.displayTitle
            ?? (id.startsWith('wiki-compile-') ? 'wiki compile' : 'wiki collect'),
          activity: summary?.running === true ? 'running' : 'inactive',
          startedAt: summary?.createdAt ?? null,
          elapsedMs: elapsedOf(summary, null),
          parentSessionId: owner ?? parentId,
          mode: 'continuable',
        })
      }
      out.sort(compareLeads)
      return out
    }
    /**
     * 子代理列表排序：运行中的在前，其余按开始时间倒序（与原生一致）。
     * @param {object} left
     * @param {object} right
     * @returns {number}
     */
    function compareLeads(left, right) {
      const live = (left.activity === 'running' ? 0 : 1) - (right.activity === 'running' ? 0 : 1)
      if (live !== 0) return live
      return (right.startedAt ?? 0) - (left.startedAt ?? 0)
    }
    /**
     * 这个会话是不是 wiki 面板 lead 的子代理会话。
     * 前缀由宿主侧 pipeline-lead.js 生成（`wiki-collect-` / `wiki-compile-`），
     * 是唯一能把它和用户自己的子代理区分开的标记。
     * @param {string} sessionId
     * @returns {boolean}
     */
    function isPipelineLeadSessionId(sessionId) {
      return sessionId.startsWith('wiki-collect-') || sessionId.startsWith('wiki-compile-')
    }
    /**
     * 子代理会话在右侧栏的地址。
     * ui-subagent 以 `dsh-resource://subagentchat/session/**` 注册了这个 tab 类型，
     * 所以按地址打开就能复用它的完整对话视图（消息流、工具调用、只读保护）。
     * @param {string} sessionId 子代理会话 id
     * @returns {string}
     */
    function subagentAddressOf(target) {
      // 与 ui-subagent 的 subagentChatAddress 同格式：
      // 子代理地址用 ?parent=&mode= 携带父链，否则历史打不开。
      const childSessionId = typeof target === 'string' ? target : target.childSessionId
      const base = `dsh-resource://subagentchat/session/${encodeURIComponent(childSessionId)}`
      if (typeof target === 'string' || !target.parentSessionId) return base
      const query = new URLSearchParams({
        parent: target.parentSessionId,
        mode: target.mode ?? 'unknown',
      })
      return `${base}?${query}`
    }
    /**
     * 悬停卡贴在行的外侧，顺序与 HoverCard compact 的 position-try 一致：
     * 先行末（右侧，距 8px、顶对齐），放不下就翻到行首——面板靠右时这就是面板外侧。
     * 两侧都不够再落到行下，行下也不够就翻到行上。
     * 支持锚点定位时浏览器自己做这套回退；这里给不支持的环境用。
     * @param {{left: number, right: number, top: number, bottom: number}} rect 行的视口矩形
     * @param {{width: number, height: number}} viewport 视口
     * @param {{width?: number, height?: number}} [card] 卡片尺寸
     * @returns {{left: number, top: number}}
     */
    function placeLeadCard(rect, viewport, card) {
      const width = card?.width ?? 244
      const height = card?.height ?? 0
      const gap = 8
      const margin = 8
      const endLeft = rect.right + gap
      const startLeft = rect.left - gap - width
      const endFits = endLeft + width <= viewport.width - margin
      const startFits = startLeft >= margin
      const clampTop = (top) => {
        if (!(height > 0)) return Math.max(margin, top)
        if (top + height > viewport.height - margin) return Math.max(margin, viewport.height - margin - height)
        return Math.max(margin, top)
      }
      if (endFits || startFits) return { left: endFits ? endLeft : startLeft, top: clampTop(rect.top) }
      const left = Math.max(margin, Math.min(rect.left, viewport.width - margin - width))
      const below = rect.bottom + gap
      const above = rect.top - gap - height
      const top = height > 0 && below + height > viewport.height - margin && above >= margin ? above : below
      return { left, top: clampTop(top) }
    }
    /**
     * 桌面壳用的就是这套锚点定位（HoverCard compact）。探测失败时改用 placeLeadCard。
     * @returns {boolean}
     */
    function leadCardCanAnchor() {
      return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area: inline-end span-block-end')
    }
    /**
     * 知识库页右上角的「活动」按钮 + 展开面板。
     *
     * 对齐 DSH 会话面板的交互：默认只露一个带状态点的按钮，
     * 点开才显示子智能体与后台任务的明细。这样采集/编译运行时不会把
     * 知识库主区域挤走 —— 之前那版平铺列表在页面上占了一整块，观感很重。
     *
     * 数据来自与 DSH 同源的 session projection（subagentCatalog 的等价物），
     * 只保留 wiki 自己 spawn 的 lead（会话 id 带 wiki 前缀）。
     *
     * @param {object} deps
     * @param {(key: string) => string} deps.t 字典
     * @param {Array<object>} deps.leads 子智能体条目
     * @param {object|null} deps.task 当前后台任务（job 快照）
     * @param {(sessionId: string) => void} deps.onOpenLead 打开某个子智能体的对话
     * @param {boolean} deps.canOpen 页面能否在内部挂上对话
     * @param {() => void} deps.onCancelTask 取消当前任务
     * @param {Function} deps.CloseIcon 关闭图标
     * @returns {{toggle: Function, popover: Function}}
     */
    function createActivityPanel({ t, leads, task, tasks, onOpenLead, onOpenAside, canOpen, onCancelTask, CloseIcon, unfoldLeads, onToggleUnfold, onHoverLead, onLeaveLead, hoverSessionId }) {
      /** 子智能体列表的折叠阈值，与原生 SubagentsSection 的 FOLD_LIMIT 一致。 */
      const FOLD_LIMIT = 5
      /**
       * 把毫秒渲染成「59分26秒」这样的短文本，与 DSH 会话面板一致。
       * @param {number|null} ms
       * @returns {string}
       */
      const durationText = (ms) => {
        if (!Number.isFinite(ms) || ms < 0) return ''
        const total = Math.floor(ms / 1000)
        const hours = Math.floor(total / 3600)
        const minutes = Math.floor((total % 3600) / 60)
        const seconds = total % 60
        if (hours > 0) return `${hours}${t('unitHour')}${minutes}${t('unitMinute')}`
        if (minutes > 0) return `${minutes}${t('unitMinute')}${seconds}${t('unitSecond')}`
        return `${seconds}${t('unitSecond')}`
      }
      /**
       * token 数的紧凑写法（12.3k / 1.2M），与原生 formatTokens 同量级。
       * @param {number|undefined} value
       * @returns {string}
       */
      function formatTokens(value) {
      if (!Number.isFinite(value)) return ''
      if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
      if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
      return String(value)
      }
      const running = (leads ?? []).filter((entry) => entry.activity === 'running').length
      const taskList = (Array.isArray(tasks) ? tasks : []).filter(Boolean)
      const shownTasks = taskList.length ? taskList : (task ? [task] : [])
      const taskLive = shownTasks.some((item) => item.status === 'running')


      /** 按钮上的状态点：有任务或子代理在跑就亮起。 */
      const dotTone = taskLive || running > 0 ? 'active' : (leads?.length ?? 0) > 0 ? 'idle' : null

        /**
         * 悬停详情卡。对标原生的 panelDetails：标题、负责人、状态、token、时长。
         * 卡片不留在行里：面板 overflow 会把它裁掉。place.anchor 走锚点定位，
         * 否则用视口坐标。挂到 body 的动作在 Panel。
         * @param {object} entry 条目
         * @param {{anchor?: string, left?: number, top?: number, ref?: object}} [place] 落点
         * @returns {object}
         */
      const leadDetailCard = (entry, place) => h('div', {
        className: 'lwiki-lead-card',
        role: 'tooltip',
        ref: place?.ref,
        'data-anchor': place?.anchor ? 'true' : undefined,
        style: place && !place.anchor ? { left: place.left, top: place.top } : undefined,
      },
        h('div', { className: 'lwiki-lead-card-title' }, entry.label),
        h('div', { className: 'lwiki-lead-card-owner' },
          h('span', { className: 'lwiki-lead-card-key' }, t('leadOwner')),
            h('span', null, entry.label),
          ),
        h('div', { className: 'lwiki-lead-card-status' },
            h('span', {
            className: 'lwiki-lead-card-dot',
              'data-running': entry.activity === 'running' ? 'true' : 'false',
              'aria-hidden': 'true',
            }),
            h('span', null, [
              entry.activity === 'running' ? t('leadRunning') : t('leadDone'),
              entry.mode === 'continuable' ? t('leadContinuable') : null,
            ].filter(Boolean).join(' · ')),
          ),
        h('div', { className: 'lwiki-lead-card-facts' },
            entry.tokens === undefined ? null : h('span', null, `▲ ${formatTokens(entry.tokens)}`),
            entry.elapsedMs === null ? null : h('span', null, `◷ ${durationText(entry.elapsedMs)}`),
          ),
        )
      return {
        /**
         * 触发按钮。没有活动时也显示，好让用户知道这里能展开。
         * @param {{open: boolean, onToggle: Function}} state 展开状态
         * @returns {object}
         */
        toggle({ open, onToggle }) {
          const count = (leads?.length ?? 0) + (task ? 1 : 0)
          return h('button', {
            type: 'button',
            className: 'lwiki-activity-btn',
            'aria-expanded': open ? 'true' : 'false',
            'aria-label': t('activity'),
            title: t('activity'),
            'data-open': open ? 'true' : undefined,
            onClick: onToggle,
          },
            h('span', { className: 'lwiki-activity-icon', 'aria-hidden': 'true' },
              h('span', { className: 'lwiki-activity-line' }),
              h('span', { className: 'lwiki-activity-line' }),
              h('span', { className: 'lwiki-activity-line' }),
            ),
            dotTone ? h('span', { className: 'lwiki-activity-dot', 'data-tone': dotTone, 'aria-hidden': 'true' }) : null,
            count > 0 ? h('span', { className: 'lwiki-activity-count' }, String(count)) : null,
          )
        },
        /**
         * 展开面板列出子智能体，用来在知识库页内打开对话。
         * 进行中的任务只留名称和停止；阶段与进度在会话面板里。
         * @returns {object}
         */
        popover() {
          const hasLeads = (leads?.length ?? 0) > 0
          const hasTask = shownTasks.length > 0
          if (!hasLeads && !hasTask) {
            return h('div', { className: 'lwiki-activity-pop' },
              h('p', { className: 'lwiki-activity-empty' }, t('activityEmpty')),
            )
          }
          const done = (leads ?? []).filter((entry) => entry.activity !== 'running').length
          // 折叠规则照搬原生 SubagentsSection：超过 FOLD_LIMIT + 1 条才折叠，先露 FOLD_LIMIT 条。
          const all = leads ?? []
          const foldable = all.length > FOLD_LIMIT + 1
          const shown = foldable && !unfoldLeads ? all.slice(0, FOLD_LIMIT) : all
          return h('div', { className: 'lwiki-activity-pop' },
            hasLeads ? h('div', { className: 'lwiki-activity-group' },
              h('div', { className: 'lwiki-activity-group-head' },
                h('span', { className: 'lwiki-activity-group-title' }, t('leads')),
                h('span', { className: 'lwiki-activity-group-count' },
                  t('leadsDone').replace('{done}', String(done)).replace('{total}', String(leads?.length ?? 0))),
              ),
              // 整行可点 → 主视图完整对话（与 DSH 会话列表点行一致）。
              // 悬停卡不放进行内，见 detail()。锚点名只打在当前悬停的那一行上。
              ...shown.map((entry) => {
                const rowStyle = {}
                if (entry.depth) rowStyle['--lwiki-depth'] = entry.depth
                if (hoverSessionId && hoverSessionId === entry.sessionId) rowStyle.anchorName = '--lwiki-lead'
                return h('div', {
                key: entry.sessionId,
                className: 'lwiki-activity-row',
                'data-current': entry.activity === 'running' ? 'true' : undefined,
                'data-depth': entry.depth ? String(entry.depth) : undefined,
                style: Object.keys(rowStyle).length > 0 ? rowStyle : undefined,
                onPointerEnter: (event) => {
                  if (typeof onHoverLead !== 'function') return
                  if (event.pointerType === 'touch') return
                  if (event.pointerType === 'mouse' && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(any-hover: hover)').matches) return
                  onHoverLead(entry, event.currentTarget)
                },
                onPointerLeave: () => {
                  if (typeof onLeaveLead === 'function') onLeaveLead()
                },
              },
                h('button', {
                  type: 'button',
                  className: 'lwiki-activity-row-main',
                  onClick: () => onOpenLead(entry),
                },
                  h('span', {
                    className: 'lwiki-activity-row-dot',
                    'data-running': entry.activity === 'running' ? 'true' : 'false',
                    'aria-hidden': 'true',
                  }),
                  h('span', { className: 'lwiki-activity-row-name', title: entry.label }, entry.label),
                  h('span', { className: 'lwiki-activity-row-meta' }, durationText(entry.elapsedMs)),
                ),
                typeof onOpenAside === 'function' ? h('button', {
                  type: 'button',
                  className: 'lwiki-activity-arrow',
                  'aria-label': t('openAside'),
                  title: t('openAside'),
                  onClick: (event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    onOpenAside(entry)
                  },
                }, h('span', { 'aria-hidden': 'true' }, '›')) : null,
              )
              }),
              foldable ? h('button', {
                type: 'button',
                className: 'lwiki-activity-more',
                onClick: onToggleUnfold,
              }, unfoldLeads
                ? t('leadsLess')
                : t('leadsMore').replace('{count}', String(all.length - FOLD_LIMIT))) : null,
            ) : null,
            hasTask ? h('div', { className: 'lwiki-activity-group' },
              h('div', { className: 'lwiki-activity-group-head' },
                h('span', { className: 'lwiki-activity-group-title' }, t('backgroundTask')),
              ),
              ...shownTasks.map((item) => h('div', {
                key: item.id || `${item.kind}:${item.datasourceId ?? ''}`,
                className: 'lwiki-activity-row lwiki-activity-row-static',
              },
                h('span', {
                  className: 'lwiki-activity-row-dot',
                  'data-running': item.status === 'running' ? 'true' : 'false',
                  'aria-hidden': 'true',
                }),
                h('span', { className: 'lwiki-activity-row-name' },
                  item.label || (item.kind === 'compile' ? t('taskCompile') : t('taskCollect'))),
                item.status === 'running'
                  ? h('button', {
                    type: 'button', className: 'lwiki-icon-btn lwiki-activity-cancel',
                    'aria-label': t('stop'), title: t('stop'),
                    onClick: () => onCancelTask(item),
                  }, h(CloseIcon))
                  : null,
              )),
            ) : null,
          )
        },
        /**
         * 行的悬停详情。调用方把它挂到面板外面（portal），不要塞回行内。
         * @param {object} entry 条目
         * @param {{anchor?: string, left?: number, top?: number, ref?: object}} [place] 落点
         * @returns {object}
         */
        detail(entry, place) {
          return leadDetailCard(entry, place)
        },
      }
    }
    /**
     * 面板的浮层容器：居中对话框与右侧抽屉。    /**
     * 面板的浮层容器：居中对话框与右侧抽屉。
     * 只负责结构、遮罩与无障碍属性；「忙时不可关闭」由 canClose 统一决定，
     * 避免每个调用点各判一次 busy/scopeBusy。
     * @param {object} deps
     * @param {boolean} deps.canClose 遮罩点击是否应关闭
     * @param {(key: string) => string} deps.t 字典
     * @returns {{overlay: Function, drawer: Function}}
     */
    function createOverlays({ canClose, t }) {
      return {
        /** 居中对话框。 */
        overlay(titleId, title, body, foot, onClose, wide, compact) {
          return h('div', {
            className: 'lwiki-mask',
            onClick: () => { if (canClose()) onClose() },
          }, h('div', {
            className: `${wide ? 'lwiki-dialog lwiki-dialog-wide' : 'lwiki-dialog'}${compact ? ' lwiki-dialog-compact' : ''}`,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': titleId,
            onClick: (event) => event.stopPropagation(),
          },
            h('div', { className: 'lwiki-dialog-head' }, h('h2', { id: titleId }, title)),
            h('div', { className: 'lwiki-dialog-body' }, body),
            foot ? h('div', { className: 'lwiki-dialog-foot' }, foot) : null,
          ))
        },
        /** 右侧抽屉。quiet 表示文档阅读态，标题只留在无障碍树里。 */
        drawer(titleId, title, body, foot, onClose, quiet, tools) {
          return h('div', {
            className: 'lwiki-drawer-mask',
            onClick: () => { if (canClose()) onClose() },
          }, h('aside', {
            className: quiet ? 'lwiki-drawer lwiki-drawer-quiet lwiki-drawer-doc' : 'lwiki-drawer',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': titleId,
            onClick: (event) => event.stopPropagation(),
          },
            h('div', { className: 'lwiki-drawer-head' },
              h('h2', { id: titleId }, title),
              h('div', { className: 'lwiki-drawer-tools' },
                tools || null,
                h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('close'), onClick: onClose }, h(CloseIcon)),
              ),
            ),
            h('div', { className: 'lwiki-drawer-body' }, body),
            foot ? h('div', { className: 'lwiki-drawer-foot' }, foot) : null,
          ))
        },
      }
    }
    /**
     * 纯格式化能力：原料名、表名、占比、时间、Markdown 单元格。
     * 与 `src/panel-format.js` 同一套实现 —— 模块版供单测直接调用，
     * 这里是 bundle 内可用的副本（静态 client bundle 不能 import 包内 ESM）。
     * @returns {object}
     */
    function createFormatView() {
      const shareTextOf = (share, count) => {
        const n = Number(share)
        if (!Number.isFinite(n)) return '—'
        if (n <= 0) return Number(count) > 0 ? '<0.1%' : '0%'
        const pct = n * 100
        if (pct >= 0.1) return `${pct.toFixed(1)}%`
        if (pct >= 0.01) return `${pct.toFixed(2)}%`
        if (pct >= 0.001) return `${pct.toFixed(3)}%`
        return '<0.001%'
      }
      const sameTable = (left, right) => left === right || String(left).endsWith(`.${right}`) || String(right).endsWith(`.${left}`)
      const cellOf = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      return {
        materialName: (sourceRef) => {
          const raw = String(sourceRef ?? '')
          const slash = raw.lastIndexOf('/')
          const name = slash >= 0 ? raw.slice(slash + 1) : raw.replace(/^database_profile:/, '')
          return name || raw
        },
        tableShort: (name) => {
          const parts = String(name ?? '').split('.').filter(Boolean)
          return parts.length ? parts[parts.length - 1] : String(name ?? '')
        },
        sameTableName: sameTable,
        ownsRelation(table, rel) {
          if (rel.kind === 'overlap') {
            const left = `${rel.fromTable}.${rel.fromColumn}`
            const right = `${rel.toTable}.${rel.toColumn}`
            return sameTable(left <= right ? rel.fromTable : rel.toTable, table)
          }
          return sameTable(rel.fromTable, table)
        },
        shareText: shareTextOf,
        liftZeroShares(markdown) {
          return String(markdown).split('\n').map((line) => {
            if (!line.includes('%') || !line.includes('|')) return line
            const lifted = line.replace(/0(?:\.0+)?%（(\d+)\/(\d+)）/g, (all, inter, distinct) => {
              const hit = Number(inter)
              const total = Number(distinct)
              if (!(total > 0 && hit > 0)) return all
              return `${shareTextOf(hit / total)}（${hit}/${total}）`
            })
            return lifted.replace(/\|(\s*)(\d+)(\s*)\|(\s*)0(?:\.0+)?%(\s*)\|/g, (all, spaceA, count, spaceB, spaceC, spaceD) => (
              Number(count) > 0 ? `|${spaceA}${count}${spaceB}|${spaceC}<0.1%${spaceD}|` : all
            ))
          }).join('\n')
        },
        formatWhen: (iso) => {
          const date = new Date(iso)
          if (Number.isNaN(date.getTime())) return ''
          const pad = (n) => String(n).padStart(2, '0')
          return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
        },
        withoutTitle: (raw, title) => {
          const text = String(raw ?? '')
          const lines = text.replace(/\r\n/g, '\n').split('\n')
          if (lines[0]?.startsWith('# ') && lines[0].slice(2).trim() === String(title ?? '').trim()) {
            return lines.slice(1).join('\n').replace(/^\n+/, '')
          }
          return text
        },
        cell: cellOf,
        valueTable: (column) => {
          const lines = ['', '| 取值 | 次数 | 占比 |', '| --- | --- | --- |']
          for (const item of column.domain?.values ?? []) {
            lines.push(`| ${cellOf(item.value)} | ${item.count} | ${shareTextOf(item.share, item.count)} |`)
          }
          return lines.join('\n')
        },
      }
    }
    /**
     * 采集/编译进度的呈现规则。
     * 数据源卡片和知识库卡片共用这一份，避免两处各写一遍进度口径。
     * 只依赖字典，不读组件 state —— 调用方把任务快照传进来。
     * @param {(key: string) => string} t 字典
     * @returns {object} 一组纯函数
     */
    function createCollectView(t) {
      const phaseLabel = (phase) => {
        if (phase === 'catalog') return t('collectPhaseCatalog')
        if (phase === 'count') return t('collectPhaseCount')
        if (phase === 'profile') return t('collectPhaseProfile')
        return t('taskCollect')
      }
      return {
        typeLetter: (type) => (type === 'mysql' ? 'M' : type === 'postgresql' ? 'P' : type === 'mongodb' ? 'Mg' : String(type || '?').slice(0, 1).toUpperCase()),
        connectLabel: (connection) => (connection?.status === 'failed' ? t('connectFailed') : connection?.status === 'ok' ? t('connectOk') : t('connectUnknown')),
        connectTone: (connection) => (connection?.status === 'failed' ? 'error' : connection?.status === 'ok' ? 'ok' : undefined),
        phaseLabel,
        /**
         * 进度的一行说明：`1/2 剖析 gpt_beelink`；无 total 时退化为「阶段 + 细节」。
         * @param {object|null} progress 任务快照
         * @returns {string}
         */
        progressText(progress) {
          if (!progress) return ''
          const total = Number(progress.total) || 0
          const done = Number(progress.done) || 0
          const current = Number(progress.current) || (total > 0 ? Math.min(Math.max(done, 1), total) : 0)
          const phase = phaseLabel(progress.phase)
          const raw = String(progress.message ?? '').trim()
          let detail = ''
          if (progress.phase === 'profile' && raw) detail = t('collectTable').replace('{table}', raw)
          else if (raw) detail = raw.replace(/^读取结构\s*[·•]?\s*/, '').replace(/^统计行数\s*[·•]?\s*/, '') || raw
          if (total > 0) {
            return t('collectProgressDetail')
              .replace('{current}', String(current))
              .replace('{total}', String(total))
              .replace('{phase}', phase)
              .replace('{detail}', detail)
              .replace(/\s+/g, ' ')
              .trim()
          }
          return [phase, detail].filter(Boolean).join(' ')
        },
        /** 进度条宽度；没有 total 时返回 0%，由调用方显示不确定态。 */
        barWidth(progress) {
          const total = Number(progress?.total) || 0
          if (total <= 0) return '0%'
          const done = Number(progress.done) || 0
          return `${Math.min(100, Math.round((done / total) * 100))}%`
        },
      }
    }
    const blank = () => ({ name: '', type: 'postgresql', host: '127.0.0.1', port: '5432', database: '', username: '', password: '' })
    const emptyBase = () => ({ name: '', description: '', datasourceIds: [], scopes: {}, collectIds: [] })
    function inlineMarkdown(text, onOpen) {
      const parts = []
      const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[\[[^\]]+\]\])/g
      let last = 0
      let match = pattern.exec(text)
      let part = 0
      while (match) {
        if (match.index > last) parts.push(text.slice(last, match.index))
        const token = match[0]
        if (token.startsWith('`')) parts.push(h('code', { key: part }, token.slice(1, -1)))
        else if (token.startsWith('[[')) {
          const slug = token.slice(2, -2).trim()
          parts.push(h('button', { key: part, type: 'button', className: 'lwiki-wikilink', onClick: () => onOpen?.(slug) }, slug))
        } else parts.push(h('strong', { key: part }, token.slice(2, -2)))
        part += 1
        last = match.index + token.length
        match = pattern.exec(text)
      }
      if (last < text.length) parts.push(text.slice(last))
      return parts
    }
    function splitCells(line) {
      const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
      const cells = []
      let current = ''
      for (let i = 0; i < body.length; i++) {
        if (body[i] === '\\' && body[i + 1] === '|') { current += '|'; i += 1; continue }
        if (body[i] === '|') { cells.push(current.trim()); current = ''; continue }
        current += body[i]
      }
      cells.push(current.trim())
      return cells
    }
    function isTableLine(line) {
      const trimmed = String(line ?? '').trim()
      return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 1
    }
    function isRuleRow(cells) {
      return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
    }
    function renderMarkdown(source, onOpen) {
      const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n')
      const blocks = []
      let index = 0
      let key = 0
      const blocked = (line) => /^(#{1,3})\s+/.test(line) || /^ *[-*]\s+/.test(line) || isTableLine(line)
      while (index < lines.length) {
        const line = lines[index]
        if (!line.trim()) { index += 1; continue }
        const heading = /^(#{1,3})\s+(.*)$/.exec(line)
        if (heading) {
          const tag = heading[1].length === 1 ? 'h2' : heading[1].length === 2 ? 'h3' : 'h4'
          blocks.push(h(tag, { key }, inlineMarkdown(heading[2], onOpen)))
          key += 1
          index += 1
          continue
        }
        if (isTableLine(line)) {
          const rows = []
          while (index < lines.length && isTableLine(lines[index])) {
            rows.push(splitCells(lines[index]))
            index += 1
          }
          const header = rows.length >= 2 && isRuleRow(rows[1]) ? rows[0] : null
          const bodyRows = header ? rows.slice(2) : rows
          blocks.push(h('div', { key, className: 'lwiki-table-wrap' }, h('table', null,
            header ? h('thead', null, h('tr', null, header.map((cell, cellIndex) => h('th', { key: cellIndex }, inlineMarkdown(cell, onOpen))))) : null,
            h('tbody', null, bodyRows.map((row, rowIndex) => h('tr', { key: rowIndex }, row.map((cell, cellIndex) => h('td', { key: cellIndex }, inlineMarkdown(cell, onOpen)))))),
          )))
          key += 1
          continue
        }
        if (/^ *[-*]\s+/.test(line)) {
          const items = []
          while (index < lines.length && /^ *[-*]\s+/.test(lines[index])) {
            const item = /^( *)[-*]\s+(.*)$/.exec(lines[index])
            const indent = Math.min(3, Math.floor((item?.[1].length ?? 0) / 2))
            items.push(h('li', { key: items.length, style: indent ? { marginLeft: indent * 16 } : undefined }, inlineMarkdown(item?.[2] ?? '', onOpen)))
            index += 1
          }
          blocks.push(h('ul', { key }, items))
          key += 1
          continue
        }
        const para = []
        while (index < lines.length && lines[index].trim() && !blocked(lines[index])) {
          para.push(lines[index].trim())
          index += 1
        }
        blocks.push(h('p', { key }, inlineMarkdown(para.join(' '), onOpen)))
        key += 1
      }
      return blocks
    }
    function Caret(props) {
      return h('svg', { className: 'lwiki-caret', 'data-open': props.open ? 'true' : 'false', width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 2.5L8 6L4.5 9.5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }
    function PlusIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M8 3.5v9M3.5 8h9', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
    }
    function SpinnerIcon(props = {}) {
      const size = props.size || 12
      return h('svg', { className: 'lwiki-spin', width: size, height: size, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 6, cy: 6, r: 4.5, stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeDasharray: '18 10', opacity: 0.9 }),
      )
    }
    function CloseIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 4.5l7 7M11.5 4.5l-7 7', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
    }
    function FolderIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.5 4.5h3l1.2 1.4H13.5v6.6H2.5V4.5z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }))
    }
    function StarIcon() {
      return h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
        h('path', { d: 'M8 1.6l1.7 3.7 4 .4-3 2.8.9 3.9L8 10.4l-3.6 2 0.9-3.9-3-2.8 4-.4L8 1.6z' }))
    }
    function DocIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.5 2.5h5l3 3v8H4.5v-11z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M9.5 2.5V5.5H12.5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }))
    }
    function GearIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', strokeWidth: 1.3 },
        h('path', { d: 'M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z', stroke: 'currentColor' }),
        h('path', { d: 'M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z', stroke: 'currentColor', strokeMiterlimit: 10 }))
    }
    function ColumnsIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2, y: 3, width: 4, height: 10, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 8, y: 3, width: 6, height: 10, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }))
    }
    function TraceIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('g', { stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'square' },
          h('path', { d: 'M21 21H3V3' }),
          h('path', { d: 'm20.5 8-5 5-4-4-5 5' }),
        ))
    }
    function ReaderIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2, y: 3, width: 5, height: 10, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M9.5 5.5h4M9.5 8h4M9.5 10.5h3', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
    }
    let catalog = null
    let catalogEpoch = 0
    let catalogFlight = null
    let detailFlight = null
    /** 右侧栏「知识库」入口的处理态：转圈 / 完成点。 */
    /**
     * 侧栏角标的数据源：面板推送过来的「marks 快照 + 当前任务」。
     * 侧栏组件在 Panel 之外，拿不到它的 state，所以这里只做一次订阅转发。
     * 角标怎么算仍然只由 deriveMarks 决定，这里不重复任何判断。
     *
     * 必须带上 task：否则侧栏不知道有任务在跑，就不会显示处理中转圈。
     */
    /** 父会话 → 知识库。侧栏转圈靠它把任务行认回对应的库。 */
    const knownParents = new Map()
    function rememberParents(bases) {
      if (!bases) return
      knownParents.clear()
      for (const base of bases) {
        const sid = parentSessionIdOf(base)
        if (base?.id && sid) knownParents.set(sid, base.id)
        if (sid) noteHiddenSession(sid)
      }
    }
    function liveWikiTasks(jobs) {
      const rows = jobs?.state?.getSnapshot?.()?.rows ?? {}
      const live = []
      const seen = new Set()
      for (const [sessionId, list] of Object.entries(rows)) {
        for (const row of list ?? []) {
          if (row?.kind !== 'wiki-collect' && row?.kind !== 'wiki-compile') continue
          const knowledgeBaseId = knownParents.get(String(sessionId)) || knownParents.get(String(row?.owner ?? '')) || ''
          if (!knowledgeBaseId) continue
          const task = taskFromJobRow(row, knowledgeBaseId)
          if (!task || seen.has(task.id)) continue
          seen.add(task.id)
          live.push(task)
        }
      }
      return live
    }
    let navSnapshot = { marks: [], tasks: [], task: null }
    const navListeners = new Set()
    function publishNav(next) {
      const tasks = next?.tasks !== undefined ? (next.tasks ?? []) : (navSnapshot.tasks ?? [])
      navSnapshot = {
        marks: next?.marks !== undefined ? (next.marks ?? []) : navSnapshot.marks,
        tasks,
        // 侧栏转圈看「有没有任何库还在跑」，不是当前打开的那一个。
        task: tasks.find((item) => item?.status === 'running') ?? null,
      }
      for (const listener of navListeners) listener(navSnapshot)
    }
    function invalidateCatalog() {
      catalogEpoch += 1
      catalog = null
    }
    /**
     * 面板内部的一处轻量广播：知识库列表变了，订阅方（侧栏徽标、composer 基座）
     * 重新取一次 catalog。用模块内的订阅器而不是 window 事件，因此不依赖全局，
     * 也不会被别的包同名事件干扰。
     */
    const baseListeners = new Set()
    function onBasesChanged(listener) {
      baseListeners.add(listener)
      return () => { baseListeners.delete(listener) }
    }
    function publishBases() {
      invalidateCatalog()
      for (const listener of baseListeners) listener()
    }
    function takeCatalog(context, sessionId) {
      const epoch = catalogEpoch
      const session = sessionId || sessionIdOf(context)
      if (catalog && catalog.session === session && catalog.epoch === epoch) return Promise.resolve(catalog)
      if (catalogFlight && catalogFlight.session === session && catalogFlight.epoch === epoch) return catalogFlight.promise
      const run = (line) => (sessionId ? callAt(context, sessionId, line) : call(context, line))
      const promise = Promise.all([
        run('/wiki {"op":"bases"}'),
        // 数据源列表是**次要**输入：datasource 插件异常时不该把整个知识库页面拖挂着打不开。
        // 降级成空列表，知识库本身照常可用（只是暂时看不到可选的数据源）。
        run('/datasource {"op":"list"}').catch(() => ({ datasources: [] })),
      ]).then(([listedBases, ds]) => {
        if (catalogEpoch !== epoch) return takeCatalog(context, sessionId)
        catalog = {
          epoch, session,
          bases: listedBases.bases ?? [],
          sources: ds.datasources ?? [],
        }
        return catalog
      }).finally(() => {
        if (catalogFlight?.promise === promise) catalogFlight = null
      })
      catalogFlight = { epoch, session, promise }
      return promise
    }
    function takeDetail(context, id) {
      if (!id) return Promise.resolve({ pages: [], materials: [], proposals: [] })
      if (detailFlight && detailFlight.id === id) return detailFlight.promise
      const scope = { knowledgeBaseId: id }
      const promise = Promise.all([
        call(context, `/wiki ${JSON.stringify({ op: 'pages', ...scope })}`),
        call(context, `/wiki ${JSON.stringify({ op: 'materials', ...scope })}`),
        call(context, `/wiki ${JSON.stringify({ op: 'proposals', ...scope })}`),
      ]).then(([listed, mats, propsals]) => ({
        pages: listed.pages ?? [],
        materials: mats.materials ?? [],
        proposals: (propsals.proposals ?? []).filter((item) => item.status === 'open'),
      })).finally(() => {
        if (detailFlight && detailFlight.promise === promise) detailFlight = null
      })
      detailFlight = { id, promise }
      return promise
    }
    async function callAt(context, sessionId, line) {
      if (!sessionId) throw new Error('open a session first')
      const result = await context.remote.commands.execute(sessionId, line, [])
      if (!result?.ok) throw new Error(result?.error?.message || 'command failed')
      const settled = result.value?.result ?? result.value
      if (!settled) {
        // 命令没注册时宿主返回空值。把命令名带上，否则只看到一句
        // "command unavailable"，无从判断是哪个插件没加载。
        const name = String(line).trim().split(/\s+/)[0] || line
        throw new Error(`command unavailable: ${name}`)
      }
      if (settled.kind === 'error') throw new Error(settled.text || 'command failed')
      return settled.text ? JSON.parse(settled.text) : {}
    }
    /** 主栏没有根会话时，知识库自己的父会话仍可执行读取命令。 */
    let panelCommandSession = null
    function call(context, line) {
      return callAt(context, sessionIdOf(context) || panelCommandSession, line)
    }
    /**
     * 从 jobs 快照里挑出当前这个 wiki 任务行。
     * job kind 是 `wiki-collect` / `wiki-compile`（见 tasks.js），这是唯一的自识别标记。
     * 优先取还在跑的那个；都结束了就取最近一次启动的，好让面板显示它的终态。
     * @param {object} jobs ctx.jobs 客户端服务
     * @returns {object|undefined}
     */
    function wikiJobOf(jobs, sessionId) {
      const rows = jobs?.state?.getSnapshot?.()?.rows ?? {}
      // rows 是「会话 id → 该会话的 job 行」的字典。
      // 必须只读当前会话那一格：遍历 Object.values 会把**别的会话**的任务也当成自己的，
      // 那正是"在对话里看到知识库采集"的原因（job 的 owner 围栏在服务端，
      // 客户端再用已过滤的 watchRows 数据即可，但不能跨格聚合）。
      const lists = sessionId ? [rows[sessionId] ?? []] : []
      const candidates = []
      for (const list of lists) {
        for (const row of list) {
          if (row?.kind === 'wiki-collect' || row?.kind === 'wiki-compile') candidates.push(row)
        }
      }
      if (candidates.length === 0) return undefined
      candidates.sort((left, right) => (right.startedAt ?? 0) - (left.startedAt ?? 0))
      return candidates.find((row) => row.status === 'running' || row.status === 'stopping') ?? candidates[0]
    }
    /**
     * job 行 → 面板用的任务形状。`done/total/phase` 仍来自 /wiki task 的快照，
     * 这里只补 job 独有的状态与进度行，两处合并成一份。
     * @param {object} row
     * @returns {object}
     */
    function forPanel(row) {
      return {
        id: row.id,
        kind: row.kind === 'wiki-compile' ? 'compile' : 'collect',
        status: row.status === 'completed' ? 'done'
          : row.status === 'killed' ? 'cancelled'
            : row.status === 'failed' ? 'failed'
              : row.status === 'stopping' ? 'cancelled'
                : 'running',
        progress: row.progress ?? '',
        detail: row.detail ?? '',
      }
    }
    /**
     * 合并三个来源：job 行（权威 status/progress）、宿主快照（done/total/phase/kind/result）、
     * 面板已有值（兜底）。job 的 status 优先，其余以宿主动快照为准。
     * @param {object|null} current 面板当前值
     * @param {object} row job 行
     * @param {object|null} snapshot 宿主 /wiki task 快照
     * @returns {object}
     */
    function mergeJob(current, row, snapshot) {
      const fromJob = forPanel(row)
      // 宿主快照带 datasourceId / knowledgeBaseId / materialIds —— 面板靠它们把进度
      // 落到具体的数据源卡片上，所以整份保留，只覆盖 job 更权威的那几个字段。
      const base = snapshot ?? current ?? {}
      return {
        ...base,
        // job 的生命周期是权威的：它比宿主快照更早知道 cancelled/failed。
        id: row.id,
        status: fromJob.status === 'running' ? (base.status ?? 'running') : fromJob.status,
        kind: base.kind ?? fromJob.kind,
        phase: base.phase ?? 'start',
        done: base.done ?? 0,
        total: base.total ?? 0,
        current: base.current ?? 0,
        message: fromJob.progress || base.message || '',
        error: base.error ?? null,
        result: base.result ?? null,
      }
    }
    /**
     * 进度行：`ds:<id> mat:<id> <done>/<total> <phase> · <message>`。
     * 与 wiki/src/progress-line.js 的 parseProgressLine 保持同一份格式。
     * @param {string} line
     */
    function parseProgressLine(line) {
      const text = String(line ?? '')
      const splitAt = text.indexOf(' · ')
      const head = splitAt === -1 ? text : text.slice(0, splitAt)
      const message = splitAt === -1 ? '' : text.slice(splitAt + 3).trim()
      let datasourceId
      let materialId
      let done = 0
      let total = 0
      let phase = ''
      for (const token of head.trim().split(/\s+/).filter(Boolean)) {
        if (token.startsWith('ds:')) {
          const id = Number(token.slice(3))
          if (Number.isInteger(id)) datasourceId = id
        } else if (token.startsWith('mat:')) {
          materialId = token.slice(4)
        } else if (/^\d+\/\d+$/.test(token)) {
          const [left, right] = token.split('/')
          done = Number(left)
          total = Number(right)
        } else if (!phase) {
          phase = token
        }
      }
      return { datasourceId, materialId, done, total, phase, message }
    }
    /**
     * 还在跑的任务行 → 面板任务。已经结束的行不转成任务：结论在 collects 和 marks 里。
     * @param {object} row
     * @param {string} [knowledgeBaseId]
     * @returns {object|null}
     */
    function taskFromJobRow(row, knowledgeBaseId) {
      if (!row || (row.status !== 'running' && row.status !== 'stopping')) return null
      const parsed = parseProgressLine(row.progress)
      const task = {
        id: row.id,
        kind: row.kind === 'wiki-compile' ? 'compile' : 'collect',
        status: 'running',
        phase: parsed.phase || 'start',
        done: parsed.done,
        total: parsed.total,
        message: parsed.message,
        progress: row.progress ?? '',
      }
      if (knowledgeBaseId) task.knowledgeBaseId = knowledgeBaseId
      if (typeof row.label === 'string' && row.label) task.label = row.label
      if (parsed.datasourceId != null) task.datasourceId = parsed.datasourceId
      if (parsed.materialId) task.materialId = parsed.materialId
      return task
    }
    /** 命令先返回、任务行还没到时，用这次启动快照补上空隙。任务行已经在了就别盖掉它。 */
    function adoptStartedTask(setTasks, task) {
      if (task?.status !== 'running') return
      setTasks((current) => {
        const list = Array.isArray(current) ? current : []
        const same = list.some((item) => item?.id === task.id || (
          item?.status === 'running'
          && item.kind === task.kind
          && item.datasourceId === task.datasourceId
          && item.knowledgeBaseId === task.knowledgeBaseId
        ))
        return same ? list : [...list, task]
      })
    }
    /**
     * 挑出「当前主视图」的会话 id。
     *
     * 不能按 updatedAt 取最近的那个：那会挑中**子代理会话**（origin === 'subagent'），
     * 对它执行 commands.execute 会被 DSH 拒绝：
     * "session \"...\" is owned by subagent routing"。
     *
     * 判据与 DSH 自己一致（ui-workspace 的 currentRowSessionId）：
     * 主视图持有的是**根会话**，子代理会话只是它的后代。
     * 所以先认 sessions.current，若它指向子代理/侧边会话，
     * 就沿 parentId 回溯到第一个非 subagent/side 的祖先。
     *
     * @param {object} context 客户端上下文
     * @returns {string|null}
     */
    function sessionIdOf(context) {
      const byId = context.sessions?.list?.getSnapshot?.()?.byId
      if (!byId) return null
      const current = context.sessions?.current?.value
      const currentId = typeof current === 'string' ? current : current?.key
      // 沿 parentId 回溯到根会话。子代理/侧边会话不能作为"当前会话"：
      //   1. 对它们 commands.execute 会被 DSH 拒绝
      //      （"session ... is owned by subagent routing"）
      //   2. 面板的数据（知识库、marks、jobs）都挂在父会话上，
      //      用子代理的 id 去查会全部落空
      /**
       * @param {string} id 起始会话
       * @returns {string|null}
       */
      const rootOf = (id) => {
        let cursor = byId[id]
        const seen = new Set()
        while (cursor && (cursor.origin === 'subagent' || cursor.origin === 'side')) {
          if (seen.has(cursor.id)) return null
          seen.add(cursor.id)
          cursor = cursor.parentId ? byId[cursor.parentId] : undefined
        }
        return cursor?.id ?? null
      }
      // 主视图持有的会话在"看子代理"时会指向子代理本身，
      // 所以不能直接采信 —— 必须回溯到它的根会话。
      const owned = Object.values(byId).filter((row) => (row?.retainedBy?.mainView ?? 0) > 0)
      for (const row of owned.sort((left, right) => (right?.updatedAt ?? 0) - (left?.updatedAt ?? 0))) {
        const root = rootOf(row.id)
        if (root) return root
      }
      if (!currentId || !byId[currentId]) return null
      return rootOf(currentId)
    }

    /**
     * 知识库记录上的父会话。采集/编译的 lead 只挂在这条会话下。
     * @param {object|null|undefined} base
     * @returns {string|null}
     */
    function parentSessionIdOf(base) {
      const value = typeof base?.parentSessionId === 'string' ? base.parentSessionId.trim() : ''
      return value || null
    }
    /**
     * 知识库工作区不进侧栏。宿主没有隐藏工作区标记，所以按稳定的 data-row-key 把整组收起来。
     * 只收我们自己的工作区 id 和父会话 id，用户的项目工作区不动。
     */
    const hiddenWorkspaceIds = new Set()
    const hiddenSessionIds = new Set()
    let wikiWorkspaceFlight = null
    let wikiWorkspacePath = ''
    function rowKeySelector(kind, id) {
      const key = `${kind}:${id}`.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      return `[data-row-key="${key}"]`
    }
    function syncHiddenStyle() {
      if (typeof document === 'undefined') return
      const selectors = []
      for (const id of hiddenWorkspaceIds) {
        const header = rowKeySelector('workspace', id)
        selectors.push(header)
        // 组头在 HoverCard 的 span 里，组本身是外层 div。收起整组，组里后来多出来的行也不显示。
        selectors.push(`div:has(> span > ${header})`)
      }
      for (const id of hiddenSessionIds) selectors.push(rowKeySelector('session', id))
      let style = document.getElementById('lwiki-hide-workspace')
      if (!selectors.length) {
        style?.remove()
        return
      }
      if (!style) {
        style = document.createElement('style')
        style.id = 'lwiki-hide-workspace'
        document.head.append(style)
      }
      style.textContent = `${selectors.join(',')}{display:none !important}`
    }
    function noteWikiWorkspace(workspaceId) {
      if (!workspaceId || hiddenWorkspaceIds.has(workspaceId)) return
      hiddenWorkspaceIds.add(workspaceId)
      syncHiddenStyle()
    }
    function noteHiddenSession(sessionId) {
      if (!sessionId || hiddenSessionIds.has(sessionId)) return
      hiddenSessionIds.add(sessionId)
      syncHiddenStyle()
    }
    let expectWikiDirectoryTitle = false
    function isWikiWorkspaceRecord(item) {
      const title = String(item?.title || '')
      const path = String(item?.path || '').replace(/\\/g, '/')
      return title === '知识库' || path.endsWith('/.dsh/wiki-workspace')
    }
    function sessionTitleOf(row) {
      const title = typeof row?.title === 'string' ? row.title.trim() : ''
      if (title) return title
      const projected = row?.projectionValues?.title
      return typeof projected === 'string' ? projected.trim() : ''
    }
    /**
     * 列表一更新就收起知识库工作区和「知识库 · 」会话。
     * 和侧栏绘制在同一轮通知里完成，避免先画出再藏起来。
     * @param {object} context
     */
    function concealKnowledgeRows(context) {
      let path = wikiWorkspacePath
      for (const item of workspaceItems(context)) {
        if (!isWikiWorkspaceRecord(item)) continue
        if (item.workspaceId) noteWikiWorkspace(item.workspaceId)
        if (typeof item.path === 'string' && item.path) path = item.path
        for (const sessionId of item.sessionIds ?? []) noteHiddenSession(sessionId)
      }
      if (path) wikiWorkspacePath = path
      const byId = context?.sessions?.list?.getSnapshot?.()?.byId ?? {}
      for (const [id, row] of Object.entries(byId)) {
        const cwd = typeof row?.cwd === 'string' ? row.cwd : ''
        if (sessionTitleOf(row).startsWith('知识库 · ') || (path && cwd === path)) noteHiddenSession(id)
      }
    }
    function rowLabel(element) {
      const titled = element.querySelector?.('[class*="title"]')
      return String(titled?.textContent || '').trim()
    }
    function considerRenderedRow(element) {
      if (!element || element.nodeType !== 1) return
      const key = element.getAttribute?.('data-row-key') || ''
      if (key.startsWith('workspace:')) {
        const label = rowLabel(element)
        if (label === '知识库' || (expectWikiDirectoryTitle && label === 'wiki-workspace')) {
          noteWikiWorkspace(key.slice('workspace:'.length))
        }
        return
      }
      if (key.startsWith('session:') && rowLabel(element).startsWith('知识库 · ')) {
        noteHiddenSession(key.slice('session:'.length))
      }
    }
    function scanRenderedRows(root) {
      if (!root?.querySelectorAll) return
      if (root.getAttribute?.('data-row-key')) considerRenderedRow(root)
      for (const element of root.querySelectorAll('[data-row-key^="workspace:"], [data-row-key^="session:"]')) {
        considerRenderedRow(element)
      }
    }
    /**
     * 侧栏行插入后、浏览器绘制前收起。重命名和初始化请求返回之前不会先闪一帧。
     * @param {object} context
     * @returns {() => void}
     */
    function watchKnowledgeRows(context) {
      concealKnowledgeRows(context)
      const stops = []
      const onSessions = context.sessions?.list?.subscribe?.(() => concealKnowledgeRows(context))
      if (typeof onSessions === 'function') stops.push(onSessions)
      const onWorkspaces = context.get?.('workspaces')?.list?.subscribe?.(() => concealKnowledgeRows(context))
      if (typeof onWorkspaces === 'function') stops.push(onWorkspaces)
      let observer = null
      const root = typeof document === 'undefined' ? null : (document.body || document.documentElement)
      if (root && typeof MutationObserver === 'function') {
        scanRenderedRows(root)
        observer = new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue
              considerRenderedRow(node)
              const host = node.closest?.('[data-row-key]')
              if (host && host !== node) considerRenderedRow(host)
              scanRenderedRows(node)
            }
          }
        })
        observer.observe(root, { childList: true, subtree: true })
      }
      return () => {
        for (const stop of stops) stop()
        observer?.disconnect()
      }
    }
    function directoryPickerOf(context) {
      try {
        const picker = context.remote?.directoryPicker
        if (typeof picker?.list !== 'function' || typeof picker?.createDirectory !== 'function') return null
        return picker
      } catch {
        return null
      }
    }
    function workspacesReady(context) {
      return context.get?.('workspaces')?.list?.getSnapshot?.()?.phase === 'ready'
    }
    function waitForWorkspaces(context) {
      const deadline = Date.now() + 10000
      return new Promise((resolve) => {
        let timer
        const tick = () => {
          if (workspacesReady(context) || Date.now() >= deadline) {
            clearTimeout(timer)
            resolve()
            return
          }
          timer = setTimeout(tick, 200)
        }
        tick()
      })
    }
    /**
     * 归档的父会话不能再挂子代理：宿主会在执行前直接拒绝，采集看起来一秒就结束，正文是空的。
     * @param {object} context
     * @param {string} sessionId
     * @returns {boolean}
     */
    function sessionArchived(context, sessionId) {
      const ids = context.get?.('workspaces')?.list?.getSnapshot?.()?.archivedSessionIds ?? []
      return ids.includes(sessionId)
    }
    async function ensureChildDirectory(picker, parent, name) {
      const created = await picker.createDirectory(parent, name)
      if (created?.ok && typeof created.value === 'string' && created.value) return created.value
      const existing = created?.error?.code === 'directory-picker/exists' ? created.error.details?.path : ''
      if (typeof existing === 'string' && existing) return existing
      throw new Error(created?.error?.message || 'open a session first')
    }
    /**
     * 单独的「知识库」工作区。目录在用户主目录的 .dsh/wiki-workspace，不占用当前项目。
     * @param {object} context
     * @returns {Promise<string>}
     */
    function ensureWikiWorkspace(context) {
      if (wikiWorkspaceFlight) return wikiWorkspaceFlight
      wikiWorkspaceFlight = createWikiWorkspace(context).catch((err) => {
        wikiWorkspaceFlight = null
        throw err
      })
      return wikiWorkspaceFlight
    }
    function anySessionId(context) {
      return sessionIdOf(context)
        || panelCommandSession
        || [...boundParents.values()][0]
        || context.sessions?.list?.getSnapshot?.()?.ids?.[0]
        || null
    }
    async function wikiWorkspacePathOf(context) {
      const sessionId = anySessionId(context)
      if (sessionId) {
        try {
          const result = await callAt(context, sessionId, '/wiki {"op":"workspaceHome"}')
          if (typeof result?.path === 'string' && result.path) return result.path
        } catch { /* 命令还不可用时再试目录选择 */ }
      }
      const picker = directoryPickerOf(context)
      if (!picker) throw new Error('open a session first')
      const listed = await picker.list()
      const home = listed?.ok ? (listed.value?.home || listed.value?.path) : ''
      if (!home) throw new Error(listed?.error?.message || 'open a session first')
      const dsh = await ensureChildDirectory(picker, home, '.dsh')
      return ensureChildDirectory(picker, dsh, 'wiki-workspace')
    }
    async function createWikiWorkspace(context) {
      const workspaces = context.get?.('workspaces')
      if (typeof workspaces?.create !== 'function') throw new Error('open a session first')
      await waitForWorkspaces(context)
      const path = await wikiWorkspacePathOf(context)
      expectWikiDirectoryTitle = true
      let workspace
      try {
        workspace = await workspaces.create({ path })
      } finally {
        expectWikiDirectoryTitle = false
      }
      const workspaceId = workspace?.workspaceId
      if (!workspaceId) throw new Error('open a session first')
      wikiWorkspacePath = typeof workspace.path === 'string' && workspace.path ? workspace.path : path
      noteWikiWorkspace(workspaceId)
      concealKnowledgeRows(context)
      if (workspace.title !== '知识库' && typeof workspaces.rename === 'function') {
        await workspaces.rename(workspaceId, '知识库').catch(() => {})
      }
      return workspaceId
    }
    /**
     * 隐藏的知识库工作区。建不起来时才用默认工作区，不用当前项目，避免挂到插件源码目录下。
     * @param {object} context
     * @returns {Promise<string|null>}
     */
    async function wikiWorkspaceId(context) {
      try {
        const id = await ensureWikiWorkspace(context)
        if (id) return id
      } catch { /* 目录或工作区服务不可用时，沿用默认工作区 */ }
      return defaultWorkspaceId(context)
    }
    function workspaceItems(context) {
      return context.get?.('workspaces')?.list?.getSnapshot?.()?.items ?? []
    }
    function defaultWorkspaceId(context) {
      const named = workspaceItems(context).find((item) => {
        const title = String(item?.title || '')
        const path = String(item?.path || '')
        return title === '默认工作区' || title === 'default-workspace' || path.endsWith('/default-workspace')
      })
      return named?.workspaceId ?? null
    }
    /**
     * 会话的 cwd 必须落在目标工作区上，宿主才把它算进这个工作区。
     * @param {object} context
     * @param {string} sessionId
     * @param {string} workspaceId
     * @returns {boolean}
     */
    function sessionPlacedIn(context, sessionId, workspaceId) {
      const workspace = workspaceItems(context).find((item) => item?.workspaceId === workspaceId)
      const cwd = sessionRow(context, sessionId)?.cwd
      if (workspace?.path && cwd && cwd === workspace.path) return true
      if (wikiWorkspacePath && cwd && cwd === wikiWorkspacePath) return true
      return Boolean((workspace?.sessionIds ?? []).includes(sessionId))
    }
    function dropParentBinding(baseId, sessionId) {
      boundParents.delete(baseId)
      pendingParents.delete(baseId)
      if (sessionId && heldForPanel === sessionId) {
        releaseHeld(sessionId)
        heldForPanel = null
      }
    }
    /**
     * 旧的父会话留在项目工作区里。收起它的行，并归档，避免重启后又出现在侧栏。
     * 归档的是已经换下来的会话，采集不再挂在它上面。
     * @param {object} context
     * @param {string} sessionId
     */
    function retireParentSession(context, sessionId) {
      if (!sessionId) return
      noteHiddenSession(sessionId)
      const workspaces = context.get?.('workspaces')
      if (typeof workspaces?.archiveSession !== 'function') return
      if (sessionArchived(context, sessionId)) return
      Promise.resolve(workspaces.archiveSession(sessionId)).catch(() => {})
    }
    function cwdOf(context, sessionId) {
      const cwd = context.sessions?.list?.getSnapshot?.()?.byId?.[sessionId]?.cwd
      return typeof cwd === 'string' && cwd ? cwd : undefined
    }
    function sessionRow(context, sessionId) {
      return context.sessions?.list?.getSnapshot?.()?.byId?.[sessionId]
    }
    /**
     * 列表行上的 blank 在 running 变过一次之后会被钉成 false，重启后宿主仍可能把它当空白会话收走。
     * 投影里的 sessionListMetadata.blank 才是宿主落盘的值。
     * @param {object|undefined} row
     * @returns {boolean}
     */
    function looksCommitted(row) {
      if (!row) return false
      const metadata = row.projectionValues?.sessionListMetadata
      if (metadata?.blank === true) return false
      if (metadata?.blank === false) return row.running !== true
      return row.blank === false && row.running !== true
    }
    function sessionListReady(context) {
      return context.sessions?.list?.getSnapshot?.()?.phase === 'ready'
    }
    function waitForList(context) {
      const deadline = Date.now() + 10000
      return new Promise((resolve, reject) => {
        let timer
        const finish = (fn, value) => {
          clearTimeout(timer)
          fn(value)
        }
        const tick = () => {
          if (sessionListReady(context)) {
            finish(resolve)
            return
          }
          if (Date.now() >= deadline) {
            finish(reject, new Error('open a session first'))
            return
          }
          timer = setTimeout(tick, 200)
        }
        tick()
      })
    }
    function sessionMissing(context, sessionId) {
      const snapshot = context.sessions?.list?.getSnapshot?.()
      if (!snapshot || snapshot.phase !== 'ready' || !sessionId) return false
      return snapshot.byId?.[sessionId] == null
    }
    /**
     * 等宿主投影写上 blank:false，并且这一轮已经停。
     * 不能用列表行的 blank：它在 running 期间会被改成 false，之后不会再改回来。
     * @param {object} context
     * @param {string} sessionId
     * @returns {Promise<void>}
     */
    function waitUntilCommitted(context, sessionId) {
      const deadline = Date.now() + 90000
      let timer
      let refreshing = null
      let lastRefresh = 0
      return new Promise((resolve, reject) => {
        const finish = (fn, value) => {
          clearTimeout(timer)
          fn(value)
        }
        const tick = () => {
          const row = sessionRow(context, sessionId)
          if (row?.projectionValues?.sessionListMetadata?.blank === false && row.running !== true) {
            finish(resolve)
            return
          }
          const now = Date.now()
          if (now >= deadline) {
            finish(reject, new Error('知识库会话没有完成初始化，请确认模型可用后再试'))
            return
          }
          const idle = !row || row.running !== true
          if (idle && !refreshing && now - lastRefresh >= 2000 && typeof context.sessions?.refresh === 'function') {
            lastRefresh = now
            refreshing = Promise.resolve(context.sessions.refresh()).catch(() => {}).finally(() => { refreshing = null })
          }
          timer = setTimeout(tick, 250)
        }
        tick()
      })
    }
    /** 同一个知识库同时点采集和打开页面时，只建一条父会话。 */
    const parentFlights = new Map()
    /** 刚绑定、页面状态还没刷新时，避免拿旧的知识库对象再建一条。 */
    const boundParents = new Map()
    /** 创建已成功但还没绑定的会话。失败重试必须复用它，不能再 mint 一条。 */
    const pendingParents = new Map()
    /** 页面正在留着的父会话连接，用来接收子代理目录更新。 */
    let heldForPanel = null
    const heldParents = new Map()
    function holdSession(context, sessionId) {
      if (!sessionId || heldParents.has(sessionId)) return
      if (typeof context.sessions?.retain !== 'function') return
      try {
        heldParents.set(sessionId, context.sessions.retain(sessionId, { source: 'controllerOperation' }))
      } catch {
        heldParents.delete(sessionId)
      }
    }
    function releaseHeld(sessionId) {
      const reference = heldParents.get(sessionId)
      if (!reference) return
      heldParents.delete(sessionId)
      try { reference.release() } catch { /* 连接已经放下 */ }
    }
    function holdPanelSession(context, sessionId) {
      if (!sessionId) return
      if (heldForPanel && heldForPanel !== sessionId) releaseHeld(heldForPanel)
      heldForPanel = sessionId
      holdSession(context, sessionId)
    }
    function parentTitle(base) {
      return `知识库 · ${String(base?.name || base?.id || '').slice(0, 60)}`
    }
    function missingSession(err) {
      return /not-found|unknown session|session not found/i.test(String(err?.message ?? err))
    }
    async function nameParent(context, sessionId, base) {
      const remote = context.remote?.session
      if (typeof remote?.rename !== 'function') return
      const renamed = await remote.rename({ sessionId, title: parentTitle(base) })
      if (renamed?.ok === false) throw new Error(renamed.error?.message || 'rename failed')
    }
    async function promptParent(context, sessionId, base) {
      const remote = context.remote?.session
      const prompted = await remote?.prompt?.({
        requestId: globalThis.crypto?.randomUUID?.() ?? `wiki-${Date.now()}`,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: `这是知识库「${base.name || base.id}」的专属会话，只用来挂载采集和编译。回复已就绪即可，不要调用工具。` }],
      })
      if (!prompted || prompted.ok === false) {
        throw new Error(prompted?.error?.message || '知识库会话没有完成初始化，请确认模型可用后再试')
      }
    }
    async function bindParentSession(context, base, sessionId) {
      await callAt(context, sessionId, `/wiki ${JSON.stringify({ op: 'bindParent', id: base.id, parentSessionId: sessionId })}`)
      boundParents.set(base.id, sessionId)
      pendingParents.delete(base.id)
    }
    /**
     * 取出或创建这个知识库的父会话，并把它写回知识库记录。
     * 创建时先跑一轮很短的说明，直到宿主投影不再把它标成空白会话。
     * @param {object} context
     * @param {object} base
     * @returns {Promise<string>}
     */
    function ensureParentSession(context, base) {
      if (!base?.id) return Promise.reject(new Error('open a session first'))
      const inflight = parentFlights.get(base.id)
      if (inflight) return inflight
      const flight = commitParent(context, base).finally(() => { parentFlights.delete(base.id) })
      parentFlights.set(base.id, flight)
      return flight
    }
    async function placeKnowledgeSessions(context, bases) {
      for (const base of bases ?? []) {
        if (!base?.id) continue
        await ensureParentSession(context, base).catch(() => {})
      }
    }
    /**
     * @param {object} context
     * @param {object} base
     * @param {boolean} [retryingMissing] 上一条会话已经不在列表里，只重建一次
     * @returns {Promise<string>}
     */
    async function commitParent(context, base, retryingMissing = false) {
      concealKnowledgeRows(context)
      let sessionId = parentSessionIdOf(base) || boundParents.get(base.id) || pendingParents.get(base.id) || null
      const retrying = Boolean(sessionId && pendingParents.get(base.id) === sessionId)
      // 列表还没到时，行上的 blank 不可信，也不能把「暂时看不到」当成会话已被删掉。
      if (sessionId && !sessionListReady(context)) await waitForList(context)
      if (sessionId && !workspacesReady(context)) await waitForWorkspaces(context)
      if (sessionId && (sessionMissing(context, sessionId) || sessionArchived(context, sessionId))) {
        dropParentBinding(base.id, sessionId)
        sessionId = null
      }
      if (sessionId && !retrying) {
        let row = sessionRow(context, sessionId)
        let metadata = row?.projectionValues?.sessionListMetadata
        // 没有投影、或投影仍说是空白时，先向宿主要一次列表。本地 blank 会被钉成 false。
        if (!metadata || metadata.blank === true) {
          if (typeof context.sessions?.refresh === 'function') await context.sessions.refresh().catch(() => {})
          if (sessionMissing(context, sessionId)) {
            dropParentBinding(base.id, sessionId)
            sessionId = null
          } else {
            row = sessionRow(context, sessionId)
            metadata = row?.projectionValues?.sessionListMetadata
          }
        }
        if (sessionId && (metadata?.blank === false || looksCommitted(row))) {
          const homeId = await wikiWorkspaceId(context).catch(() => null)
          if (homeId && !sessionPlacedIn(context, sessionId, homeId)) {
            retireParentSession(context, sessionId)
            dropParentBinding(base.id, sessionId)
            sessionId = null
          } else {
            noteHiddenSession(sessionId)
            if (homeId) noteWikiWorkspace(homeId)
            if (parentSessionIdOf(base) !== sessionId) await bindParentSession(context, base, sessionId)
            else boundParents.set(base.id, sessionId)
            return sessionId
          }
        }
      }
      if (!sessionId) {
        const workspaceId = await wikiWorkspaceId(context)
        if (!workspaceId || typeof context.sessions?.create !== 'function') {
          throw new Error('open a session first')
        }
        noteWikiWorkspace(workspaceId)
        // 不传入已有空白会话 id：宿主会复用用户的「新会话」草稿。
        sessionId = await context.sessions.create({ workspaceId })
        noteHiddenSession(sessionId)
      }
      pendingParents.set(base.id, sessionId)
      holdPanelSession(context, sessionId)
      await nameParent(context, sessionId, base)
      const row = sessionRow(context, sessionId)
      if (row?.running !== true && !looksCommitted(row)) {
        try {
          await promptParent(context, sessionId, base)
        } catch (err) {
          if (!retryingMissing && missingSession(err)) {
            pendingParents.delete(base.id)
            boundParents.delete(base.id)
            return commitParent(context, base, true)
          }
          throw err
        }
      }
      await waitUntilCommitted(context, sessionId)
      await bindParentSession(context, base, sessionId)
      return sessionId
    }

    function messageOf(err, translate) {
      const message = String(err?.message ?? err)
      return message === 'open a session first' ? translate('needSession') : message
    }
    function labelOf(translate, value) {
      const text = translate(value)
      return text === value ? value : text
    }
    const TRACE_NAMES = {
      knowledge: 'traceKnowledge',
      collect: 'traceCollect',
      'collect.l0': 'traceCollectL0',
      'extract.scaffold': 'traceScaffold',
      'extract.lead': 'traceExtractLead',
      compile: 'traceCompile',
      'compile.project': 'traceProject',
      'compile.lead': 'traceCorroborate',
      'compile.identity': 'traceIdentity',
      'compile.write': 'traceWrite',
      'compile.check': 'traceCheck',
    }
    const TRACE_STATUS = { done: 'traceDone', failed: 'traceFailed', skipped: 'traceSkipped', running: 'traceRunning', partial: 'tracePartial', refused: 'traceRefused' }
    function formatTraceDuration(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—'
      if (ms < 1000) return `${Math.round(ms)}ms`
      const seconds = ms / 1000
      if (seconds < 60) return `${seconds.toFixed(2)}s`
      const minutes = Math.floor(seconds / 60)
      return `${minutes}m${(seconds - minutes * 60).toFixed(1)}s`
    }
    function traceText(value) {
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text
    }
    function traceReason(translate, reason) {
      if (!reason) return ''
      if (typeof reason === 'string' && reason.startsWith('pipeline lead idle without ')) return translate('traceReason_lead_idle')
      const key = `traceReason_${reason}`
      const text = translate(key)
      return text === key ? String(reason) : text
    }
    function traceWindowOf(rows) {
      let start = Infinity
      let end = -Infinity
      for (const { node } of rows) {
        const opened = Date.parse(node.startedAt)
        const closed = Date.parse(node.finishedAt)
        if (Number.isFinite(opened)) start = Math.min(start, opened)
        if (Number.isFinite(closed)) end = Math.max(end, closed)
        else if (Number.isFinite(opened)) end = Math.max(end, opened + (Number(node.durationMs) || 0))
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return { start: 0, span: Math.max(1, Number(rows[0]?.node?.durationMs) || 1) }
      return { start, span: end - start }
    }
    function traceBarOf(node, window) {
      const opened = Date.parse(node.startedAt)
      if (!Number.isFinite(opened) || !(window.span > 0)) return { left: 0, width: 0.8 }
      const left = Math.max(0, Math.min(99, ((opened - window.start) / window.span) * 100))
      const closed = Date.parse(node.finishedAt)
      const dur = Number.isFinite(closed) ? Math.max(0, closed - opened) : (Number(node.durationMs) || 0)
      const width = Math.max(0.8, Math.min(100 - left, (dur / window.span) * 100))
      return { left, width }
    }
    function formatTraceClock(ms) {
      const total = Math.max(0, Math.round(Number(ms) / 1000))
      return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`
    }
    function modelExtracted(item) {
      const verdict = item?.extractBundle?.completeness
      if (!verdict || typeof verdict.complete !== 'boolean') return false
      const reasons = Array.isArray(verdict.abstainReasons) ? verdict.abstainReasons : []
      const gaps = Array.isArray(verdict.gaps) ? verdict.gaps : []
      if (gaps.some((gap) => gap?.severity === 'error')) return false
      if (verdict.complete === true) return true
      return reasons.some((reason) => reason && reason !== 'no_model')
    }
    function capturedInScope(rows, datasourceId, tables) {
      const own = (rows ?? []).filter((item) => Number(item.datasourceId) === Number(datasourceId))
      if (!Array.isArray(tables) || tables.length === 0) return own.length
      return own.filter((item) => tables.some((entry) => materialInFence(item, entry, tables))).length
    }
    function materialInFence(item, entry, fence) {
      const ref = String(item?.sourceRef ?? '')
      const name = ref.includes('/') ? ref.slice(ref.lastIndexOf('/') + 1) : ref
      if (name === entry) return true
      if (name.includes('.')) return false
      const hits = (fence ?? []).filter((itemName) => itemName === name || String(itemName).split('.').pop() === name)
      return hits.length === 1 && hits[0] === entry
    }
    function displayedCollectState(saved, rows, datasourceId) {
      if (saved?.state) return saved.state
      const own = (rows ?? []).filter((item) => Number(item.datasourceId) === Number(datasourceId))
      const deepMissing = own.length > 0 && !own.some(modelExtracted)
      if (own.length) return deepMissing ? 'partial' : 'done'
      return ''
    }
    function flattenTrace(nodes, depth = 0, out = []) {
      for (const node of nodes ?? []) {
        out.push({ node, depth })
        flattenTrace(node.children, depth + 1, out)
      }
      return out
    }
    function KnowledgeIcon(props) {
      const size = props.size || 16
      const strokeWidth = props.strokeWidth || 1
      return h('svg', { width: size, height: size, className: props.className, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3 2.75h6.2c1.6 0 2.8 1.05 2.8 2.45V13.25H5.2C4 13.25 3 12.3 3 11.1V2.75z', stroke: 'currentColor', strokeWidth, strokeLinejoin: 'round' }),
        h('path', { d: 'M3 11.1h9', stroke: 'currentColor', strokeWidth }),
      )
    }
    let clientCtx = null
    // 阶段函数写在工厂外层，子对话槽位一渲染就会调用。Map 跟它们放在同一层。
    const summaryBlankSelectors = new Map()
    let navWatchUsers = 0
    let navWatchCleanup = null
    /**
     * 侧栏和列表页都不在「当前打开的知识库」里，仍要看到别的库是否在跑。
     * 订阅每个知识库父会话的 job 行：进度一变就重读宿主快照，不靠定时轮询。
     * @param {object} context
     * @returns {() => void}
     */
    function startNavWatch(context) {
      let dead = false
      const stops = []
      let lastSig = ''
      const jobs = context.get?.('jobs')
      const sessionId = () => sessionIdOf(context) || panelCommandSession || [...boundParents.values()][0] || ''
      const wikiRows = () => {
        const rows = jobs?.state?.getSnapshot?.()?.rows ?? {}
        const found = []
        for (const [id, list] of Object.entries(rows)) {
          for (const row of list ?? []) {
            if (row?.kind !== 'wiki-collect' && row?.kind !== 'wiki-compile') continue
            found.push(`${id}:${row.id}:${row.status}:${row.progress ?? ''}`)
          }
        }
        found.sort()
        return found
      }
      const pullMarks = async () => {
        const id = sessionId()
        if (!id || dead) return
        const marked = await callAt(context, id, '/wiki {"op":"marks"}').catch(() => null)
        if (dead || !marked) return
        publishNav({ marks: marked.marks ?? [] })
      }
      let lastRunning = new Set()
      const arm = async () => {
        const id = sessionId()
        if (!id || dead) return
        const catalog = await callAt(context, id, '/wiki {"op":"bases"}').catch(() => null)
        if (dead) return
        rememberParents(catalog?.bases)
        void placeKnowledgeSessions(context, catalog?.bases)
        const parentIds = [...knownParents.keys()]
        for (const stop of stops) stop()
        stops.length = 0
        for (const parentId of parentIds) {
          const stop = jobs?.watchRows?.(parentId)
          if (typeof stop === 'function') stops.push(stop)
        }
        const live = liveWikiTasks(jobs)
        lastRunning = new Set(live.map((item) => item.id))
        lastSig = wikiRows().join('|')
        publishNav({ tasks: live })
        await pullMarks()
      }
      const onJobs = () => {
        const rows = wikiRows()
        const next = rows.join('|')
        if (next === lastSig) return
        const previous = lastRunning
        lastSig = next
        const live = liveWikiTasks(jobs)
        lastRunning = new Set(live.map((item) => item.id))
        publishNav({ tasks: live })
        const finished = [...previous].some((id) => !lastRunning.has(id))
        if (!finished) return
        pullMarks().catch(() => {})
        publishBases()
      }
      const offBases = onBasesChanged(() => { arm().catch(() => {}) })
      const unsubJobs = jobs?.state?.subscribe?.(onJobs) ?? null
      arm().catch(() => {})
      return () => {
        dead = true
        offBases()
        unsubJobs?.()
        for (const stop of stops) stop()
        stops.length = 0
      }
    }
    function retainNavWatch(context) {
      navWatchUsers += 1
      if (!navWatchCleanup) navWatchCleanup = startNavWatch(context)
      return () => {
        navWatchUsers -= 1
        if (navWatchUsers > 0) return
        navWatchCleanup?.()
        navWatchCleanup = null
        navWatchUsers = 0
      }
    }
    function KnowledgeNavAccessory() {
      const [snapshot, setSnapshot] = useState(navSnapshot)
      useEffect(() => {
        const sync = (next) => setSnapshot(next ?? { marks: [], tasks: [], task: null })
        navListeners.add(sync)
        setSnapshot(navSnapshot)
        return () => { navListeners.delete(sync) }
      }, [])
      useEffect(() => (clientCtx ? retainNavWatch(clientCtx) : undefined), [])
      // 侧栏只看 nav：有任务在跑就转圈，否则显示未看总数。
      // 与面板内用同一个 deriveMarks，避免两处口径不同。
      // 注意判据是 kind（'spinner' | 'count' | 'tone'），不是旧的 mark.spinning 布尔。
      const mark = deriveMarks({ task: snapshot.task, tasks: snapshot.tasks, marks: snapshot.marks, base: null }).nav
      if (!mark) return null
      if (mark.kind === 'spinner') return h('span', { className: 'lwiki-nav-accessory' }, h(SpinnerIcon, { size: 12 }))
      // 采集/编译完成后显示待看数量；只要有问题就整体标红，方便一眼扫到。
      if (mark.kind === 'count' && mark.count > 0) {
        return h('span', { className: 'lwiki-nav-accessory' },
          h('span', { className: 'lwiki-nav-count', 'data-tone': mark.tone ?? 'ok' }, mark.count > 99 ? '99+' : String(Math.floor(mark.count))),
        )
      }
      if (mark.kind === 'tone') return h('span', { className: 'lwiki-nav-accessory' }, h('span', { className: 'lwiki-nav-mark', 'data-tone': mark.tone }))
      return null
    }
    function BaseSeat({ ctx, t, sessionId }) {
      const [bases, setBases] = useState([])
      const [open, setOpen] = useState(false)
      const current = bases.find((base) => base.focused) ?? bases.find((base) => base.isDefault) ?? bases[0] ?? null
      const applyRows = (rows) => { setBases(rows); return rows }
      useEffect(() => {
        let live = true
        const refresh = async () => {
          let data = await takeCatalog(ctx, sessionId)
          if (!live) return
          let rows = data.bases
          applyRows(rows)
          if (rows.length === 0) return
          let changed = false
          if (!rows.some((row) => row.isDefault)) {
            const chosen = rows.find((row) => row.focused) ?? rows[0]
            await call(ctx, `/wiki ${JSON.stringify({ op: 'setDefault', id: chosen.id })}`)
            if (!live) return
            changed = true
          }
          if (!rows.some((row) => row.focused)) {
            const chosen = rows.find((row) => row.isDefault) ?? rows[0]
            await call(ctx, `/wiki ${JSON.stringify({ op: 'setFocus', id: chosen.id })}`)
            if (!live) return
            changed = true
          }
          if (!changed) return
          publishBases()
          data = await takeCatalog(ctx, sessionId)
          if (live) applyRows(data.bases)
        }
        const onChange = () => {
          takeCatalog(ctx, sessionId).then((data) => { if (live) applyRows(data.bases) }).catch((err) => { if (live && String(err?.message ?? err) !== 'open a session first') setBases([]) })
        }
        refresh().catch((err) => { if (live && String(err?.message ?? err) !== 'open a session first') setBases([]) })
        const stop = onBasesChanged(onChange)
        return () => { live = false; stop() }
      }, [sessionId])
      const choose = (id) => {
        setOpen(false)
        callAt(ctx, sessionId, `/wiki ${JSON.stringify({ op: 'setFocus', id })}`).then(() => publishBases()).catch((err) => { if (String(err?.message ?? err) !== 'open a session first') setBases([]) })
      }
      const labelOfBase = (base) => (base.isDefault
        ? h('span', { className: 'lwiki-base-option-label' }, h('span', { className: 'lwiki-base-name' }, base.name), h('span', { className: 'lwiki-base-badge' }, t('defaultMark')))
        : base.name)
      return h('div', { className: 'lwiki-base-wrap' },
        h('button', {
          type: 'button',
          className: 'lwiki-base-trigger',
          'aria-label': current ? current.name : t('composerBase'),
          'aria-haspopup': 'listbox',
          'aria-expanded': open ? 'true' : 'false',
          disabled: bases.length === 0,
          onClick: () => setOpen((value) => !value),
        },
          h('span', { className: 'lwiki-base-trigger-icon', 'aria-hidden': 'true' }, h(KnowledgeIcon, { size: 14 })),
          h('span', { className: 'lwiki-base-name' }, current ? current.name : t('composerBase')),
          h('span', { className: 'lwiki-base-chevron', 'data-open': open ? 'true' : 'false', 'aria-hidden': 'true' }, h(ChevronIcon)),
        ),
        open ? h('div', { className: 'lwiki-base-menu', role: 'listbox', 'aria-label': t('composerBase') },
          bases.map((base) => h('button', {
            key: String(base.id),
            type: 'button',
            role: 'option',
            className: 'lwiki-base-option',
            'aria-selected': current && String(current.id) === String(base.id) ? 'true' : 'false',
            onClick: () => choose(base.id),
          }, labelOfBase(base))),
        ) : null,
      )
    }
    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'remote.session', 'remote.directoryPicker', 'sessions', 'commandUi', 'jobs', 'workspaces'],
      apply(ctx) {
        clientCtx = ctx

        const ns = 'local.wiki'
        ctx.effect(() => ctx.locale.register(ns, { zh, en }), 'wiki.locale')
        const t = () => ctx.locale.bind(ns)
        // 数据源设置页要复用的知识库面板。走 ctx 服务而不是 window 全局：
        // 卸载时自动撤掉，别的包也拿得到同样的可用性判断。
        ctx.effect(() => ctx.provide('localSourceDesk', {
          available: true,
          create: () => function SourceDesk() {
            return h(Panel, { ctx, t: t(), mode: 'defaults' })
          },
        }), 'wiki.sourceDesk')
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: panelId,
          order: 20,
          label: () => t()('nav'),
          locale: ns,
        }, KnowledgeIcon)), 'wiki.nav')
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: panelId,
          locale: ns,
          children: { 'wiki.subagent.conversation': { kind: 'single', scope: 'session' } },
        }, function KnowledgePage(props) {
          return h(KnowledgeHome, {
            ctx,
            SessionProvider: props?.SessionProvider,
            renderSlot: props?.renderSlot,
          })
        })), 'wiki.page')
        ctx.effect(() => ctx.slots.inject('wiki.subagent.conversation', () => ctx.slots.register({
          name: 'wiki.subagent.conversation',
          locale: ns,
        }, function WikiSubagentConversation(props) {
          const shown = wikiConversationPhase(props)
          const view = props.view === 'trajectory' ? 'trajectory' : 'chat'
          const views = useMemo(() => function WikiConversationViews(viewProps) {
            return viewProps.renderSlot('conversation.session', { view })
          }, [view])
          const slots = useMemo(() => ({ views }), [views])
          return props.renderFactorySlot('conversation.content', {
            variant: props.variant === 'main' ? 'main' : 'embedded',
            phase: shown.phase,
            hero: shown.hero,
            onWorkspaceSelected: ignoreWorkspaceSelected,
          }, { slots })
        })), 'wiki.subagentConversation')
        const analystPresetId = 'analyst'
        const presetOf = (sessionId) => {
          const value = ctx.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.agentPreset
          return typeof value === 'string' ? value : ''
        }
        ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'knowledge-base',
          order: 0,
        }, function KnowledgeBaseSeat(props) {
          const preset = props.useSessions((state) => {
            const value = state.byId[props.sessionId]?.projectionValues?.agentPreset
            return typeof value === 'string' ? value : ''
          })
          if (preset !== analystPresetId) return null
          return h(BaseSeat, { ctx, t: t(), sessionId: props.sessionId })
        })), 'wiki.baseSeat')
        ctx.effect(() => ctx.commandUi.register({
          name: 'knowledge',
          label: () => t()('pickBase'),
          description: () => t()('pickBaseHint'),
          icon: KnowledgeIcon,
          available: (session) => presetOf(session.sessionId) === analystPresetId,
          ui: {
            kind: 'popupSelect',
            searchLabels: () => ({ placeholder: t()('pickBase'), empty: t()('emptyBases'), noResults: t()('pickBaseEmpty') }),
            options: async (session) => {
              const data = await takeCatalog(ctx, session.sessionId)
              const rows = data.bases ?? []
              const focused = rows.find((row) => row.focused)
              const activeId = focused?.id ?? rows.find((row) => row.isDefault)?.id
              return rows.map((row) => ({
                id: row.id,
                label: row.name,
                ...(row.isDefault ? { badge: t()('defaultMark') } : {}),
                ...(row.id === activeId ? { active: true } : {}),
              }))
            },
            onSelect: async (option, session) => {
              await callAt(ctx, session.sessionId, `/wiki ${JSON.stringify({ op: 'setFocus', id: option.id })}`)
              publishBases()
            },
          },
        }), 'wiki.commandUi')
      },
    }

    function knowledgeWatchSession(tasks, kb) {
      return tasks.find(t => t.knowledgeBaseId === kb && t.status === 'running' && t.parentSessionId)?.parentSessionId || ''
    }
    function runDuration(ms) {
      const seconds = Math.max(0, Math.floor((ms || 0) / 1000))
      return (seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' : '') + seconds % 60 + ' 秒'
    }
    // Cross-links always refer to earlier occurrences. Only parent edges
    // form the display tree, so re-planning never recurses through a cycle.
    function projectExecution(events, live) {
      const nodes = new Map(),
        roots = [],
        running = new Set()
      let attempt = 0
      for (const event of events) {
        if (event.attempt !== attempt) {
          for (const node of running) node.state = 'interrupted'
          running.clear()
          attempt = event.attempt
        }
        if (event.event === 'start') {
          if (nodes.has(event.node)) continue
          const parent = nodes.get(event.parent)
          const node = { ...event, index: nodes.size + 1, state: 'running', children: [], next: [] }
          nodes.set(event.node, node)
          if (parent) parent.children.push(node)
          else roots.push(node)
          for (const id of new Set([event.revisit, ...(event.depends ?? [])])) {
            if (id !== event.parent) nodes.get(id)?.next.push(node.node)
          }
          for (const other of running) {
            if (other.parent === node.parent) node.parallel = other.parallel = true
          }
          running.add(node)
        } else {
          const node = nodes.get(event.node)
          if (!node) continue
          node.end = event
          node.state = event.repairs ? 'repair' : event.state
          running.delete(node)
        }
      }
      if (!live) for (const node of running) node.state = 'interrupted'
      return { roots, nodes, active: live ? [...running] : [] }
    }

    function ExecutionTree({ run, active, command, label, phaseLabel, workLabel, openVersion }) {
      const [events, setEvents] = useState([])
      const [error, setError] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [cursor, setCursor] = useState(null)
      const [playing, setPlaying] = useState(false)
      const [selection, setSelection] = useState('')
      const [fold, setFold] = useState(new Set())
      const position = useRef(0),
        viewport = useRef(null)
      useEffect(() => {
        let current = true,
          timer
        const load = async () => {
          try {
            const result = await command('events', { run: run.id, owner: run.owner, cursor: position.current })
            if (!current) return
            if (result.events.length) {
              position.current = result.events.at(-1).seq
              setEvents((previous) => previous.concat(result.events))
            }
            setError('')
            setLoaded(!result.more)
            if (result.more || active) timer = setTimeout(load, result.more ? 0 : 1600)
          } catch (e) {
            if (current) {
              setError(e.message)
              timer = setTimeout(load, 5000)
            }
          }
        }
        load()
        return () => {
          current = false
          clearTimeout(timer)
        }
      }, [run.id, run.owner, active])
      useEffect(() => {
        if (!playing) return
        if (cursor >= events.length) {
          setPlaying(false)
          return
        }
        const timer = setTimeout(() => setCursor(cursor + 1), 650)
        return () => clearTimeout(timer)
      }, [playing, cursor, events.length])
      const replay = cursor !== null
      const {
        nodes,
        roots,
        active: running,
      } = projectExecution(
        replay ? events.slice(0, cursor) : events,
        replay ? cursor < events.length : active || !loaded,
      )
      const selected =
        nodes.get(selection) ?? running.at(-1) ?? nodes.get(events[(cursor ?? events.length) - 1]?.node)
      const title = (n) =>
        n.stage === 'measure'
          ? (workLabel[n.op] ?? n.op)
          : n.stage === 'snapshot'
            ? label(n.source) + ' · 历史来源快照'
            : n.stage === 'capture'
              ? '资产画像 · ' + (n.asset || n.count)
              : ({ proofread: '独立校对', publish: '整版构建与发布', interim: '阶段构建与发布' }[n.stage] ??
                phaseLabel[n.stage] ??
                n.stage)
      const state = (n) =>
        ({
          done: '完成',
          running: '进行中',
          failed: '失败',
          refused: '已拒绝',
          repair: '需补证',
          rework: '退回修改',
          reused: '已复用',
          observed: '已观测',
          interrupted: '中断',
        })[n.state] ?? n.state
      const pick = (id) => {
        const next = new Set(fold)
        for (let n = nodes.get(id); n; n = nodes.get(n.parent)) next.delete(n.parent)
        setFold(next)
        setSelection(id)
      }
      useLayoutEffect(() => {
        const area = viewport.current
        const el = area?.querySelector('[aria-pressed=true]')
        if (!el) return
        const offset = el.getBoundingClientRect().top - area.getBoundingClientRect().top
        if (offset < 0 || offset + el.offsetHeight > area.clientHeight) area.scrollTop += offset - 32
      }, [selected?.node, selection])
      const btn = (text, onClick, disabled = false) =>
        h('button', { type: 'button', className: 'lwiki-btn', onClick, disabled }, text)
      const link = (prefix, id) => nodes.has(id) && btn(prefix + ' #' + nodes.get(id).index, () => pick(id))
      const branch = (n) =>
        h(
          'li',
          { key: n.node },
          h(
            'div',
            { className: 'lwiki-event-row' },
            n.children.length > 0 &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'lwiki-icon-btn',
                  'aria-expanded': !fold.has(n.node),
                  'aria-label': (fold.has(n.node) ? '展开' : '收起') + title(n),
                  onClick: () => {
                    const next = new Set(fold)
                    if (next.has(n.node)) next.delete(n.node)
                    else {
                      next.add(n.node)
                      setSelection(n.node)
                    }
                    setFold(next)
                  },
                },
                fold.has(n.node) ? '›' : '⌄',
              ),
            h(
              'button',
              {
                type: 'button',
                className: 'lwiki-event',
                'aria-pressed': selected === n,
                'data-state': n.state,
                onClick: () => pick(n.node),
              },
              h('small', null, '#' + n.index),
              h('span', null, title(n)),
              n.parallel && h('small', null, '并行'),
              nodes.has(n.revisit) && h('small', null, '↶ #' + nodes.get(n.revisit).index),
              h('small', null, state(n)),
            ),
          ),
          !fold.has(n.node) && n.children.length > 0 && h('ul', null, ...n.children.map(branch)),
        )
      const end = selected?.end
      const reset = (value) => {
        setSelection('')
        setFold(new Set())
        setCursor(value)
        setPlaying(value !== null)
      }
      const result = end?.release
        ? '版本 ' + end.release.slice(0, 8)
        : end?.repairs
          ? '退回 ' + end.repairs + ' 条候选'
          : end?.receipt
            ? '回执 ' + end.receipt.slice(0, 8)
            : end?.count != null
              ? end.count +
                ({ control: ' 个计划任务', discover: ' 条候选', repair: ' 条补证候选', capture: ' 个字段' }[
                  selected.stage
                ] ?? ' 项')
              : ''
      return h(
        'section',
        { className: 'lwiki-execution' },
        h(
          'div',
          { className: 'lwiki-toolbar' },
          h('strong', null, '执行树'),
          h(
            'span',
            { className: 'lwiki-meta' },
            nodes.size + ' 个节点' + (running.length ? ' · ' + running.length + ' 个进行中' : ''),
          ),
          !!selection &&
            btn('跟随最新', () => {
              setSelection('')
              setFold(new Set())
            }),
          !active &&
            loaded &&
            events.length > 0 &&
            (!replay
              ? btn('回放过程', () => reset(1))
              : h(
                  React.Fragment,
                  null,
                  btn(playing ? '暂停回放' : cursor < events.length ? '继续回放' : '重新回放', () =>
                    cursor === events.length ? reset(1) : setPlaying(!playing),
                  ),
                  !playing && btn('下一事件', () => setCursor(cursor + 1), cursor >= events.length),
                  btn('退出回放', () => reset(null)),
                )),
        ),
        error && h('p', { role: 'alert' }, error),
        !nodes.size
          ? h(
              'p',
              { className: 'lwiki-meta' },
              !loaded ? '读取执行记录…' : active ? '等待首个执行节点…' : '这次任务没有节点记录。',
            )
          : h(
              'div',
              { className: 'lwiki-event-layout' },
              h('div', { ref: viewport, className: 'lwiki-event-tree' }, h('ul', null, ...roots.map(branch))),
              selected &&
                h(
                  'div',
                  { className: 'lwiki-event-detail' },
                  h('strong', null, '#' + selected.index + ' ' + title(selected)),
                  h(
                    'span',
                    { className: 'lwiki-meta' },
                    {
                      control: run.owner === 'global' ? '全局主控' : '单源主控',
                      inventory: '采集规划',
                      discover: '探索智能体',
                      repair: '补证智能体',
                      review: '独立复核智能体',
                      audit: '整库审阅智能体',
                      compose: '写作智能体',
                      proofread: '校对智能体',
                      outline: '全局主控',
                    }[selected.stage] ?? '宿主执行器',
                  ),
                  selected.goal && h('span', null, selected.goal),
                  h('span', null, '第 ' + selected.attempt + ' 次执行 · ' + state(selected)),
                  h(
                    'span',
                    { className: 'lwiki-meta' },
                    new Date(selected.at).toLocaleTimeString() +
                      (end ? ' · ' + runDuration(Date.parse(end.at) - Date.parse(selected.at)) : ''),
                  ),
                  selected.stage === 'review' && h('span', null, '独立复核 ' + selected.count + ' 条候选'),
                  result && h('span', null, result),
                  h(
                    'div',
                    { className: 'lwiki-toolbar' },
                    link('派工', selected.parent),
                    link('回到', selected.revisit),
                    ...(selected.depends ?? [])
                      .filter((id) => id !== selected.parent && id !== selected.revisit)
                      .map((id) => link('依赖', id)),
                    ...selected.next.map((id) => link('后续', id)),
                    end?.release && btn('查看版本', () => openVersion(end.release)),
                  ),
                ),
            ),
      )
    }

    // Build both directions from verified node IDs. A display name is never a join key.
    function wikiOutline(view) {
      const topics = [],
        objects = new Map(),
        claims = new Map(),
        byClaim = new Map(),
        byPage = new Map()
      const kinds = {
        entity: '实体',
        event: '事件',
        process: '过程',
        state: '状态',
        rule: '规则',
        metric: '指标',
        enum: '枚举',
        dimension: '维度',
        mapping: '映射',
        table: '表',
        collection: '集合',
        field: '字段',
        element: '数组元素',
      }
      const catalog = view?.catalog
      const graph = catalog?.ontology
      const metadata = new Map()
      for (const a of catalog?.assets ?? []) {
        metadata.set(a.id, a)
        for (const f of [...a.fields, ...(a.structural ?? [])]) metadata.set(f.id, f)
      }
      const names = new Map()
      for (const n of graph?.nodes ?? []) {
        const obj = {
          ...n,
          label: kinds[n.kind] ?? n.kind,
          data: metadata.get(n.id),
          claims: new Map(),
          pages: new Set(),
          links: [],
          children: [],
        }
        objects.set(n.id, obj)
        if (!names.has(n.name)) names.set(n.name, [])
        names.get(n.name).push(obj)
      }
      for (const o of objects.values()) objects.get(o.parent)?.children.push(o)
      for (const page of view?.pages ?? []) {
        const facts = page.facts.filter((x) => !x.expired)
        const semantic = facts.filter((x) => x.section !== 'technical')
        const t = {
          page,
          ids: new Set(),
          lead: page.lead?.text || page.paragraphs?.[0]?.text || semantic[0]?.text,
          technical: !semantic.length && !page.inferences.length && !page.lead?.text && !page.paragraphs?.length,
        }
        for (const x of facts) {
          claims.set(x.id, x)
          if (!byClaim.has(x.id)) byClaim.set(x.id, new Set())
          byClaim.get(x.id).add(page.id)
        }
        topics.push(t)
        byPage.set(page.id, t)
      }
      const byAssertion = new Map()
      function attach(id, claim) {
        const obj = objects.get(id),
          x = claims.get(claim)
        if (!obj || !x) return
        obj.claims.set(claim, x)
        if (!byAssertion.has(claim)) byAssertion.set(claim, new Set())
        byAssertion.get(claim).add(id)
        for (const page of byClaim.get(claim)) {
          obj.pages.add(page)
          byPage.get(page).ids.add(id)
        }
      }
      for (const n of graph?.nodes ?? []) for (const id of n.claims ?? []) attach(n.id, id)
      for (const e of graph?.edges ?? []) {
        if (!['foreignKey', 'comparison'].includes(e.kind) && !claims.has(e.claim)) continue
        for (const id of new Set([e.source, e.target, ...(e.fields ?? []), ...(e.targetFields ?? [])])) {
          if (!objects.has(id)) continue
          objects.get(id).links.push(e)
          if (e.kind === 'mapping' && id !== e.source) attach(id, e.claim)
          if (e.kind === 'relation' && id === e.target) {
            // Link a mentioned target without redefining it.
            if (!byAssertion.has(e.claim)) byAssertion.set(e.claim, new Set())
            byAssertion.get(e.claim).add(id)
            for (const page of byClaim.get(e.claim)) {
              objects.get(id).pages.add(page)
              byPage.get(page).ids.add(id)
            }
          }
        }
      }
      for (const o of objects.values()) {
        const a = objects.get(o.asset)
        const duplicate = names.get(o.name).length > 1
        const definition = o.claims.values().next().value
        o.title = o.name
        if (duplicate && !a) {
          const group = names.get(o.name)
          o.title += ' · ' + (definition?.model?.attribute || o.label) + ' · ' + (group.indexOf(o) + 1)
        }
        o.search = [o.name, a?.name, o.data?.comment, o.data?.declared, definition?.model?.aliases?.join(' ')]
          .join(' ')
          .toLowerCase()
      }
      const published = (view?.overview ?? []).filter(
        (x) =>
          x.claims?.length && x.claims.every((id) => claims.has(id) && claims.get(id).section !== 'technical'),
      )
      // Display facets are views over node IDs. Never merge two lookups by
      // field spelling, or mix a filtered check with a declared constraint.
      const assets = [...objects.values()].filter((o) => o.data?.fields)
      const physical = new Map(assets.map((a) => [a.ref, a]))
      for (const a of assets) a.paths = []
      const domains = []
      for (const o of objects.values()) {
        if (!o.asset) continue
        const a = objects.get(o.asset)
        a.paths.push(o)
        const f = o.data
        const distributions = (f.checks ?? [])
          .filter((x) => x.kind === 'domain' && !x.truncated && Array.isArray(x.values))
          .sort((x, y) => Date.parse(y.at) - Date.parse(x.at))
        const identifies = (x) =>
          x.field === f.path &&
          (x.fieldRef
            ? x.fieldRef === a.ref
            : x.refs?.filter((id) => physical.get(id)?.data.fields.some((f) => f.path === x.field)).length ===
                1 && x.refs.includes(a.ref))
        const codes = [...o.claims.values()].filter(
          (x) => identifies(x) && x.value !== undefined && x.nature === 'observed',
        )
        const declared = /^(enum|set)\s*\((.*)\)$/i.exec(f.declared ?? '')
        const enumeration = [...o.claims.values()].filter(
          (x) =>
            x.section !== 'technical' &&
            (x.type === 'enum' || x.model?.role === 'enum') &&
            (x.field
              ? identifies(x)
              : x.model?.mappings?.some(
                  (m) => m.ref === a.ref && m.paths?.length === 1 && m.paths[0] === f.path,
                )),
        )
        if (!distributions.length && !declared && !codes.length && !enumeration.length) continue
        // Opaque expressions stay verbatim. Only unpack unambiguous SQL literals.
        const options =
          declared && /^\s*'(?:''|[^'\\])*'(?:\s*,\s*'(?:''|[^'\\])*')*\s*$/.test(declared[2])
            ? [...declared[2].matchAll(/'((?:''|[^'])*)'/g)].map((m) => m[1].replaceAll("''", "'"))
            : []
        o.valueDomain = { distributions, declared: declared?.[1].toUpperCase(), options, codes, enumeration }
        domains.push(o)
      }
      const ruleIndex = new Map((catalog?.rules ?? []).map((r) => [r.id, r]))
      const connections = new Map()
      for (const e of graph?.edges ?? []) {
        if (!['foreignKey', 'comparison'].includes(e.kind)) continue
        const rule = ruleIndex.get(e.rule)
        if (e.kind === 'comparison' && !rule) continue
        const ids = [e.source, e.target, ...e.fields, ...e.targetFields]
        if (!ids.every((id) => objects.has(id))) continue
        const id = JSON.stringify([e.source, e.fields, e.target, e.targetFields])
        const connection = connections.get(id) ?? {
          id,
          source: e.source,
          target: e.target,
          fields: e.fields,
          targetFields: e.targetFields,
          ids,
          checks: [],
          declarations: [],
        }
        if (rule) connection.checks.push(rule)
        else connection.declarations.push(e)
        connections.set(id, connection)
      }
      for (const c of connections.values()) {
        c.search = c.ids.map((id) => objects.get(id).search).join(' ')
        c.claims = [...new Set(c.checks.flatMap((r) => r.claims ?? []))]
          .map((id) => claims.get(id))
          .filter(Boolean)
        for (const id of new Set(c.ids)) (objects.get(id).connections ??= []).push(c)
      }
      // The same article can mention a shared object without moving it or
      // copying its definition. Only the approved chapter supplies its context.
      const root = { id: '@overview', sections: [], chapters: [] }
      const sections = new Map()
      for (const s of catalog?.hierarchy?.sections ?? []) {
        const parent = sections.get('@module/' + s.parent) ?? root
        const branch = { id: '@module/' + s.id, title: s.title, parent, sections: [], chapters: [] }
        parent.sections.push(branch)
        sections.set(branch.id, branch)
      }
      const entries = new Map((catalog?.hierarchy?.entries ?? []).map((e) => [e.page, e]))
      const remaining = new Set([...objects.values()].filter((o) => !o.parent))
      for (const t of topics) {
        const entry = entries.get(t.page.id)
        t.parent = sections.get('@module/' + entry?.parent) ?? root
        t.parent.chapters.push(t)
        t.anchors = [...(entry?.nodes ?? t.ids)]
          .map((id) => objects.get(id))
          .filter((o) => o && !o.parent)
          .sort((a, b) => Number(!!a.data) - Number(!!b.data))
        for (const o of t.anchors) {
          remaining.delete(o)
          ;(o.chapters ??= []).push(t)
        }
      }
      // Keep each reviewed paragraph intact. A paragraph that spans several
      // modules stays at their shared ancestor, with links to its chapters.
      const ancestors = (t) => {
        const rows = []
        for (let b = t.parent; b; b = b.parent) rows.unshift(b)
        return rows
      }
      const paths = new Map(topics.map((t) => [t, ancestors(t)]))
      const summaries = new Map()
      const previews = new Set()
      for (const part of published) {
        if (part.method === 'reviewed-extract') continue
        const candidates = [
          ...new Set(part.claims.flatMap((id) => [...byClaim.get(id)].map((key) => byPage.get(key)))),
        ]
        // One cross-reference in another chapter should not pull this entire
        // paragraph out of a chapter that covers all of its claims.
        const covering = candidates.filter((t) => part.claims.every((id) => byClaim.get(id).has(t.page.id)))
        const labels = covering.length ? covering : candidates
        const routes = labels.map((t) => paths.get(t))
        const branch = routes[0].filter((b, i) => routes.every((r) => r[i] === b)).at(-1)
        if (!summaries.has(branch)) summaries.set(branch, [])
        const local = labels.filter((t) => t.parent === branch)
        summaries.get(branch).push({ part, labels: local.filter((t) => !previews.has(t)) })
        for (const t of labels) if (t.parent === branch) previews.add(t)
      }
      for (const branch of [root, ...sections.values()]) {
        branch.summaries = summaries.get(branch) ?? []
        branch.previews = branch.chapters.filter((t) => !previews.has(t))
      }
      return {
        root,
        sections,
        remaining: [...remaining],
        ancestors,
        topics,
        objects,
        names,
        claims,
        byPage,
        byClaim,
        byAssertion,
        published,
        assets,
        domains,
        connections: [...connections.values()],
        facets: [
          ['@objects', '词条索引'],
          ['@dictionary', '数据字典'],
          ['@domains', '字段值域'],
          ['@relations', '表间关系'],
        ],
      }
    }

    function WikiLanding({ outline, open, prose, unfinished, branch }) {
      const go = (id, title) =>
        h('button', { type: 'button', className: 'lwiki-wikilink', key: id, onClick: () => open(id) }, title)
      const chapter = (t) => go(t.page.id, t.page.title)
      function contents(b, depth) {
        const pending = b.previews.filter((t) => t.technical)
        return h(
          'section',
          { className: 'lwk-section', key: b.id },
          depth > 0 && h(depth === 1 ? 'h3' : 'h4', { className: 'lwk-section-head' }, go(b.id, b.title)),
          ...b.summaries.map(({ part, labels }, i) =>
            h(
              'div',
              { key: i },
              !!labels.length && h('div', { className: 'lwk-context' }, ...labels.map(chapter)),
              prose(part.text, part.claims),
            ),
          ),
          ...b.previews
            .filter((t) => !t.technical)
            .map((t) =>
              h(
                'div',
                { key: t.page.id },
                h('div', { className: 'lwk-context' }, chapter(t)),
                t.lead
                  ? prose(
                      t.lead,
                      t.page.lead?.claims ??
                        t.page.paragraphs?.[0]?.claims ??
                        [t.page.facts.find((x) => !x.expired && x.section !== 'technical')?.id].filter(Boolean),
                    )
                  : null,
              ),
            ),
          !!pending.length &&
            h(
              'details',
              null,
              h('summary', null, '待核实与历史记录 · ' + pending.length),
              ...pending.map((t) => h('div', { key: t.page.id }, chapter(t))),
            ),
          ...b.sections.map((child) => contents(child, depth + 1)),
        )
      }
      return h(
        'div',
        { className: 'lwk-home' },
        unfinished && h('div', { className: 'lwk-caption' }, '阶段版本 · 部分内容待核验'),
        contents(branch, 0),
        branch === outline.root &&
          !!outline.remaining.length &&
          h(
            'section',
            { className: 'lwk-more' },
            h('strong', null, '归属待确认'),
            h(
              'div',
              { className: 'lwk-links' },
              ...outline.remaining.slice(0, 12).map((o) => go('@node/' + o.id, o.title)),
            ),
            outline.remaining.length > 12 && go('@objects', '查看完整索引'),
          ),
      )
    }

    function DomainReader({ field, openClaim }) {
      const { distributions, declared, options, codes, enumeration } = field.valueDomain
      const [selection, setSelection] = useState(0)
      const [filter, setFilter] = useState('')
      const [limit, setLimit] = useState(30)
      const observation = distributions[selection]
      const rows = (observation?.values ?? []).map(({ value: [type, value], n, bson }) => ({
        type: bson || type,
        value,
        n,
      }))
      const seen = new Set(rows.filter((v) => v.type === 'string').map((v) => v.value))
      if (declared === 'ENUM')
        for (const val of options) if (!seen.has(val)) rows.push({ value: val, type: 'string' })
      const optionsSet = new Set(options)
      const matches = rows.filter((r) => String(r.value).toLowerCase().includes(filter.toLowerCase()))
      const meanings = [...new Map([...codes, ...enumeration].map((c) => [c.id, c])).values()]
      const display = (v) => (v === '' ? '空字符串' : String(v))
      return h(
        'section',
        { className: 'lwk-domain' },
        h('h3', null, '值域与含义'),
        declared &&
          h(
            'div',
            { className: 'lwk-caption' },
            declared === 'SET' ? '声明成员 · 可组合' : '声明选项',
            ' · ',
            options.length ? options.map(display).join('、') : field.data.declared,
          ),
        field.data.comment && h('p', null, field.data.comment),
        distributions.length > 1 &&
          h(
            'select',
            {
              className: 'lwiki-input',
              'aria-label': '切换观测时间',
              value: selection,
              onChange: (e) => {
                setSelection(Number(e.target.value))
                setFilter('')
                setLimit(30)
              },
            },
            ...distributions.map((x, i) =>
              h('option', { key: x.ref, value: i }, new Date(x.at).toLocaleString()),
            ),
          ),
        observation
          ? h(
              'div',
              { className: 'lwk-caption' },
              new Date(observation.at).toLocaleString(),
              ' · ',
              observation.values.length,
              ' 种观测值 · 总体 ',
              observation.rows,
              ' 条。占比按本次总体计算。',
            )
          : h('div', { className: 'lwk-caption' }, '没有可展示的完整取值分布。'),
        rows.length > 12 &&
          h('input', {
            className: 'lwiki-input',
            type: 'search',
            placeholder: '筛选取值',
            value: filter,
            onChange: (e) => setFilter(e.target.value),
          }),
        rows.length > 0 &&
          h(
            'div',
            { className: 'lwk-dist' },
            h(
              'div',
              { className: 'lwk-dist-row lwk-cap' },
              h('span', null, '取值'),
              h('span', null, '出现次数'),
              h('span', null, '占比'),
            ),
            ...matches.slice(0, limit).map(({ value, n, type }, i) => {
              const ratio = observation?.rows > 0 && n != null ? n / observation.rows : null
              const status =
                n == null
                  ? observation
                    ? '本次未见'
                    : '仅声明'
                  : declared === 'ENUM' && options.length && !optionsSet.has(value)
                    ? '声明外取值'
                    : ''
              return h(
                'div',
                { className: 'lwk-dist-row', key: i },
                h(
                  'div',
                  null,
                  h('code', null, display(value)),
                  h(
                    'small',
                    null,
                    [{ string: '文本', number: '数值', boolean: '布尔值' }[type] ?? type, status]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                ),
                h('span', null, n?.toLocaleString() ?? '—'),
                h(
                  'div',
                  null,
                  ratio == null
                    ? '—'
                    : (ratio * 100).toLocaleString(undefined, { maximumFractionDigits: 2 }) + '%',
                  ratio != null &&
                    h('div', { className: 'lwk-bar' }, h('i', { style: { width: ratio * 100 + '%' } })),
                ),
              )
            }),
            !matches.length && h('small', null, '没有匹配的取值'),
            matches.length > limit &&
              h(
                'button',
                { className: 'lwiki-chip', type: 'button', onClick: () => setLimit((n) => n + 30) },
                '显示更多取值',
              ),
          ),
        meanings.length > 0 && h('div', null, h('h3', null, '相关解释'), openClaim(meanings)),
        !meanings.length && !field.data.comment && h('small', null, '目前没有已确认的取值含义。'),
      )
    }

    function JoinReader({ connection: c, objects, link, usage, openClaim, label, expanded }) {
      const left = objects.get(c.source),
        right = objects.get(c.target)
      const endpoint = (o, fields) =>
        h(
          'div',
          { className: 'lwk-end' },
          link(o),
          h('div', null, ...fields.flatMap((f, i) => [i ? ' + ' : '', link(objects.get(f))])),
        )
      const labels = [
        c.declarations.length && '声明外键',
        c.checks.length && '键匹配观测',
        c.claims.some((x) => x.target) && '已审业务关系',
      ].filter(Boolean)
      return h(
        'section',
        { className: 'lwk-join' },
        h(
          'div',
          { className: 'lwk-caption' },
          labels.join(' · '),
          left.data.owner !== right.data.owner &&
            ' · ' + label(left.data.owner) + ' → ' + label(right.data.owner),
        ),
        h(
          'div',
          { className: 'lwk-pair' },
          endpoint(left, c.fields),
          h('span', null, '→'),
          endpoint(right, c.targetFields),
        ),
        c.fields.length > 1 && h('small', null, '复合键按位置配对，需同时满足全部字段。'),
        ...c.declarations.map((e) => {
          const fk = left.data.foreignKeys?.[e.ordinal]
          const text = [fk?.onUpdate && '更新 ' + fk.onUpdate, fk?.onDelete && '删除 ' + fk.onDelete].filter(
            Boolean,
          )
          return text.length ? h('div', { className: 'lwk-caption', key: e.ordinal }, text.join(' · ')) : null
        }),
        ...c.checks.map((r) => {
          const l = r.sides.left,
            b = r.sides.right
          const multiplicity = !r.stats.i
            ? '无匹配键'
            : (b.expanded ? '多' : '一') + ' 对 ' + (l.expanded ? '多' : '一')
          const repeated = [l.expanded && left.name, b.expanded && right.name].filter(Boolean)
          return h(
            'div',
            { key: r.id, className: 'lwk-observation' },
            h(
              'div',
              { className: 'lwk-caption' },
              r.conditionLabel || r.scope,
              ' · ',
              new Date(r.at).toLocaleString(),
            ),
            h(
              'div',
              null,
              h('strong', null, multiplicity),
              ' · 匹配 ',
              r.stats.i,
              ' 个不同键 · 内连接 ',
              r.stats.joinRows,
              ' 行',
            ),
            !!repeated.length &&
              h(
                'div',
                { className: 'lwk-warning' },
                '连接会重复展开 ',
                repeated.join('、'),
                ' 的记录，直接汇总可能重复计数。',
              ),
            !!(l.unmatchedKeys || b.unmatchedKeys) &&
              h('div', null, '未匹配键 · 左侧 ', l.unmatchedKeys, '，右侧 ', b.unmatchedKeys),
            h(
              'details',
              { open: expanded && c.checks.length === 1 },
              h('summary', null, '匹配范围、可用场景与限制'),
              usage(r),
            ),
          )
        }),
        !c.checks.length && h('small', null, '仅有结构声明，实际匹配范围及连接放大情况待核验。'),
        !!openClaim &&
          c.claims.some((x) => x.section !== 'technical') &&
          h(
            'details',
            null,
            h('summary', null, '相关业务结论'),
            openClaim(c.claims.filter((x) => x.section !== 'technical')),
          ),
      )
    }

    function TraceList({ trace, read }) {
      const [needle, setNeedle] = useState('')
      const [limit, setLimit] = useState(40)
      const rows = trace.rows.filter((r) =>
        (r.title + ' ' + r.info).toLowerCase().includes(needle.trim().toLowerCase()),
      )
      return h(
        'div',
        { className: 'lwk-history' },
        h('strong', null, trace.heading),
        trace.excerpt && h('blockquote', null, trace.excerpt),
        trace.rows.length > 8 &&
          h('input', {
            className: 'lwiki-input',
            type: 'search',
            placeholder: '查找结论或来源',
            value: needle,
            onChange: (e) => {
              setNeedle(e.target.value)
              setLimit(40)
            },
          }),
        trace.error && h('p', { role: 'alert' }, trace.error),
        !rows.length && h('p', null, '没有可展示的记录'),
        ...rows
          .slice(0, limit)
          .map((r, i) =>
            h(
              'button',
              { key: i, type: 'button', disabled: !!trace.busy, className: 'lwk-record', onClick: () => read(r) },
              h(
                'small',
                null,
                trace.busy === r.id ? '正在读取…' : r.op === 'explain' ? '知识结论' : '来源记录',
                ' · ',
                r.info,
              ),
              h('span', null, r.title),
            ),
          ),
        rows.length > limit &&
          h(
            'button',
            { type: 'button', className: 'lwiki-chip', onClick: () => setLimit((n) => n + 40) },
            '显示更多',
          ),
      )
    }

    function OntologyPage({
      outline,
      node,
      open,
      renderClaim,
      prose,
      section,
      usage,
      tab,
      switchTab,
      label,
      predicateLabel,
      issues = [],
      origin,
    }) {
      const [filter, setFilter] = useState('')
      const [limit, setLimit] = useState(40)
      const { objects, byPage, claims } = outline
      const group = (heading, rows) =>
        rows.length ? h('section', { key: heading }, h('h3', null, heading), ...rows) : null
      const link = (o, title) =>
        o &&
        h(
          'button',
          { key: o.id, type: 'button', className: 'lwiki-wikilink', onClick: () => open('@node/' + o.id) },
          title || o.title,
        )
      const hint = (...parts) => h('div', { className: 'lwk-caption' }, parts.filter(Boolean).join(' · '))
      const refs = (list) => h('div', { className: 'lwk-links' }, ...list)
      const distinct = (ids) => [...new Set(ids)].map((id) => objects.get(id)).filter(Boolean)
      const input = h('input', {
        className: 'lwiki-input',
        type: 'search',
        value: filter,
        placeholder: node
          ? '查找下级字段与路径'
          : section === '@relations'
            ? '按关联表或字段查找'
            : section === '@domains'
              ? '按值域字段、注释或表名查找'
              : '查找对象、表、字段或注释',
        onChange: (e) => {
          setLimit(40)
          setFilter(e.target.value)
        },
      })
      const needle = filter.trim().toLowerCase()
      const meta = (o) => o.data?.declared || Object.keys(o.data?.types ?? {}).join(' / ')
      const summary = (o) =>
        o.data?.comment || [...o.claims.values()].find((x) => x.section !== 'technical')?.text
      const row = (o) =>
        h(
          'button',
          { key: o.id, type: 'button', className: 'lwk-row', onClick: () => open('@node/' + o.id) },
          h('span', null, o.title),
          h(
            'small',
            null,
            [
              !node && objects.get(o.asset)?.name,
              node?.primaryKey?.includes(o.id) && '主键 ' + (node.primaryKey.indexOf(o.id) + 1),
              meta(o),
              o.data?.comment || (!o.data && summary(o)) || (o.data?.fields && o.data.fields.length + ' 个字段'),
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        )
      function list(rows) {
        if (!rows.length) return hint('没有匹配的对象')
        const groups = new Map()
        for (const o of rows.slice(0, limit)) {
          if (!groups.has(o.label)) groups.set(o.label, [])
          groups.get(o.label).push(row(o))
        }
        return h(
          'div',
          null,
          ...[...groups].map(([key, items]) => group(key, items)),
          rows.length > limit &&
            h(
              'button',
              { className: 'lwiki-chip', type: 'button', onClick: () => setLimit((n) => n + 40) },
              '继续查看 · 余 ' + (rows.length - limit),
            ),
        )
      }
      const typeOf = (o) => o.valueDomain?.declared || meta(o) || '—'
      const columnRow = (o, includeAsset = false) => {
        const a = objects.get(o.asset),
          pk = a.primaryKey?.indexOf(o.id) ?? -1
        const tags = [
          pk >= 0 && '主键' + (a.primaryKey.length > 1 ? ' ' + (pk + 1) : ''),
          o.links.some((e) => e.kind === 'foreignKey' && e.fields.includes(o.id)) && '外键',
          o.valueDomain && '值域',
          o.structural && '仅结构',
        ].filter(Boolean)
        return h(
          'button',
          { type: 'button', key: o.id, className: 'lwk-row lwk-col', onClick: () => open('@node/' + o.id) },
          h(
            'span',
            null,
            o.name,
            includeAsset && h('small', null, a.name),
            tags.length > 0 && h('small', { className: 'lwk-tag' }, tags.join(' · ')),
          ),
          h(
            'span',
            null,
            typeOf(o),
            o.data.nullable != null && h('small', null, o.data.nullable ? '可空' : '非空'),
          ),
          h('span', null, o.data.comment || o.data.limitation || '—'),
        )
      }
      const paged = (rows, render) =>
        h(
          'div',
          null,
          ...rows.slice(0, limit).map(render),
          rows.length > limit &&
            h(
              'button',
              { type: 'button', className: 'lwiki-chip', onClick: () => setLimit((n) => n + 40) },
              '继续查看 · 余 ' + (rows.length - limit),
            ),
          !rows.length && hint(needle ? '没有匹配的条目' : '当前范围暂无可展示的记录'),
        )
      const columns = (rows, includeAsset) =>
        h(
          'div',
          { className: 'lwk-columns' },
          h(
            'div',
            { className: 'lwk-col lwk-cap' },
            h('span', null, '字段与路径'),
            h('span', null, '类型'),
            h('span', null, '含义或注释'),
          ),
          paged(rows, (o) => columnRow(o, includeAsset)),
        )
      const values = (rows) =>
        paged(rows, (o) => {
          const d = o.valueDomain,
            latest = d.distributions[0]
          return h(
            'button',
            { key: o.id, type: 'button', className: 'lwk-row', onClick: () => open('@node/' + o.id) },
            h('span', null, o.name, h('small', null, objects.get(o.asset).name)),
            h(
              'span',
              null,
              o.data.comment || typeOf(o),
              h(
                'small',
                null,
                [
                  d.options.length && d.options.length + ' 个声明选项',
                  latest ? '观测 ' + latest.values.length + ' 种取值' : '暂无完整分布',
                ]
                  .filter(Boolean)
                  .join(' · '),
              ),
            ),
          )
        })
      const joins = (rows, expanded = false) =>
        paged(rows, (c) =>
          h(JoinReader, {
            key: c.id,
            connection: c,
            objects,
            link,
            openClaim: renderClaim,
            usage,
            label,
            expanded,
          }),
        )
      const matches = (o) => o.search.includes(needle)
      const shortcuts = h(
        'div',
        { className: 'lwk-tabs' },
        ...outline.facets.map(([id, title]) =>
          h(
            'button',
            { type: 'button', key: id, 'aria-pressed': section === id, onClick: () => open(id) },
            title,
          ),
        ),
      )
      if (!node) {
        const rows = [...objects.values()]
          .filter((o) => (needle ? matches(o) : !o.parent))
          .sort((a, b) => Number(!!a.data) - Number(!!b.data))
        return h(
          'div',
          { className: 'lwk-home' },
          shortcuts,
          input,
          section === '@dictionary'
            ? needle
              ? columns(
                  outline.assets.flatMap((a) => a.paths.filter(matches)),
                  true,
                )
              : paged(outline.assets, (a) =>
                  h(
                    'button',
                    { key: a.id, className: 'lwk-row', type: 'button', onClick: () => open('@node/' + a.id) },
                    h('span', null, a.name, h('small', null, label(a.data.owner), ' · ', a.label)),
                    h(
                      'span',
                      null,
                      a.data.comment || a.data.sourceType,
                      h(
                        'small',
                        null,
                        [
                          a.paths.length + ' 个字段与路径',
                          a.primaryKey?.length ? '主键 ' + a.data.primaryKey.join(' + ') : '',
                          a.connections?.length && a.connections.length + ' 条关系',
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      ),
                    ),
                  ),
                )
            : section === '@domains'
              ? values(outline.domains.filter(matches))
              : section === '@relations'
                ? joins(outline.connections.filter(matches))
                : list(rows),
        )
      }
      const asset = objects.get(node.asset) ?? (node.data ? node : null)
      const field = node.asset ? node.data : null
      const a = asset?.data
      const path = []
      for (let p = objects.get(node.parent); p; p = objects.get(p.parent)) path.unshift(link(p))
      const all = [...node.claims.values()]
      const semantic = all.filter((x) => x.section !== 'technical')
      const domain = !a && semantic.find((x) => x.definesObject)?.model?.domain
      const themes = [...node.pages].map((id) => byPage.get(id)).filter(Boolean)
      const shown = new Set(
        !a && origin
          ? origin.page.facts.filter((x) => x.section !== 'technical' && !x.definesObject).map((x) => x.id)
          : [],
      )
      const mentioned = new Set(shown)
      const paragraphs = []
      for (const { page } of themes) {
        for (const part of [page.lead, ...(page.paragraphs ?? [])].filter(Boolean)) {
          if (
            !part.claims?.length ||
            !part.claims.every((id) => node.claims.has(id)) ||
            part.claims.some((id) => shown.has(id)) ||
            part.claims.every((id) => mentioned.has(id))
          )
            continue
          paragraphs.push(h('div', { key: page.id + paragraphs.length }, prose(part.text, part.claims, '依据')))
          for (const id of part.claims) mentioned.add(id)
        }
      }
      const extra = semantic.filter((x) => !mentioned.has(x.id))
      const mappings = node.links.filter((x) => x.kind === 'mapping')
      const zones = new Map()
      for (const e of mappings) {
        if (!zones.has(e.target)) zones.set(e.target, new Set())
        for (const f of e.fields) zones.get(e.target).add(f)
      }
      const reverse = a ? distinct(mappings.map((e) => e.source)) : []
      const related = node.links
        .filter((e) => e.kind === 'relation')
        .map((e) => {
          const x = claims.get(e.claim)
          return h(
            'div',
            { key: e.claim },
            refs([
              link(objects.get(e.source)),
              x.relationLabel || predicateLabel[e.predicate] || e.predicate,
              '→',
              link(objects.get(e.target)),
            ]),
            hint(x.scope, x.exceptions),
          )
        })
      const descendants = needle
        ? [...objects.values()].filter((o) => o.asset === node.id && o.search.includes(needle))
        : node.children
      const gaps = issues.filter((x) =>
        x.claim
          ? node.claims.has(x.claim)
          : a && x.ref === a.ref && (!field || (!node.structural && x.fields?.includes(field.path))),
      )
      const isTable = !!a && !field
      const tabs = [
        ['fields', '字段字典'],
        ['domains', '值域'],
        ['links', '关联关系'],
        ['schema', '结构约束'],
        ['meaning', '业务解读'],
      ]
      const active = isTable ? tab || 'fields' : 'meaning'
      const pop = field?.population
      const details =
        a &&
        h(
          'section',
          null,
          h('h3', null, field ? '字段定义与观测' : '结构与约束'),
          hint(label(a.owner), a.sourceType, a.at && new Date(a.at).toLocaleString()),
          field
            ? h(
                'div',
                null,
                h('code', null, typeOf(node)),
                field.definition?.generated && hint('生成表达式 ' + field.definition.generated),
                field.definition?.extra && hint(field.definition.extra),
                field.bsonTypes && hint(...Object.entries(field.bsonTypes).map(([k, v]) => k + ' ' + v)),
                field.checks
                  ?.filter((c) => c.kind === 'presence' && c.distinct != null)
                  .map((c) =>
                    h('small', { key: c.ref }, '不同值 ' + c.distinct + ' · ' + new Date(c.at).toLocaleString()),
                  ),
                hint(
                  field.nullable == null ? '' : field.nullable ? '允许空值' : '非空约束',
                  field.collation,
                  field.defaultValue != null && '默认值 ' + field.defaultValue,
                  field.limitation,
                ),
                pop &&
                  hint(
                    ...[
                      ['eligible', '父级范围'],
                      ['nonNull', '非空'],
                      ['nulls', '显式空值'],
                      ...(a.sourceType === 'mongodb' ? [['missing', '缺失']] : []),
                    ].map(([k, t]) => pop[k] != null && t + ' ' + pop[k]),
                  ),
                field.arrays > 0 &&
                  hint(
                    '数组 ' + field.arrays,
                    '空数组 ' + field.emptyArrays,
                    '元素 ' + field.elements,
                    field.maxLength != null && '长度 ' + field.minLength + '–' + field.maxLength,
                  ),
              )
            : h(
                'div',
                null,
                a.primaryKey?.length > 0 && h('div', null, '主键 ', h('code', null, a.primaryKey.join(' + '))),
                ...(a.indexes ?? []).map((x, i) =>
                  h(
                    'div',
                    { key: 'idx' + i },
                    (x.unique ? '唯一索引 ' : '索引 ') + x.name + ' (' + x.columns.join(', ') + ')',
                  ),
                ),
                ...(a.foreignKeys ?? [])
                  .filter(
                    (_, i) =>
                      !node.links.some((e) => e.kind === 'foreignKey' && e.source === node.id && e.ordinal === i),
                  )
                  .map((x, i) =>
                    h(
                      'div',
                      { key: 'fk' + i },
                      '外键 ' + x.columns.join(', ') + ' → ' + x.refTable + ' (' + x.refColumns.join(', ') + ')',
                    ),
                  ),
              ),
        )
      return h(
        'div',
        { className: 'lwk-home' },
        refs([node.label, ...path]),
        node.data?.comment && !node.valueDomain && h('p', null, node.data.comment),
        domain &&
          hint(
            domain.grain,
            domain.identity,
            domain.keys?.length && '标识 ' + domain.keys.join(' + '),
            domain.lifecycle,
          ),
        !semantic.length && a && hint('暂无直接对应的已审业务解释。'),
        !!reverse.length && refs(['对应对象', ...reverse.map((o) => link(o))]),
        isTable &&
          h(
            'div',
            { className: 'lwk-tabs' },
            ...tabs.map(([id, name]) =>
              h(
                'button',
                {
                  key: id,
                  type: 'button',
                  'aria-pressed': id === active,
                  onClick: () => {
                    switchTab(id)
                    setFilter('')
                    setLimit(40)
                  },
                },
                name,
              ),
            ),
          ),
        active === 'fields' && h('section', null, input, columns(descendants, false)),
        active === 'links' && joins(node.connections ?? [], true),
        active === 'domains' && values(node.paths.filter((o) => o.valueDomain)),
        active === 'schema' && details,
        !!node.valueDomain && h(DomainReader, { field: node, openClaim: renderClaim }),
        field && details,
        !a && paragraphs,
        !a && extra.length > 0 && renderClaim(extra),
        active === 'meaning' &&
          a &&
          paragraphs.length > 0 &&
          h(
            'section',
            null,
            h('h3', null, '相关业务解读'),
            paragraphs[0],
            paragraphs.length > 1 &&
              h(
                'details',
                null,
                h('summary', null, '更多解读 · ' + (paragraphs.length - 1)),
                ...paragraphs.slice(1),
              ),
          ),
        active === 'meaning' &&
          a &&
          extra.length > 0 &&
          h('details', null, h('summary', null, '涉及的结论与适用条件 · ' + extra.length), renderClaim(extra)),
        group('对象关系', related),
        !a &&
          group(
            '物理映射',
            [...zones].map(([id, ids]) =>
              h(
                'div',
                { key: id, className: 'lwk-map' },
                link(objects.get(id)),
                refs(distinct(ids).map((o) => link(o))),
              ),
            ),
          ),
        !!field &&
          !!node.children.length &&
          h('section', null, h('h3', null, '下级路径'), columns(descendants, false)),
        !!field &&
          !!node.connections?.length &&
          h('section', null, h('h3', null, '关联关系'), joins(node.connections)),
        !!gaps.length &&
          h(
            'details',
            null,
            h('summary', null, '认知边界与待核实事项 · ' + gaps.length),
            ...gaps.map((x, i) =>
              h(
                'p',
                { key: i },
                x.reason,
                x.fields?.length ? ' · ' + x.fields.join('、') : '',
                x.reopen && ' · ' + x.reopen,
              ),
            ),
          ),
        group(
          origin && !a ? '其他相关章节' : '所在章节',
          themes
            .filter((t) => t !== origin || !!a)
            .map((t) =>
              h(
                'div',
                { key: t.page.id },
                h(
                  'button',
                  { className: 'lwiki-wikilink', type: 'button', onClick: () => open(t.page.id) },
                  t.page.title,
                ),
              ),
            ),
        ),
      )
    }

    // Link only mentions resolved within the paragraph's own reviewed sources.
    // Ambiguous spellings stay plain text; exact choices remain in the references.
    function wikiMentions(text, ids, outline, open) {
      const names = new Map()
      for (const id of new Set(ids.flatMap((c) => [...(outline.byAssertion.get(c) ?? [])]))) {
        const o = outline.objects.get(id)
        for (const name of [o.name, o.asset && outline.objects.get(o.asset).name + '.' + o.name]) {
          if (!name || name.length < 2 || /[\[\]*\n`]/.test(name)) continue
          if (!names.has(name)) names.set(name, id)
          else if (names.get(name) !== id) names.set(name, null)
        }
      }
      const protectedText = [...text.matchAll(/`[^`]+`|\*\*[^*]+\*\*|\[\[[^\]]+\]\]/g)]
      const matches = []
      for (const [name, id] of names) {
        if (!id) continue
        const i = text.indexOf(name)
        if (i < 0 || protectedText.some((m) => i < m.index + m[0].length && i + name.length > m.index)) continue
        if (/^\w/.test(name) && /[\w.]/.test(text[i - 1] ?? '')) continue
        if (/\w$/.test(name) && /[\w.]/.test(text[i + name.length] ?? '')) continue
        matches.push({ i, name })
      }
      let at = 0
      const out = []
      for (const { i, name } of matches.sort((a, b) => a.i - b.i || b.name.length - a.name.length)) {
        if (i < at) continue
        out.push(text.slice(at, i), '[[' + name + ']]')
        at = i + name.length
      }
      return renderMarkdown(out.join('') + text.slice(at), (name) => {
        if (names.get(name)) open('@node/' + names.get(name))
      })
    }

    function receiptSummary(d) {
      const fmt = (n) => n?.toLocaleString() ?? '—'
      if (d.i != null) return '交集 ' + fmt(d.i) + ' 个不同键 · 内连接 ' + fmt(d.joinRows) + ' 行'
      const parts = []
      if (d.eligible != null || d.checked != null) parts.push('可比 ' + fmt(d.eligible ?? d.checked))
      else if (d.selected != null) parts.push('选中 ' + fmt(d.selected))
      for (const [k, v] of Object.entries({
        distinct: '不同值',
        nonNull: '非空',
        duplicates: '多余行',
        missing: '缺失',
        violations: '不符',
        groupsWithViolations: '涉及组数',
        unknown: '未知',
        filtered: '已过滤',
        elements: '元素',
        emptyArrays: '空数组',
      }))
        if (
          !(k === 'violations' && d.terminal === 'describe') &&
          d[k] != null &&
          (d[k] || !['filtered', 'unknown', 'missing', 'emptyArrays'].includes(k))
        )
          parts.push(v + ' ' + fmt(d[k]))
      return parts.join(' · ') || (d.rows != null ? '总量 ' + fmt(d.rows) : '查看测量明细')
    }
    function KnowledgeHome({ ctx, SessionProvider, renderSlot }) {
      const [catalogue, setCatalogue] = useState([])
      const [summaries, setSummaries] = useState({})
      const [sources, setSources] = useState([])
      const [kb, setKb] = useState('')
      const [pane, setPane] = useState('wiki')
      const [pickedRun, setPickedRun] = useState('')
      const [owner, setOwner] = useState('global')
      const [version, setVersion] = useState('')
      const [status, setStatus] = useState(null)
      const [view, setView] = useState(null)
      const [details, setDetails] = useState(null)
      const [drawer, setDrawer] = useState(null)
      const [notice, setNotice] = useState('')
      const [error, setError] = useState('')
      const [query, setQuery] = useState('')
      const [packing, setPacking] = useState(false)
      const [hits, setHits] = useState(null)
      const [name, setName] = useState('')
      const [choice, setChoice] = useState('')
      const [tables, setTables] = useState([])
      const [tablesBusy, setTablesBusy] = useState(false)
      const [input, setInput] = useState({})
      const budgetFields = {
        minutes: ['耗时上限（分钟）', 120, 480],
        reads: ['读取次数', 2000, 2000],
        actions: ['探索调用', 600, 2000],
        calls: ['探索与复核会话', 300, 2000],
        writing: ['写作与校对会话', 128, 1000],
        scanRows: ['流式扫描总行数', 5000000, 20000000],
        scanMiB: ['单源单次分析 / 全局累计扫描（MiB）', 256, 1024],
        rows: ['复杂比较单端行数', 100000, 100000],
      }
      const initialBudget = Object.fromEntries(Object.entries(budgetFields).map(([k, v]) => [k, v[1]]))
      const [draft, setDraft] = useState(null)
      const [section, setSection] = useState('info')
      const [target, setTarget] = useState('')
      const [saving, setSaving] = useState(false)

      const [confirm, setConfirm] = useState(null)
      const [creating, setCreating] = useState(false)
      const [binding, setBinding] = useState(false)
      const [menuId, setMenuId] = useState(null)
      const [topic, setTopic] = useState('')
      const [pendingEntity, setPendingEntity] = useState('')
      const [trail, setTrail] = useState([])
      const [showPast, setShowPast] = useState(false)
      const [showInferences, setShowInferences] = useState(false)
      const [directory, setDirectory] = useState('auto')
      const [viaPage, setViaPage] = useState('')
      const [folds, setFolds] = useState({})
      const [objectTab, setObjectTab] = useState('fields')
      const [navLimit, setNavLimit] = useState(60)
      const [quality, setQuality] = useState('')
      const [newVersion, setNewVersion] = useState('')
      const [limit, setLimit] = useState(40)
      const drawerSeq = useRef(0),
        articleRef = useRef(null),
        returnTo = useRef(null)
      const [leadEntries, setLeadEntries] = useState([])
      const [activityOpen, setActivityOpen] = useState(false)
      const [unfoldLeads, setUnfoldLeads] = useState(false)
      const [leadView, setLeadView] = useState(null)
      const [leadTab, setLeadTab] = useState('chat')
      const [asideView, setAsideView] = useState(null)
      const [hoverCard, setHoverCard] = useState(null)
      const activityRef = useRef(null)
      const hoverRef = useRef(null)
      const cardRef = useRef(null)
      const leadHold = useRef(null)
      const asideHold = useRef(null)
      const dict = (key) =>
        ({
          close: '关闭',
          cancel: '取消',
          stop: '停止',
          more: '更多',
          connectFailed: '不可用',
          connectOk: '可用',
          connectUnknown: '未检测',
          taskCompile: '正在编译',
          taskCollect: '正在构建',
          sources: '数据源',
          materials: '主题',
          defaultMark: '默认',
          noDesc: '点开查看',
          activity: '活动',
          activityEmpty: '当前没有正在执行的采集或编译',
          backgroundTask: '后台任务',
          leads: '子智能体',
          leadsDone: '{done}/{total} 已完成',
          leadsMore: '展开其余 {count} 个',
          leadsLess: '收起',
          leadRunning: '执行中',
          leadDone: '已完成',
          leadOwner: '负责人',
          leadContinuable: '可继续',
          openAside: '在侧栏打开',
          subagentChat: '子智能体对话',
          viewChat: '对话',
          viewTrajectory: '轨迹',
          sessionHierarchy: '会话层级',
          unitHour: '时',
          unitMinute: '分',
          unitSecond: '秒',
        })[key] ?? key
      const { overlay, drawer: sideDrawer } = createOverlays({ canClose: () => !confirm, t: dict })
      const collectView = createCollectView(dict)
      const statusChip = (label, tone) =>
        h(
          'span',
          { className: 'lwiki-ds-status', 'data-tone': tone || undefined },
          h('span', { className: 'lwiki-ds-dot', 'aria-hidden': 'true' }),
          h('span', null, label),
        )
      const cards = createCards({
        t: dict,
        collectView,
        statusChip,
        onCancelTask: (task) => cancelTask(task),
      })
      const closeDrawer = () => {
        drawerSeq.current++
        setDrawer(null)
        returnTo.current?.focus?.({ preventScroll: true })
      }
      const showDetail = async (op, args) => {
        const seq = ++drawerSeq.current
        returnTo.current = document.activeElement
        const data = await command(op, args)
        if (seq === drawerSeq.current) setDrawer({ op, ...data })
      }
      useEffect(() => {
        const escape = (e) => {
          if (e.key !== 'Escape') return
          if (confirm) setConfirm(null)
          else if (binding) closeBind()
          else if (creating) { if (!saving) closeCreate() }
          else if (drawer?.parent) setDrawer(drawer.parent)
          else if (drawer) closeDrawer()
          else if (activityOpen) setActivityOpen(false)
          else if (asideView) closeAside()
          else if (leadView) closeLead()
          else if (directory==='open') setDirectory('auto')
          else if (pane==='coverage' && owner==='global') openPane('wiki')
          else if (pane==='wiki' && trail.length) goBack()
          else if (menuId) setMenuId(null)
          else if (owner !== 'global') leaveDetail()
          else if (kb) leaveLibrary()
        }
        window.addEventListener('keydown', escape)
        return () => window.removeEventListener('keydown', escape)
      }, [drawer, confirm, creating, saving, binding, trail, owner, topic, directory, pane, menuId, kb, activityOpen, asideView, leadView])
      const [refresh, setRefresh] = useState(0)
      const trigger = () => setRefresh((v) => v + 1)
      const command = (op, params = {}) => call(ctx, '/wiki ' + JSON.stringify({ op, kb, owner, ...params }))
      const act = async (fn) => {
        setError('')
        setNotice('')
        try {
          await fn()
          trigger()
        } catch (e) {
          setError(e.message)
        }
      }
      const button = (label, onClick, primary = false, disabled = false) =>
        h(
          'button',
          {
            type: 'button',
            disabled,
            className: primary ? 'lwiki-btn lwiki-btn-primary' : 'lwiki-btn',
            onClick: async () => {
              setError('')
              try {
                await onClick()
              } catch (e) {
                setError(e.message)
              }
            },
          },
          label,
        )
      const changeOwner = (value) => {
        closeDrawer()
        setTopic('')
        setViaPage('')
        setFolds({})
        setObjectTab('fields')
        setDirectory('auto')
        setTrail([])
        setNewVersion('')
        setShowPast(false)
        setQuality('')
        setLimit(40)
        setOwner(value)
        setVersion('')
        setDrawer(null)
        setDetails(null)
        setQuery('')
        setHits(null)
        setView(null)
        setConfirm(null)
      }
      const enterBase = async (id) => {
        await command('setFocus', { id })
        setCreating(false)
        closeBind()
        setMenuId(null)
        setKb(id)
        setPane('wiki')
        setPickedRun('')
        changeOwner('global')
        setStatus(null)
        setChoice('')
        setInput({})
        publishBases()
      }
      const leaveLibrary = () => {
        closeDrawer()
        closeLead()
        closeAside()
        setActivityOpen(false)
        setMenuId(null)
        setCreating(false)
        closeBind()
        setPane('wiki')
        setPickedRun('')
        setKb('')
        setStatus(null)
        setView(null)
        setDetails(null)
        changeOwner('global')
        trigger()
      }
      const leaveDetail = () => {
        closeDrawer()
        setMenuId(null)
        setPickedRun('')
        changeOwner('global')
        setPane('sources')
      }
      const openDetail = (value) => {
        setMenuId(null)
        setPickedRun('')
        changeOwner(value)
        setPane('wiki')
      }
      const openPane = (next) => {
        closeDrawer()
        setMenuId(null)
        setPickedRun('')
        if (next==='sources') changeOwner('global')
        setDirectory('auto')
        setNotice('')
        setPane(next)
      }
      useEffect(() => {
        let current = true
        let timer
        Promise.all([
          command('bases'),
          call(ctx, '/datasource {"op":"list"}').catch(() => ({ datasources: [] })),
        ])
          .then(async ([bases, ds]) => {
            if (!current) return
            setCatalogue(bases.bases)
            setSources(ds.datasources.filter((x) => !x.ownerBaseId && ['mysql', 'mongodb'].includes(x.type)))
            if (kb) return
            const rows = await Promise.all(
              bases.bases.map(async (base) => {
                try {
                  const data = await call(
                    ctx,
                    '/wiki ' + JSON.stringify({ op: 'status', kb: base.id, owner: 'global', limit: 20 }),
                  )
                  return [base.id, data]
                } catch {
                  return [base.id, null]
                }
              }),
            )
            if (current) setSummaries(Object.fromEntries(rows))
          })
          .catch((e) => current && setError(e.message))
          .finally(() => {
            if (current && !kb) timer = setTimeout(() => current && trigger(), 12000)
          })
        return () => {
          current = false
          clearTimeout(timer)
        }
      }, [refresh, kb])
      useEffect(() => {
        if (!kb) return
        let current = true,
          timer,
          expiry,
          loaded = false,
          permissions,
          heads,
          displayed
        drawerSeq.current++
        const load = async () => {
          try {
            const data = await command('status', { limit, includeRun:pane==='runs'?pickedRun:undefined })
            if (!current) return
            const signature = JSON.stringify(data.bindings.map((b) => [b.id, b.rev, b.available]))
            const related = data.compiledSources ?? []
            const active = JSON.stringify(
              owner === 'global' || related.includes(owner)
                ? [data.heads.global, ...related.map((id) => [id, data.heads[id]])]
                : [data.heads.global, data.heads[owner]],
            )
            const changed = loaded && (permissions !== signature || active !== heads)
            const head = data.heads[owner]
            const reading = pane === 'wiki' || pane === 'coverage'
            if (changed) {
              closeDrawer()
              setDetails(null)
              if (reading && !version && displayed && head !== displayed && permissions === signature) {
                setNewVersion(head)
                setVersion(displayed)
                setView(null)
                setStatus(data)
                return
              }
              setView(null)
            }
            setStatus(data)
            running.current = data.busy
            if (reading && (!loaded || changed)) {
              const v = await command('view', {
                version: version || undefined,
                expectedVersion: version ? undefined : head,
                inferences: showInferences,
              })
              if (!current) return
              const d =
                pane === 'coverage' && v.version ? await command('inspect', { version: v.version }) : null
              if (!current) return
              setView(v)
              setDetails(d)
              displayed = v.version
              loaded = true
              permissions = signature
              heads = active
              clearTimeout(expiry)
              if (!version && v.nextExpiry && v.nextExpiry < Date.now() + 2147483647)
                expiry = setTimeout(
                  () => {
                    if (current) {
                      closeDrawer()
                      setView(null)
                      trigger()
                    }
                  },
                  Math.max(50, v.nextExpiry - Date.now() + 30),
                )
            } else if (!reading) {
              loaded = true
              permissions = signature
              heads = active
            }
          } catch (e) {
            if (!current) return
            loaded = false
            setView(null)
            setDetails(null)
            closeDrawer()
            setError(e.message)
          }
          if (current) timer = setTimeout(load, running.current ? 1700 : 12000)
        }
        const running = { current: true }
        load()
        return () => {
          current = false
          drawerSeq.current++
          clearTimeout(timer)
          clearTimeout(expiry)
        }
      }, [kb, owner, pane, version, refresh, limit, showInferences, pickedRun])
      useEffect(() => {
        if (!kb || pane !== 'wiki' || !query.trim() || !view?.version) {
          setHits(null)
          return
        }
        let current = true
        setHits(null)
        const timer = setTimeout(() => command('view', {
          version: version || undefined,
          expectedVersion: version ? undefined : view.version,
          query: query.trim(),
          inferences: showInferences,
        })
          .then((ranked) => {
            if (current) setHits(ranked.pages.map((p) => p.id))
          })
          .catch((e) => current && setError(e.message)), 220)
        return () => {
          current = false
          clearTimeout(timer)
        }
      }, [kb, owner, pane, query, showInferences, version, view?.version])
      const label = (id) =>
        id === 'global' ? '知识库' : status?.bindings.find((b) => b.id === id)?.name || '已移除'
      const pendingText = (text) => String(text || '').replaceAll('来源', '数据源')
      const pendingItems = (status?.pending?.reasons ?? [])
        .filter((item) => !(item.reason === 'binding' && status?.heads?.[item.owner]))
        .map((item) => ({ ...item, text: pendingText(item.text) }))
      // A published local version still needs manual global compilation.
      const updates = new Set()
      const outstanding = pendingItems.filter((item) => {
        if (item.reason !== 'local release') return true
        if (updates.has(item.owner) || !status?.heads?.[item.owner]) return false
        updates.add(item.owner)
        return true
      })
      const readingPending = owner === 'global' ? outstanding : []
      const pendingFoot = (snap) => {
        const reasons = (snap?.pending?.reasons ?? []).filter(
          (item) => !(item.reason === 'binding' && snap?.heads?.[item.owner]),
        )
        return pendingText((reasons.find((item) => item.reason === 'binding') || reasons[0])?.text)
      }
      const openPending = (item) => {
        if (item.reason === 'local release' && item.owner && item.owner !== 'global') openDetail(item.owner)
        else if (item.reason === 'binding') {
          openPane('sources')
        }
        else openPane('runs')
      }
      const leadTime = (entry) => {
        const raw = entry?.startedAt
        const numeric = Number(raw)
        if (Number.isFinite(numeric) && numeric > 0) return numeric
        const parsed = Date.parse(raw)
        return Number.isFinite(parsed) ? parsed : 0
      }
      const sub = (text) => h('p', { className: 'lwiki-meta' }, text)
      const code = (value) => h('pre', { className: 'lwiki-kn-pre' }, JSON.stringify(value, null, 2))
      const grantText = (b) => b.root ? '文件依据' :
        [
          b.domain ? '已允许值域' : '未授权值域',
          b.type === 'mysql' ? (b.allowQuery ? '已允许问数' : '未授权问数') : null,
        ]
          .filter(Boolean)
          .join(' · ')
      const scopeText = (b) => {
        if (b.root) {
          const parts = String(b.root).split('/').filter(Boolean)
          return parts.length ? '目录 ' + parts[parts.length - 1] : '已授权目录'
        }
        if (b.tables?.length) {
          if (b.type === 'mongodb') return '已选 ' + b.tables.length + ' 个集合'
          const names = new Set(b.tables.map((id) => String(id).split('.')[0]).filter(Boolean))
          return '已选 ' + names.size + ' 个库，' + b.tables.length + ' 张表'
        }
        return b.mode === 'all' ? '当前数据库全部可见表' : '尚未限定范围'
      }
      const sectionLabels = {
        overview: '业务概述',
        rule: '定义与规则',
        relation: '对象关系',
        metric: '指标口径',
        exception: '适用边界与例外',
        technical: '技术观测',
      }
      const predicateLabel = {
        references: '引用',
        belongsTo: '从属',
        sameAs: '同一实例',
        sameConcept: '同类概念',
        reconciles: '对账',
        conflictsWith: '冲突',
      }
      const natureLabel = {
        observed: '数据观测',
        declared: '数据源声明',
        derived: '计算结果',
        inferred: '复核推断',
      }
      const phaseLabel = {
        inventory: '清点数据源',
        snapshot:'历史来源快照',
        control:'分析业务过程与安排验证',
        audit:'独立审阅整版知识',
        outline:'规划业务全景与跨源叙述',
        capture: '采集画像',
        discover: '主动探索',
        review: '独立复核',
        verification: '重点核验',
        repair: '定向补证',
        recheck: '补证',
        compose: '编写正文',
        finished: '已结束',
      }
      const workLabel = {
        presence: '字段统计',
        measure: '键比较',
        array: '数组结构',
        domain: '值域',
        equation: '等式',
        balance: '余额',
        arrayCheck: '父子核验',
        summarize: '分组汇总',
      }
      const workState = {
        verified: '已测量',
        blocked: '受阻',
        reused: '已复用',
        failed: '执行失败',
        pending: '待执行',
        refused: '已拒绝',
        incomplete: '结果不完整',
      }
      const entries = (p) => [...(p.facts ?? []), ...(p.inferences ?? []), ...(p.past ?? [])]
      const pageOwners = (p) => [...new Set(entries(p).map((x) => x.owner).filter(Boolean))]
      const pageMeta = (p) => {
        const owners = pageOwners(p).map(label)
        const grain = entries(p)
          .map((x) => x.model?.domain?.grain || x.model?.domain?.identity)
          .find(Boolean)
        const dup = (view?.pages ?? []).some((other) => other.id !== p.id && other.title === p.title)
        const siblings = dup ? view.pages.filter(other => other.title === p.title) : []
        const position = siblings.findIndex(other => other.id === p.id)
        return [position >= 0 ? '同名章节 ' + (position + 1) + '/' + siblings.length : '', dup ? owners.join('、') : owners.length === 1 && owner === 'global' ? owners[0] : '', grain]
          .filter(Boolean)
          .join(' · ')
      }
      const aliasesOf = (p) => [
        ...new Set(entries(p).flatMap((x) => x.model?.aliases ?? []).filter((name) => name && name !== p.title)),
      ]
      const objectOf = (p) => entries(p).find((x) => x.model)?.model
      const outline = useMemo(()=>wikiOutline(view),[view])
      const openTopic = (id, record = true, via = '') => {
        if (id === '@overview') setTrail([])
        else if (record && (topic !== id || (via && via !== viaPage)))
          setTrail((rows) => [...rows, { owner, topic: topic || '@overview', pane, objectTab, viaPage }])
        if (query || showPast) {
          setQuery('')
          setHits(null)
          setShowPast(false)
        }
        const dest =
          outline.byPage.get(id) ?? outline.sections.get(id) ?? outline.byPage.get(via || currentPage?.id)
        if (dest)
          setFolds((previous) => {
            const next = { ...previous }
            for (const section of outline.ancestors(dest)) delete next['module/' + section.id]
            if (dest.page) delete next['chapter/' + dest.page.id]
            else delete next['module/' + dest.id]
            return next
          })
        setObjectTab('fields')
        setViaPage(id.startsWith('@node/') ? via || currentPage?.id || contextChapter?.page.id || '' : '')
        setTopic(id)
        setDirectory((d) => (d === 'closed' ? d : 'auto'))
        setPane('wiki')
        requestAnimationFrame(() => articleRef.current?.focus?.({ preventScroll: true }))
      }
      function goBack() {
        const prev = trail[trail.length - 1]
        if (!prev) return
        setTrail((rows) => rows.slice(0, -1))
        if (prev.owner !== owner) {
          setOwner(prev.owner)
          setVersion('')
          setView(null)
        }
        setObjectTab(prev.objectTab ?? 'fields')
        setViaPage(prev.viaPage ?? '')
        setTopic(prev.topic)
        setPane(prev.pane || 'wiki')
      }

      function jump(e, fromGlobal) {
        setShowPast(false)
        if (fromGlobal) {
          setTrail((rows) => [...rows, { owner, topic, pane }])
          setOwner('global')
          setPane('wiki')
          setVersion('')
          setView(null)
          setPendingEntity(e.targetId || '')
          setTopic('')
          if (!e.targetId) {
            setQuery(e.to)
            setNotice('按名称查找相关主题，身份对应仍以关系证据为准。')
          }
          return
        }
        if(outline.objects.has(e.targetId))return openTopic('@node/'+e.targetId)
        const dest = (view?.pages ?? []).find((p) => entries(p).some((x) => x.entity === e.targetId))
        if (dest) openTopic(dest.id)
        else {
          setQuery(e.to)
          setNotice('按名称查找相关主题，身份对应仍以关系证据为准。')
        }
      }
      // Keep citations out of the prose. Resolve only references visible in
      // this view, and retain the release ID of every historical assertion.
      function traceScope(selection, excerpt) {
        const catalog = view.catalog
        if (!selection && activeBranch) {
          const ids = new Set()
          function collect(branch) {
            for (const { part } of branch.summaries) for (const id of part.claims) ids.add(id)
            for (const { page } of branch.previews) {
              const text = page.lead?.text ? page.lead : page.paragraphs?.[0]
              if (text) for (const id of text.claims ?? []) ids.add(id)
              else ids.add(page.facts.find((x) => !x.expired && x.section !== 'technical')?.id)
            }
            for (const child of branch.sections) collect(child)
          }
          collect(activeBranch)
          selection = [...ids].map((id) => outline.claims.get(id)).filter(Boolean)
        }
        const domainsOnly = special?.[0] === '@domains'
        const relationsOnly = special?.[0] === '@relations'
        const claims =
          selection ??
          (currentPage
            ? entries(currentPage)
            : activeObject
              ? [...activeObject.claims.values()]
              : relationsOnly
                ? outline.connections.flatMap((c) => c.claims)
                : domainsOnly
                  ? outline.domains.flatMap(({ valueDomain: d }) => [...d.codes, ...d.enumeration])
                  : [...outline.claims.values()])
        const rows = new Map()
        const add = (op, id, title, info, version = view.version) => {
          if (!id) return
          const key = JSON.stringify([op, version, id])
          if (!rows.has(key)) rows.set(key, { op, id, version, title, info })
        }
        const sources = new Set()
        for (const x of claims) {
          add(
            'explain',
            x.id,
            x.text,
            [
              x.expired ? '已过期' : natureLabel[x.nature],
              x.scope,
              x.observedAt && new Date(x.observedAt).toLocaleString(),
            ]
              .filter(Boolean)
              .join(' · '),
            x.pastVersion ?? view.version,
          )
          if (!x.pastVersion) for (const id of x.refs ?? []) sources.add(id)
        }
        if (!selection && !currentPage) {
          const items = activeObject
            ? [activeObject]
            : domainsOnly
              ? outline.domains
              : relationsOnly
                ? outline.connections.flatMap((c) => [outline.objects.get(c.source), outline.objects.get(c.target)])
                : outline.assets
          for (const o of items) {
            if (!o.data) continue
            const a = outline.objects.get(o.asset) ?? o
            add('evidence', a.ref, a.name, '结构与画像')
            if (relationsOnly) continue
            const fields = o.asset ? [o] : a.paths
            for (const f of fields)
              for (const check of domainsOnly ? f.valueDomain.distributions : (f.data.checks ?? [])) {
                add(
                  'evidence',
                  check.ref,
                  a.name + ' · ' + f.name,
                  [
                    { presence: '非空与基数', domain: '值域分布', arrayKey: '元素标识', array: '数组结构' }[
                      check.kind
                    ],
                    check.at && new Date(check.at).toLocaleString(),
                  ]
                    .filter(Boolean)
                    .join(' · '),
                )
              }
          }
          if (!domainsOnly)
            for (const connection of activeObject ? (activeObject.connections ?? []) : outline.connections)
              for (const r of connection.checks)
                add(
                  'evidence',
                  r.ref,
                  r.ends.map((e) => e.asset + ' (' + e.keys.join(' + ') + ')').join(' → '),
                  r.conditionLabel || r.scope,
                )
          if (!domainsOnly && !relationsOnly)
            for (const t of catalog?.results ?? []) {
              if (
                activeObject &&
                !t.ends.some(
                  (e) =>
                    e.ref === activeObject.ref &&
                    (!activeObject.asset || (!activeObject.structural && e.keys.includes(activeObject.data.path))),
                )
              )
                continue
              add(
                'evidence',
                t.ref,
                t.check || t.ends.map((e) => e.keys.join(' + ')).join(' ↔ '),
                receiptSummary({ ...t.stats, terminal: t.terminal }),
              )
            }
        }
        for (const r of catalog?.sources ?? [])
          if (!r.pastVersion && sources.has(r.ref))
            add(
              'evidence',
              r.ref,
              r.asset || r.kind,
              [r.method || r.kind, r.at && new Date(r.at).toLocaleString()].filter(Boolean).join(' · '),
            )
        returnTo.current = document.activeElement
        drawerSeq.current++
        setDrawer({ op: 'trace', excerpt, heading: currentPage?.title ?? special?.[1], rows: [...rows.values()] })
      }
      async function traceDetail(row) {
        const seq = ++drawerSeq.current
        const parent = drawer
        setDrawer({ ...parent, busy: row.id, error: null })
        try {
          const data = await command(row.op, { owner, version: row.version, id: row.id })
          if (seq === drawerSeq.current)
            setDrawer({ ...data, op: row.op, parent: { ...parent, busy: null, error: null } })
        } catch (e) {
          if (seq === drawerSeq.current) setDrawer({ ...parent, busy: null, error: e.message })
        }
      }
      function traceButton(items, text) {
        return items.length
          ? h(
              'button',
              {
                type: 'button',
                className: 'lwiki-icon-btn lwk-trace',
                'aria-label': '追溯本段',
                title: '追溯本段',
                onClick: () => traceScope(items, text),
              },
              h(ReaderIcon),
            )
          : null
      }
      function block(x) {
        const constraints = [
          x.interpreted && x.assertion?.conditionLabel,
          x.scope,
          x.time,
          x.grain,
          x.formula,
        ].filter(Boolean)
        return h(
          'div',
          { key: x.id, className: 'lwiki-kn-claim lwk-passage', 'data-claim': x.id },
          x.model?.attribute && h('b', null, x.model.attribute),
          h('div', { className: 'lwiki-md' }, wikiMentions(x.text, [x.id], outline, openTopic)),
          x.expired && sub('已过期 · ' + new Date(x.observedAt).toLocaleString()),
          x.exceptions && x.exceptions !== '无' && sub('例外与限制 · ' + x.exceptions),
          !!constraints.length && sub(constraints.join(' · ')),
          x.guidance &&
            sub(
              [
                x.guidance.mode === 'conditional' ? '限定条件使用' : '仅供理解',
                x.guidance.condition,
                x.guidance.risk,
                x.guidance.limits,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          x.alternative && sub('其他解释 · ' + x.alternative),
          x.falsifier && sub('复核条件 · ' + x.falsifier),
          traceButton([x], x.text),
        )
      }
      function bySection(items) {
        const groups = new Map()
        for (const item of items) {
          const key = item.section || 'overview'
          if (key === 'technical') continue
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(item)
        }
        return [...groups].map(([k, rows]) =>
          h('div', { key: k }, h('h4', { className: 'lwiki-kn-h' }, sectionLabels[k] || k), ...rows.map(block)),
        )
      }
      const prose = (text, claims) =>
        h(
          'div',
          { className: 'lwiki-kn-lead lwk-passage' },
          h('div', { className: 'lwiki-md' }, wikiMentions(text, claims ?? [], outline, openTopic)),
          traceButton([...new Set(claims)].map((id) => outline.claims.get(id)).filter(Boolean), text),
        )

      async function downloadWiki(certified=false) {
        setPacking(true)
        try {
          const data = await command('export', { version: view.version, snapshotId: view.snapshotId, inferences: view.inferences,...(certified===true?{certified:true}:{}) })
          if (currentLibrary.current !== kb || (certified!==true && data.version !== view.version)) return
          const bytes = Uint8Array.from(atob(data.archive), ch => ch.charCodeAt(0))
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }))
          try {
            const a = document.createElement('a')
            a.href = url
            a.download = 'wiki-' + data.version.slice(0, 8) + '.tar.gz'
            a.click()
            setNotice('已生成发布快照。离线副本不会自动更新，解压后从 README.md 阅读。')
          } finally {
            setTimeout(() => URL.revokeObjectURL(url), 60000)
          }
        } finally {
          setPacking(false)
        }
      }
      function usageCard(rule, narrative = false) {
        const end = e => e.asset + ' (' + e.keys.join(', ') + ')' +
          (e.filters.length ? ' · 已按 ' + e.filters.join('、') + ' 限定' : '')
        return h('div', { className:'lwiki-kn-claim', key:rule.id },
          h('strong', null, rule.ends.map(end).join(' ↔ ')),
          !narrative && rule.operation==='arrayCheck' && sub(({sum:'子项求和',allEqual:'逐项相等',minTime:'最早时间',maxTime:'最晚时间'})[rule.ends[0].reducer]+' · 已核对 '+rule.stats.checked+' 份文档 · 不符 '+rule.stats.violations+' · 未知 '+rule.stats.unknown),
          !narrative && rule.sides && h('details',null,h('summary',null,'匹配范围与重复风险'),
            ...['left','right'].map((side,index)=>{
              const x=rule.sides[side]
              return sub([rule.ends[index].asset, x.distinct+' 个不同键', x.unmatchedKeys+' 个未匹配键',
                x.selected!=null && '选中 '+x.selected+' 行', x.matched+' 行命中',
                x.unmatchedRows!=null && x.unmatchedRows+' 行有效键未匹配', x.missing!=null && x.missing+' 行空键',
                x.expanded && '连接会重复该侧记录'].filter(Boolean).join(' · '))
            }),sub('内连接产生 '+rule.stats.joinRows+' 行')),
          rule.purposes && h('div',{className:'lwiki-kn-notes'},
            ...Object.entries(rule.purposes).map(([key,v])=>h('div',{key},
              h('b',null,({lookup:'关联查询',aggregate:'聚合计算',identity:'身份合并',attribution:'逐笔归属'})[key]+' · '+(v.state==='conditional'?'有条件可用':'未获确认')),
              v.reason?sub(v.reason):v.conditions.map(c=>sub([c.scope,c.grain,c.time,c.condition,c.exceptions,c.formula,c.unit].filter(Boolean).join(' · ')))))),
          ...rule.limits.map((line,i)=>h('p',{key:i},line)),
          ...(narrative ? [] : [rule.example,...(rule.examples??[])]).filter(Boolean).map(x=>h('details',{key:x.claim??rule.id},h('summary',null,x.purpose),
            sub([x.scope,x.exceptions].filter(Boolean).join(' · ')),h('pre',null,x.sql))),
          !narrative && sub([rule.scope, rule.conditionLabel, ({fixed:'单次一致读',independent:'跨源独立观测',window:'时间窗口观测'})[rule.snapshot], rule.at && new Date(rule.at).toLocaleString()].filter(Boolean).join(' · ')),
          )
      }
      function publishedCoverage(catalog) {
        const x=catalog.coverage
        if(!x)return null
        const states={blocked:'等待授权',local:'交回单源',pending:'等待补证',partial:'部分解决',resolved:'已补齐'}
        const rows=catalog.obligations??[]
        return h('section',{className:'lwiki-kn-model'},
          h('strong',null,view.unfinished?'阶段版可用 · 仍有待办':'当前发布范围'),
          sub('已发现 '+x.fields+' 个字段 · 有全列统计 '+(x.verified??0)+' · 有声明解释 '+x.reviewed+
            ' · 已确认条件关联 '+(x.usableRelations??0)+' 条'),
          x.chapters!=null && sub('已归入业务模块的章节 '+x.assignedChapters+' / '+x.chapters+' · 重点字段有有效验证 '+x.verifiedPriority+' / '+x.priority),
          !!rows.length && h('details',null,h('summary',null,'单源待查去向 · 已补齐 '+x.resolved+' / '+rows.length),
            ...Object.entries(states).map(([state,title])=>{
              const items=rows.filter(o=>o.state===state)
              return items.length?h('details',{key:state},h('summary',null,title+' · '+items.length),
                ...items.map(o=>h('div',{key:o.id,className:'lwiki-kn-claim'},
                  sub([label(o.source),o.version.slice(0,8),...o.refs.map(id=>catalog.assets.find(a=>a.ref===id)?.asset),o.field,o.gapId.slice(0,8)].filter(Boolean).join(' · ')),
                  ...o.claims.map(id=>button('核对补证结论',()=>showDetail('explain',{owner,version:view.version,id})))))):null
            })))
      }
      function objectReferences(page) {
        const ids = outline.byPage.get(page.id)?.ids
        if (!ids?.size) return null
        const all = [...ids].map((id) => outline.objects.get(id))
        const links = (rows) =>
          rows.map((o) =>
            h(
              'button',
              { type: 'button', key: o.id, className: 'lwiki-wikilink', onClick: () => openTopic('@node/' + o.id) },
              o.title,
            ),
          )
        const business = all.filter((o) => !o.data)
        const physical = all.filter((o) => o.data && !o.parent)
        const domains = all.filter((o) => o.valueDomain)
        const claims = new Set(page.facts.map((c) => c.id))
        const connections = outline.connections.filter(
          (c) =>
            c.claims.some((x) => claims.has(x.id)) || (c.declarations.length && c.ids.every((id) => ids.has(id))),
        )
        const link = (o) =>
          h(
            'button',
            { key: o.id, type: 'button', className: 'lwiki-wikilink', onClick: () => openTopic('@node/' + o.id) },
            o.title,
          )
        return h(
          'section',
          { className: 'lwk-linked' },
          business.length > 0 &&
            h(
              'div',
              { className: 'lwk-links' },
              h('span', null, '本章词条'),
              ...links(business.slice(0, 4)),
              business.length > 4 &&
                h(
                  'details',
                  null,
                  h('summary', null, '还有 ' + (business.length - 4) + ' 项'),
                  ...links(business.slice(4)),
                ),
            ),
          ...physical.map((o) =>
            h(
              'div',
              { key: o.id, className: 'lwk-links' },
              h('span', null, o.label),
              ...links([o]),
              h('details', null, h('summary', null, '字段字典'), ...links(all.filter((f) => f.asset === o.id))),
            ),
          ),
          !!domains.length && h('div', { className: 'lwk-links' }, h('span', null, '字段值域'), ...links(domains)),
          ...connections.map((c) =>
            h(
              'details',
              { key: c.id, className: 'lwk-chapter-join' },
              h(
                'summary',
                null,
                '关联条件与使用限制 · ' +
                  outline.objects.get(c.source).title +
                  ' → ' +
                  outline.objects.get(c.target).title,
              ),
              h(JoinReader, { connection: c, objects: outline.objects, link, label, usage: usageCard }),
            ),
          ),
        )
      }

      function articleOf(page) {
        if (!page) return h('p', { className: 'lwiki-empty' }, '选择一个主题阅读')
        const relatedPages=outline.topics.filter(t=>t.page.id!==page.id&&page.facts.some(x=>t.ids.has(x.entity)||t.ids.has(x.target)||t.page.facts.some(y=>y.target===x.entity)))
        const processes=page.facts.filter(x=>x.process)
        const siblings = (view?.pages ?? []).filter(other => other.id !== page.id && other.title === page.title)
        const ids=new Set(page.facts.map(x=>x.id))
        const rules = (view?.catalog?.rules??[]).filter(r=>r.claims?.some(id=>ids.has(id))||r.examples?.some(x=>ids.has(x.claim)))
        const examples = rules.flatMap(r=>r.examples??[]).filter(x=>ids.has(x.claim))
        const otherRules = rules.filter(r=>!r.sides||!outline.connections.some(c=>c.checks.includes(r)&&c.claims.some(x=>ids.has(x.id))))
        const semantic=page.facts.filter(x=>x.section!=='technical').length
        const written = Boolean(page.lead?.text || page.paragraphs?.length)
        const rest = page.facts.filter((x) => !page.lead?.claims.includes(x.id) && !page.paragraphs?.some((part) => part.claims.includes(x.id)))
        const related = (view?.relations ?? []).filter((rel) =>
          entries(page).some((x) => entries(rel).some((y) => y.entity === x.entity || y.targetId === x.entity)),
        )
        return h(
          'article',
          { className: 'lwiki-article', ref: articleRef, tabIndex: -1 },
          breadcrumbs(),
          h(
            'header',
            { className: 'lwiki-article-head' },
            h(
              'div',
              { className: 'lwiki-article-main' },
              h('h2', { className: 'lwiki-article-title' }, page.title),
              h(
                'div',
                { className: 'lwiki-pills' },
                pageMeta(page) ? h('span', { className: 'lwiki-pill' }, pageMeta(page)) : null,
                page.inferences.length ? h('span', { className: 'lwiki-pill' }, page.inferences.length + ' 条推断') : null,
                view?.history ? h('span', { className: 'lwiki-pill' }, '历史快照') : null,
              ),
            ),

          ),
          siblings.length > 0 && h('details', { key: page.id, className: 'lwiki-kn-model' },
            h('summary', null, '其他同名章节 · ' + siblings.length),
            sub('各页保留独立的身份与适用范围。同名不能证明可以合并或关联。'),
            ...siblings.map(other => {
              const peer = objectOf(other)
              const mapping = peer?.mappings?.[0]
              return h('div', { key: other.id, className: 'lwiki-kn-claim' },
                button(pageMeta(other), () => openTopic(other.id)),
                sub([peer?.domain?.namespace, mapping?.asset, mapping?.condition].filter(Boolean).join(' · ')),
                other.lead?.text && sub(other.lead.text))
            })),
          page.lead?.text ? prose(page.lead.text, page.lead.claims, '导语依据') : null,
          ...(page.paragraphs ?? []).map((part, i) =>
            h('div', { key: i }, prose(part.text, part.claims, '段落依据')),
          ),
          ...processes.map(({id,process:p})=>h('section',{key:id,className:'lwiki-kn-model'},
            h('b',null,p.input+' → '+p.output),sub(p.condition),
            ...p.steps.map((s,i)=>h('div',{key:i},s.role+' · '+s.action,sub(({contains:'包含',sequence:'时序',causes:'因果',unknown:'关系待确认'})[s.link]))),
            sub(p.exceptions))),
          !written && !semantic && !!page.facts.length && sub('当前仅有技术观测，业务含义与使用口径仍待核实。'),
          ...bySection(rest, owner === 'global'),
          objectReferences(page),
          !!relatedPages.length && h('section',{className:'lwk-related'},h('h3',null,'相关章节'),
            ...relatedPages.map(({page:p})=>h('button',{type:'button',key:p.id,className:'lwiki-wikilink',onClick:()=>openTopic(p.id)},p.title))),
          ...examples.map(x=>h('details',{key:x.refs.join('/'),className:'lwiki-kn-model'},
            h('summary',null,'查询示例 · '+x.purpose),sub([x.scope,x.exceptions].filter(Boolean).join(' · ')),
            h('pre',null,x.sql))),
          otherRules.length>0 && h('details',{className:'lwiki-kn-model'},
            h('summary',null,'使用限制 · '+otherRules.length),...otherRules.map(rule=>usageCard(rule,true))),
          page.edges.length
            ? h(
                'div',
                { className: 'lwiki-refs' },
                h('div', { className: 'lwiki-ref' }, h('span', { className: 'lwiki-ref-label' }, '关系')),
                ...page.edges.map((e) =>
                  h(
                    'div',
                    { key: e.claim, className: 'lwiki-kn-edge' },
                    sub((e.from || '') + ' · ' + (e.label || predicateLabel[e.predicate] || e.predicate) + ' →'),
                    e.targetId
                      ? h(
                          'button',
                          { type: 'button', className: 'lwiki-wikilink', onClick: () => jump(e, false) },
                          e.to,
                        )
                      : sub(e.to + ' · 对应关系待核验'),
                    e.scope ? sub(e.scope) : null,
                  ),
                ),
              )
            : null,
          aliasesOf(page).length ? h('p', { className: 'lwiki-meta' }, '别名：' + aliasesOf(page).join('、')) : null,
          page.past?.length
            ? h(
                'section',
                { className: 'lwiki-kn-past' },
                h('strong', null, '上次观测 · 已过期'),
                sub('仅供历史参考，当前情况需要重新核验。'),
                ...page.past.map((x) => block(x, owner === 'global')),
              )
            : null,
          page.inferences.length
            ? h(
                'details',
                { className: 'lwiki-kn-infer' },
                h('summary', null, '经复核的推断 · ' + page.inferences.length),
                ...page.inferences.map((x) => block(x, owner === 'global')),
              )
            : null,
          owner !== 'global' && related.length
            ? h(
                'div',
                { className: 'lwiki-refs' },
                h(
                  'div',
                  { className: 'lwiki-ref' },
                  h(
                    'span',
                    { className: 'lwiki-ref-label' },
                    '全局版 ' + String(view.global || '').slice(0, 8) + ' 的关联',
                  ),
                ),
                view.relationsCurrent === false
                  ? sub('全局版尚未跟上本源当前版本，下列关联待核验。')
                  : null,
                ...related.flatMap((rel) =>
                  rel.edges.map((e) =>
                    h(
                      'div',
                      { key: rel.id + e.claim, className: 'lwiki-kn-edge' },
                      e.targetId
                        ? h(
                            'button',
                            { type: 'button', className: 'lwiki-wikilink', onClick: () => jump(e, true) },
                            (e.from || rel.title) + (e.label ? ' · ' + e.label : '') + ' → ' + e.to,
                          )
                        : sub((e.from || rel.title) + (e.label ? ' · ' + e.label : '') + ' → ' + e.to + ' · 对应关系待核验'),
                    ),
                  ),
                ),
              )
            : null,
        )
      }
      const allPages = view?.pages ?? []
      const visiblePages = allPages.filter((p) => (!showPast || p.past?.length) && (!hits || hits.includes(p.id)))
      const orderedPages = hits
        ? hits.map((id) => visiblePages.find((p) => p.id === id)).filter(Boolean)
        : visiblePages.slice().sort((a,b)=>Number(b.facts.some(x=>x.section!=='technical'))-Number(a.facts.some(x=>x.section!=='technical')))
      useEffect(() => {
        if (!pendingEntity || !view?.pages?.length) return
        const dest = view.pages.find((p) => entries(p).some((x) => x.entity === pendingEntity))
        if (outline.objects.has(pendingEntity)) openTopic('@node/'+pendingEntity,false)
        else if (dest) setTopic(dest.id)
        setPendingEntity('')
      }, [pendingEntity, view])
      const specials = [
        ['@overview','业务全景'],
        ...[...outline.sections.values()].map(b=>[b.id,b.title]),
        ...(outline.objects.size ? outline.facets : []),
        ['@index','版本与使用说明'],
      ]
      const activeObject = topic?.startsWith('@node/') ? outline.objects.get(topic.slice(6)) : null
      const special =
        !showPast &&
        (activeObject
          ? [topic, activeObject.name]
          : (specials.find(([id]) => id === topic) ??
            (!orderedPages.length && !outline.objects.size
              ? specials.at(-1)
              : !topic || topic.startsWith('@node/') || topic.startsWith('@module/')
                ? specials[0]
                : null)))
      const currentPage = special
        ? null
        : ((query.trim() ? allPages : orderedPages).find((p) => p.id === topic) ?? orderedPages[0])
      const activeBranch = special?.[0] === '@overview' ? outline.root : outline.sections.get(special?.[0])
      const origin = outline.byPage.get(viaPage)
      const linked = (outline.objects.get(activeObject?.asset) ?? activeObject)?.chapters ?? []
      const contextChapter = currentPage
        ? outline.byPage.get(currentPage.id)
        : activeObject && (linked.includes(origin) ? origin : linked.length === 1 ? linked[0] : null)
      const path = outline.ancestors(contextChapter || activeBranch || {}).filter((b) => b !== outline.root)
      const breadcrumbs = () => {
        const crumbs = path.map((b) => [b.id, b.title])
        if (activeObject && contextChapter) crumbs.push([contextChapter.page.id, contextChapter.page.title])
        return crumbs.length
          ? h(
              'nav',
              { className: 'lwk-breadcrumbs', 'aria-label': '所在章节' },
              ...crumbs.map(([id, name]) =>
                h('button', { key: id, type: 'button', onClick: () => openTopic(id) }, name),
              ),
            )
          : null
      }
      const leafOf = (id, title, Icon = DocIcon, via = '') =>
        h(
          'button',
          {
            key: id,
            type: 'button',
            className: 'lwiki-kn-leaf',
            title,
            'aria-current':
              (special?.[0] ?? currentPage?.id) === id && (!via || contextChapter?.page.id === via)
                ? 'page'
                : undefined,
            onClick: () => {
              setQuery('')
              setHits(null)
              setShowPast(false)
              openTopic(id, true, via)
            },
          },
          h(Icon),
          h('span', null, title),
        )
      const catalogTree = () => {
        const needle = query.trim().toLowerCase()
        const matches = needle ? [...outline.objects.values()].filter((o) => o.search.includes(needle)) : []
        const matchedSections = needle
          ? [...outline.sections.values()].filter((s) => s.title.toLowerCase().includes(needle))
          : []
        const item = (o, via = '') =>
          leafOf(
            '@node/' + o.id,
            o.asset ? o.name + ' · ' + outline.objects.get(o.asset).name : o.title,
            ReaderIcon,
            via,
          )
        const branch = (id, title, expanded, children, kind) => {
          const key = kind + '/' + id
          const open = folds[key] ?? expanded
          return h(
            'div',
            { key, className: 'lwk-branch lwk-' + kind },
            h(
              'div',
              { className: 'lwk-head' },
              children.length > 0 &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'lwk-fold',
                    'aria-expanded': open,
                    'aria-label': (open ? '收起' : '展开') + title,
                    onClick: () => setFolds((prev) => ({ ...prev, [key]: !open })),
                  },
                  '›',
                ),
              leafOf(id, title, kind === 'module' ? ReaderIcon : DocIcon),
            ),
            open && !!children.length && h('div', { className: 'lwk-children' }, ...children),
          )
        }
        const chapter = (t) => {
          const selected = contextChapter === t
          const anchors = t.anchors.map((o) => item(o, t.page.id))
          if (selected && activeObject?.asset) anchors.push(item(activeObject, t.page.id))
          return branch(t.page.id, t.page.title, selected, anchors, 'chapter')
        }
        function contents(b) {
          return [
            ...b.chapters.map(chapter),
            ...b.sections.map((s) => branch(s.id, s.title, true, contents(s), 'module')),
          ]
        }
        const body =
          needle || showPast
            ? [
                showPast && button('显示全部章节', () => setShowPast(false)),
                ...matchedSections.map((s) => leafOf(s.id, s.title, ReaderIcon)),
                ...(needle && !hits ? [sub('正在搜索…')] : orderedPages.map((p) => leafOf(p.id, p.title))),
                ...(!showPast ? matches.slice(0, navLimit).map((o) => item(o)) : []),
                !showPast && matches.length > navLimit && button('显示更多', () => setNavLimit((n) => n + 60)),
                !orderedPages.length &&
                  !matchedSections.length &&
                  (!matches.length || showPast) &&
                  (!needle || hits) &&
                  sub('没有匹配的知识'),
              ]
            : [
                leafOf('@overview', '业务全景', ReaderIcon),
                ...contents(outline.root),
                !!outline.remaining.length &&
                  h(
                    'details',
                    {
                      className: 'lwiki-kn-group',
                      open: !outline.topics.length || outline.remaining.includes(activeObject),
                    },
                    h(
                      'summary',
                      null,
                      '归属待确认',
                      h('span', { className: 'lwiki-nav-count' }, outline.remaining.length),
                    ),
                    ...outline.remaining.slice(0, navLimit).map((o) => item(o)),
                    outline.remaining.length > navLimit && button('显示更多', () => setNavLimit((n) => n + 60)),
                  ),
                !!outline.objects.size &&
                  h('div', { className: 'lwk-index' }, leafOf('@objects', '全库索引', ReaderIcon)),
                leafOf('@index', '版本与使用说明', ReaderIcon),
              ]
        return h(
          'nav',
          { className: 'lwiki-dir', 'aria-label': '知识目录' },
          h(
            'div',
            { className: 'lwiki-kn-search' },
            h('input', {
              className: 'lwiki-input',
              type: 'search',
              value: query,
              placeholder: '搜索章节、术语或字段',
              'aria-label': '搜索知识',
              onChange: (e) => {
                setQuery(e.target.value)
                setNavLimit(60)
              },
            }),
          ),
          ...body,
          h(
            'label',
            { className: 'lwiki-kn-check' },
            h('input', {
              type: 'checkbox',
              checked: showInferences,
              onChange: (e) => setShowInferences(e.target.checked),
            }),
            '同时查看推断',
          ),
        )
      }

      const summary = status?.history.find((r) => r.id === view?.version)?.summary
      const activeIds = new Set(status?.activeRunIds ?? [])
      const scopedRuns = (status?.runs??[]).filter(r=>r.owner===owner)
      const selectedRun = pickedRun?scopedRuns.find(r=>r.id===pickedRun):scopedRuns[0]
      const openVersion = value => {
        changeOwner(owner)
        setPane('wiki')
        setVersion(value)
      }
      const activeRuns = (status?.runs ?? []).filter(r => activeIds.has(r.id))
      const taskOf = id => status?.tasks?.find(t => t.target === id && t.knowledgeBaseId === kb)
      const occupied = id => !!taskOf(id) || activeRuns.some(r => r.owner === id)
      const cancelTask = task => task?.target && (!kb || task.knowledgeBaseId === kb) &&
        act(() => command('cancel', { kb:task.knowledgeBaseId, owner: task.target, taskId: task.id }))
      const runElapsed = (r) => runDuration(activeIds.has(r.id)
        ? Date.now() - Date.parse(r.started) : r.cost?.ms)
      const sourceState = (id) => {
        const runningRun = activeRuns.find(r => r.owner === id)
        if (taskOf(id)?.waiting) return taskOf(id).waiting
        if (runningRun) return (phaseLabel[runningRun.phase] ?? '正在构建') + ' · ' + runElapsed(runningRun)
        const head = status.heads[id]
        const published = head && status.runs.find((r) => r.release === head)
        const last = status.runs.find((r) => r.owner === id)
        if (last && !last.release && !last.unchanged && !last.latestStage)
          return head ? '可读 '+head.slice(0,8)+' · 最近采集'+stateLabel(last).split(' · ')[0] : stateLabel(last)
        if (published?.incomplete) {
          const pending = (published.reviewProgress?.total ?? 0) - (published.reviewProgress?.reviewed ?? 0)
          return pending > 0 ? '部分发布 · 待复核 ' + pending + ' 条' : '部分发布 · 有待补证项'
        }
        return head ? '已发布 ' + head.slice(0, 8) : '尚未采集'
      }
      const bound = status?.bindings ?? []
      const gate = status?.preflight
      const currentBinding = bound.find(b=>b.id===owner)
      function emptyWiki() {
        const global = owner==='global'
        const ready = available.length
        let title, hint, action
        if(!view && !error) return sub('正在读取版本…')
        if(occupied(owner)){
          title=global?'正在编译全局 Wiki':'正在采集单源知识'
          hint=taskOf(owner)?.waiting || '首版发布后即可在这里阅读。'
          action=button('查看进度',()=>openPane('runs'))
        }else if(scopedRuns.length && !['done','partial'].includes(scopedRuns[0].status)){
          title=(global?'编译':'采集')+stateLabel(scopedRuns[0]).split(' · ')[0]
          hint='打开执行记录，查看中断位置和可用操作。'
          action=button(global?'查看编译记录':'查看采集记录',()=>openPane('runs'))
        }else if(!global){
          title=currentBinding?.available?'尚未发布单源知识':'数据源暂不可用'
          hint=currentBinding?.available?scopeText(currentBinding):'请检查数据源连接和绑定范围。'
          action=button('采集设置',()=>openSettings('collect',owner))
        }else if(!bound.length){
          title='还没有数据源'
          hint='绑定数据源后，即可采集单源知识。'
          action=button('绑定数据源',()=>{openPane('sources');openBind()})
        }else if(!ready){
          title='等待单源发布'
          hint='有了单源版本后，就可以在这里编译全局 Wiki。'
          action=button('查看数据源',()=>openPane('sources'))
        }else{
          title='单源知识已就绪'
          hint=ready+' 个数据源已发布，可编译为全局 Wiki。'
          action=button('查看编译输入',()=>openCompile())
        }
        return h('section',{className:'lwiki-kn-empty'},h(ReaderIcon),h('h2',null,title),sub(hint),action)
      }
      const overview =
        view?.version &&
        h(
          'div',
          { className: 'lwiki-kn-overview' },
          view.quality && h('section',{className:'lwiki-kn-model'},
            h('strong',null,({passed:'本版在授权资料范围内达标',repair:'整版需要修复',pending:'整版待审',stale:'有效范围已变化，需复审'})[view.quality.state]),
            view.quality.completeness && ((c) => h('div', null,
              sub((owner === 'global' ? '已索引来源 ' : '已遍历授权资产 ') + c.visited + ' / ' + c.catalog +
                ' · 已解释资产 ' + c.explained + ' / ' + c.assets + ' · 已解释字段 ' + c.explainedFields + ' / ' + c.fields),
              c.pendingPriority!=null && sub('重点字段验证 '+c.verified+' / '+c.priority+' · 资料不足 '+c.limitedPriority+' · 待核验 '+c.pendingPriority),
              sub('全景引用已审过程 ' + c.overviewProcesses + ' / ' + c.processes +
                ' · 全景应收录结论 ' + c.coveredOverview + ' / ' + c.requiredOverview),
              sub('仍需核验 ' + c.unresolved + ' 项。统计限于授权资料，未发现的业务规则总量未知。')
            ))(view.quality.completeness),
            sub('未确认事项 '+view.quality.unknown+' · 全景待补 '+view.quality.missing+' · 审阅问题 '+view.quality.issues)),
          view.catalog && h('div',{className:'lwiki-kn-notes'},
            h('div',{className:'lwiki-actions'},
              button(packing?'正在打包…':'导出完整离线包',downloadWiki,false,packing),
              button('导出最近达标版',()=>downloadWiki(true),false,packing),
              sub('版本 '+view.version.slice(0,8)+(view.inferences?' · 含复核推断':' · 仅导出事实')+'，离线副本不会同步失效与撤权')),
            publishedCoverage(view.catalog),
            outline.objects.size>0&&button('查阅全库索引',()=>openTopic('@objects')),
            !!view.catalog.rules.length && h('details',{className:'lwiki-kn-model'},
              h('summary',null,'使用指南与风险 · '+view.catalog.rules.length),...view.catalog.rules.map(rule=>usageCard(rule))),
            !!view.catalog.issues.length && h('details',{className:'lwiki-kn-model'},
              h('summary',null,'理解与核验缺口 · '+view.catalog.issues.length),
              ...view.catalog.issues.map(x=>sub([view.catalog.assets.find(a=>a.ref===x.ref)?.asset ??
                view.pages.find(p=>entries(p).some(i=>i.id===x.claim))?.title,x.reason,x.reopen?'重查条件为'+x.reopen:'',x.count ? x.count+' 项' : '',x.fields?.join('、')].filter(Boolean).join(' · '))))),

          h(
            'div',
            { className: 'lwiki-kn-stats' },
            ...[
              ['业务对象', view.catalog?.coverage?.concepts ?? '—'],
              ['本版事实', summary?.facts ?? allPages.reduce((n, p) => n + p.facts.length, 0)],
              ['推断', summary?.inferences ?? 0],
              ['已过期', view.expired ?? 0],
              ['待核验', summary?.gaps ?? 0],
            ].map(([title, n]) =>
              h(
                title === '待核验' || (title === '已过期' && n) ? 'button' : 'div',
                {
                  key: title,
                  type: 'button',
                  className: 'lwiki-kn-stat',
                  onClick:
                    title === '待核验'
                      ? () => openPane('coverage')
                      : title === '已过期' && n
                        ? () => {setTopic('');setShowPast(true)}
                        : undefined,
                },
                h('b', null, n),
                title,
              ),
            ),
          ),
          h(
            'div',
            { className: 'lwiki-kn-notes' },
            summary
              ? sub(
                  '未解释对象 ' +
                    Math.max(0, (summary.profiles ?? 0) - (summary.explained ?? 0)) +
                    ' · 未定位关系 ' +
                    (summary.unresolvedRelations ?? 0) +
                    ' · 失败测量 ' +
                    (summary.failedMeasurements ?? 0),
                )
              : null,
            ...readingPending.slice(0, 4).map((item) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: 'lwiki-row',
                  onClick: () => openPending(item),
                },
                item.text,
              ),
            ),
            status?.pending?.outdated
              ? sub('受限结论 ' + status.pending.outdated + ' 条，需要重新编译后才会更新。')
              : null,
          ),
        )
      const currentLibrary = useRef(kb)
      currentLibrary.current = kb
      const start = (source, resume, force, selection) =>
        act(async () => {
          await command('start', { owner: source, resume, selection, force })
          if (currentLibrary.current === kb) {
            if (source!==owner) changeOwner(source)
            setPickedRun('')
            setPane('runs')
            setNotice('')
          }
        })
      const bindForm = (key, value) => setInput((x) => ({ ...x, [key]: value }))
      const checkBox = (key, title) =>
        h(
          'label',
          { className: 'lwiki-kn-check' },
          h('input', {
            type: 'checkbox',
            checked: !!input[key],
            onChange: (e) => bindForm(key, e.target.checked),
          }),
          title,
        )
      const addCard = (label, onClick) =>
        h('button', { type: 'button', className: 'lwiki-source-add', onClick }, h(PlusIcon), h('span', null, label))
      const closeCreate = () => {
        setDraft(null)
        setCreating(false)
        setName('')
      }
      const closeBind = () => {
        setBinding(false)
        setChoice('')
        setInput({})
        setTables([])
        setTablesBusy(false)
      }
      const openBind = () => {
        closeDrawer()
        setChoice('')
        setInput({})
        setTables([])
        setTablesBusy(false)
        setBinding(true)
      }
      const loadTables = async (datasourceId) => {
        setTablesBusy(true)
        try {
          const catalog = await call(ctx, '/datasource ' + JSON.stringify({ op: 'catalog', id: datasourceId }))
          setTables((catalog.groups ?? []).flatMap((group) => (group.tables ?? []).map((table) => table.id)))
        } catch (e) {
          setTables([])
          setError(e.message)
        } finally {
          setTablesBusy(false)
        }
      }
      const chooseSource = (row) => {
        setChoice(String(row.id))
        setTables([])
        setInput({
          name: row.name,
          type: row.type,
          datasourceId: row.id,
          mode: 'selected',
          tables: [],
        })
        loadTables(row.id)
      }
      const chooseFile = (type) => {
        setChoice(type)
        setTables([])
        setInput({ type, name: type === 'doc' ? '业务文档' : '项目源码' })
      }
      const bindReady = Boolean(
        String(input.name || '').trim() &&
          (input.datasourceId
            ? input.mode === 'all' || (input.mode === 'selected' && (input.tables || []).length)
            : ['doc', 'code'].includes(input.type) && String(input.root || '').trim()),
      )
      const boundSourceIds = new Set((status?.bindings ?? []).map((row) => String(row.datasourceId)))
      const openSettings = (page = 'info', source = '') => {
        const base = status?.base ?? catalogue.find((b) => b.id === kb)
        setName(kb ? base?.name || '' : '')
        setSection(page)
        setTarget(source)
        setError('')
        setDraft({
          revision: base?.revision,
          description: '',
          collect: initialBudget,
          compile: initialBudget,
          overrides: {},
          ...(kb ? base?.settings : {}),
        })
        setCreating(true)
      }
      const budget = draft && (target ? draft.overrides[target] || draft.collect : draft[section])
      const patchBudget = (value) => {
        if (!target) setDraft({ ...draft, [section]: value })
        else {
          const overrides = { ...draft.overrides }
          if (value) overrides[target] = value
          else delete overrides[target]
          setDraft({ ...draft, overrides })
        }
      }
      const saveSettings = () =>
        act(async () => {
          const { revision, ...settings } = draft
          for (const b of [settings.collect, settings.compile, ...Object.values(settings.overrides)]) {
            for (const [key, [title, , max]] of Object.entries(budgetFields)) {
              if (!Number.isSafeInteger(b[key]) || b[key] < 1 || b[key] > max)
                throw Error(title + '应为 1 至 ' + max + ' 的整数')
            }
          }
          if (
            settings.expiry !== undefined &&
            (!Number.isInteger(settings.expiry) || settings.expiry < 1 || settings.expiry > 720)
          )
            throw Error('观测有效期应为 1 至 720 小时')
          setSaving(true)
          try {
            const data = await command(kb ? 'settings' : 'create', { name: name.trim(), settings, revision })
            closeCreate()
            if (!kb) {
              await enterBase(data.id)
              setPane('sources')
            } else {
              setStatus((old) => ({ ...old, base: data }))
              publishBases()
            }
          } finally {
            setSaving(false)
          }
        })
      const configSections = { info: '基本信息', sources: '数据源', collect: '单源采集', compile: '全局编译' }
      const editSection = (key, source = '') => {
        setSection(key)
        setTarget(source)
        setError('')
      }
      const createDialog =
        creating && draft && !binding
          ? overlay(
              'lwiki-kn-create',
              kb ? '知识库设置' : '新建知识库',
              h(
                'div',
                { className: 'lwiki-config' },
                h(
                  'nav',
                  { 'aria-label': '配置分组' },
                  ...Object.entries(configSections).map(([key, text]) =>
                    h(
                      'button',
                      {
                        key,
                        type: 'button',
                        className: 'lwiki-tab',
                        'aria-pressed': section === key,
                        onClick: () => editSection(key),
                      },
                      text,
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'lwiki-config-content', key: section + target },
                  section === 'info'
                    ? h(
                        React.Fragment,
                        null,
                        h(
                          'label',
                          null,
                          '知识库名称',
                          h('input', {
                            className: 'lwiki-input',
                            maxLength: 100,
                            value: name,
                            autoFocus: true,
                            placeholder: '输入知识库名称',
                            onChange: (e) => setName(e.target.value),
                          }),
                        ),
                        h(
                          'label',
                          null,
                          '知识库说明',
                          h('textarea', {
                            className: 'lwiki-input',
                            value: draft.description,
                            rows: 4,
                            maxLength: 300,
                            placeholder: '记录业务范围与使用场景',
                            onChange: (e) => setDraft({ ...draft, description: e.target.value }),
                          }),
                        ),
                        ...['sources', 'collect', 'compile'].map((key) =>
                          button(
                            configSections[key] +
                              ' · ' +
                              (key === 'sources'
                                ? kb
                                  ? bound.length + ' 个来源'
                                  : '创建后绑定'
                                : draft[key].minutes + ' 分钟 / 次'),
                            () => editSection(key),
                          ),
                        ),
                      )
                    : section === 'sources'
                      ? h(
                          React.Fragment,
                          null,
                          !kb
                            ? sub('创建知识库后即可绑定工作区连接、业务文档和项目源码。')
                            : h(
                                React.Fragment,
                                null,
                                sub('绑定与撤销单独确认并立即生效。采集参数保存后用于下次任务。'),
                                ...bound.map((b) =>
                                  h(
                                    'div',
                                    { key: b.id, className: 'lwiki-kn-bind' },
                                    h('strong', null, b.name + ' · ' + b.type),
                                    sub(scopeText(b)),
                                    !b.root && sub(grantText(b)),
                                    h(
                                      'div',
                                      { className: 'lwiki-actions' },
                                      button(draft.overrides[b.id] ? '独立采集参数' : '采集参数', () =>
                                        editSection('collect', b.id),
                                      ),
                                      button(
                                        '撤销绑定',
                                        () => setConfirm({ kind: 'revoke', id: b.id }),
                                        false,
                                        occupied(b.id) || occupied('global'),
                                      ),
                                    ),
                                  ),
                                ),
                                addCard('绑定数据源', openBind),
                              ),
                        )
                      : h(
                          React.Fragment,
                          null,
                          section === 'collect'
                            ? h(
                                'div',
                                { className: 'lwiki-filters' },
                                ...[['', '全库默认'], ...bound.map((b) => [b.id, b.name])].map(([key, title]) =>
                                  h(
                                    'button',
                                    {
                                      key,
                                      type: 'button',
                                      className: 'lwiki-chip',
                                      'aria-pressed': target === key,
                                      onClick: () => editSection('collect', key),
                                    },
                                    title,
                                  ),
                                ),
                              )
                            : sub('每次编译默认选中本库所有可用的单源版本，启动时可调整本次范围。'),
                          target &&
                            h(
                              'label',
                              { className: 'lwiki-kn-check' },
                              h('input', {
                                type: 'checkbox',
                                checked: !!draft.overrides[target],
                                onChange: (e) => patchBudget(e.target.checked ? { ...draft.collect } : null),
                              }),
                              '为本源单独设置采集参数',
                            ),
                          h(
                            'div',
                            { className: 'lwiki-toolbar' },
                            h('strong', null, '单次任务上限'),
                            button(target ? '沿用全库默认' : '恢复默认值', () =>
                              patchBudget(target ? null : initialBudget),
                            ),
                          ),
                          ...Object.entries(budgetFields).map(([k, [title, , max]]) =>
                            h(
                              'label',
                              { key: k, className: 'lwiki-config-field' },
                              title,
                              h('input', {
                                className: 'lwiki-input',
                                type: 'number',
                                min: 1,
                                max,
                                value: budget[k],
                                disabled: !!target && !draft.overrides[target],
                                onChange: (e) =>
                                  patchBudget({
                                    ...budget,
                                    [k]: e.target.value === '' ? '' : Number(e.target.value),
                                  }),
                              }),
                            ),
                          ),
                          section === 'collect' &&
                            !target &&
                            h(
                              'label',
                              { className: 'lwiki-config-field' },
                              '观测有效期（小时）',
                              h('input', {
                                className: 'lwiki-input',
                                type: 'number',
                                min: 1,
                                max: 720,
                                placeholder: '跟随工作区',
                                value: draft.expiry ?? '',
                                onChange: (e) =>
                                  setDraft({
                                    ...draft,
                                    expiry: e.target.value === '' ? undefined : Number(e.target.value),
                                  }),
                              }),
                            ),
                          sub('运行中的任务保留启动时的参数。超出预算会保留已提交的检查点。'),
                        ),
                ),
              ),
              h(
                'div',
                { className: 'lwiki-actions' },
                error && h('span', { role: 'alert', className: 'lwiki-fail-title' }, error),
                button('取消', closeCreate, false, saving),
                button(kb ? '保存并关闭' : '创建知识库', saveSettings, true, saving || !name.trim()),
              ),
              () => {
                if (!saving) closeCreate()
              },
              true,
            )
          : null

      const bindDrawer = binding && kb
        ? sideDrawer(
            'lwiki-kn-bind-title',
            '绑定数据源',
            h(
              'div',
              { className: 'lwiki-kn-bind-form' },
              error&&sub(error),
              sub('先选要绑定的数据源，再设置名称、授权和范围。连接可在数据源设置中维护。仅绑定允许交给当前模型处理的资料。'),
              !choice
                ? h(
                    'div',
                    null,
                    sources.length
                      ? h(
                          'div',
                          { className: 'lwiki-grid' },
                          ...sources.map((row) => {
                            const taken = boundSourceIds.has(String(row.id))
                            return cards.sourceCard(row, {
                              collectLabel: taken ? '已绑定' : row.type,
                              collectTone: taken ? 'ok' : undefined,
                              detail: [row.host, row.database].filter(Boolean).join(' / '),
                              disabled: taken,
                              pressed: false,
                              onOpen: () => chooseSource(row),
                            })
                          }),
                        )
                      : sub('还没有可绑定的 MySQL 或 MongoDB 连接。也可以绑定本地文档或源码目录。'),
                    h(
                      'div',
                      { className: 'lwiki-type-grid', style: { marginTop: 12 } },
                      h(
                        'button',
                        { type: 'button', className: 'lwiki-type', onClick: () => chooseFile('doc') },
                        h('b', null, '业务文档'),
                        sub('绑定一个本地目录中的业务文档'),
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'lwiki-type', onClick: () => chooseFile('code') },
                        h('b', null, '项目源码'),
                        sub('绑定一个本地目录中的项目源码'),
                      ),
                    ),
                  )
                : h(
                    'div',
                    { className: 'lwiki-kn-bind-form' },
                    button('重新选择', () => {
                      setChoice('')
                      setInput({})
                      setTables([])
                    }),
                    h('input', {
                      className: 'lwiki-input',
                      placeholder: '数据源名称',
                      value: input.name || '',
                      onChange: (e) => bindForm('name', e.target.value),
                    }),
                    input.datasourceId
                      ? h(
                          'div',
                          { className: 'lwiki-kn-bind-form' },
                          h(
                            'div',
                            { className: 'lwiki-kn-bind-grants' },
                            checkBox('domain', '允许读取低基数原值（基础脱敏）'),
                            input.type === 'mysql' && checkBox('allowQuery', '允许已审核的单源问数'),
                          ),
                          h(
                            'div',
                            { className: 'lwiki-filters' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'lwiki-chip',
                                'aria-pressed': input.mode === 'selected' ? 'true' : 'false',
                                onClick: () => {
                                  bindForm('mode', 'selected')
                                  if (!tables.length && input.datasourceId) loadTables(input.datasourceId)
                                },
                              },
                              '指定表或集合',
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'lwiki-chip',
                                'aria-pressed': input.mode === 'all' ? 'true' : 'false',
                                onClick: () => bindForm('mode', 'all'),
                              },
                              '当前数据库全部可见表',
                            ),
                          ),
                          input.mode === 'selected' && tablesBusy ? sub('正在列出可选表…') : null,
                          input.mode === 'selected' && !tablesBusy && !tables.length
                            ? button('列出可选表', () => loadTables(input.datasourceId))
                            : null,
                          input.mode === 'selected' &&
                            h(
                              'div',
                              { className: 'lwiki-kn-tables' },
                              ...tables.map((table) =>
                                h(
                                  'label',
                                  { key: table, className: 'lwiki-kn-check' },
                                  h('input', {
                                    type: 'checkbox',
                                    checked: (input.tables || []).includes(table),
                                    onChange: (e) =>
                                      bindForm(
                                        'tables',
                                        e.target.checked
                                          ? [...(input.tables || []), table]
                                          : (input.tables || []).filter((item) => item !== table),
                                      ),
                                  }),
                                  table,
                                ),
                              ),
                            ),
                        )
                      : h('input', {
                          className: 'lwiki-input',
                          placeholder: '授权目录绝对路径',
                          value: input.root || '',
                          onChange: (e) => bindForm('root', e.target.value),
                        }),
                  ),
            ),
            h(
              'div',
              { className: 'lwiki-actions' },
              button('取消', closeBind),
              choice &&
                button(
                  '保存绑定',
                  () =>
                    act(async () => {
                      await command('bind', { input })
                      closeBind()
                    }),
                  true,
                  !bindReady,
                ),
            ),
            closeBind,
          )
        : null
      const coverageSummary = (s) =>
        s &&
        h(
          'div',
          { className: 'lwiki-kn-notes' },
          owner!=='global' && s.dimensions && h('div',{className:'lwiki-quality'},
            ...Object.entries({structure:'结构清点',semantic:'语义解释',analysis:'测量处置',understanding:'整体理解'}).map(([key,title])=>{
              const d=s.dimensions[key]
              if(!d)return null
              return h('div',{key},
                h('strong',null,title),
                h('span',null,d.pending?'待处理 '+d.pending+' / '+d.total:d.total?'已处置 '+d.total+' 项':'暂无核验项'),
                sub([d.explained>0&&'已解释 '+d.explained,d.refuted>0&&'已反驳 '+d.refuted,d.material>0&&'资料不足 '+d.material,d.technical>0&&'技术统计 '+d.technical].filter(Boolean).join(' · ')))
            })),
          sub(
            '成功读取 ' +
              (s.read ?? 0) +
              ' / ' +
              (s.assets ?? 0) +
              (owner === 'global' ? ' 个数据源' : ' 项资产'),
          ),
          sub(
            '基础画像 ' +
              (s.fields ?? 0) +
              ' 个字段 · 全列统计 ' +
              (s.verifiedFields ?? 0) +
              ' 个 · 仅条件或组合验证 ' +
              (s.conditionalFields ?? 0) +
              ' 个 · 有明确解释依据 ' +
              (s.explainedFields ?? 0) +
              ' 个',
          ),
          s.interpretedMeasurements != null && sub('已复核的测量解释 '+s.interpretedMeasurements+' · 仅技术测量 '+s.measurementsOnly),
          sub('有粒度说明的资产 '+(s.explained??0)+' / '+(s.profiles??0)+' · 使用检查 '+(s.usageChecks??0)+' · 理解与核验缺口 '+(s.understandingGaps??0)),
          sub(
            '有注释 ' +
              (s.declaredFields ?? 0) +
              ' · 有复核推断 ' +
              (s.inferredFields ?? 0) +
              ' · 完成检查 ' +
              (s.verifiedChecks ?? 0) +
              ' · 待处理或受阻 ' +
              (s.blockedChecks ?? 0),
          ),
          owner === 'global' &&
            sub(
              '跨源候选 ' +
                (s.crossCandidates ?? 0) +
                ' · 实测 ' +
                (s.crossMeasurements ?? 0) +
                ' · 跨源结论 ' +
                (s.crossClaims ?? 0),
            ),
          sub('关系目标已定位 ' + (s.resolvedRelations ?? 0) + ' · 待核实 ' + (s.unresolvedRelations ?? 0)),
          s.crossNote && sub(s.crossNote),
          s.proposed != null &&
            sub(
              '本轮候选 ' +
                s.proposed +
                ' · 复核 ' +
                s.reviewed +
                ' · 准入 ' +
                s.accepted +
                ' · 新增 ' +
                s.newClaims,
            ),
          sub('有事实依据的资产 ' + (s.explained ?? 0) + ' / ' + (s.profiles ?? 0) + ' 个数据库对象'),
          sub(
            '本轮观测 ' +
              (s.observed ?? 0) +
              ' · 复用 ' +
              (s.reused ?? 0) +
              ' · 失败测量 ' +
              (s.failedMeasurements ?? 0),
          ),
          sub('事实 ' + (s.facts ?? 0) + ' · 推断 ' + (s.inferences ?? 0) + ' · 待查 ' + (s.gaps ?? 0)),
        )
      const gapList = (details) => {
        const groups = new Map()
        const names = new Map(details.evidence.map((e) => [e.id, e.asset]))
        for (const gap of details.gaps) {
          const asset = gap.asset || names.get(gap.ref) || gap.refs?.map((id) => names.get(id)).find(Boolean)
          const key = asset || (gap.source ? label(gap.source) : '其他待核验项')
          if (!groups.has(key)) groups.set(key, new Map())
          const reasons = groups.get(key)
          const reason = String(gap.reason || '未核验')
          reasons.set(reason, (reasons.get(reason) || 0) + 1)
        }
        return [...groups].map(([asset, reasons]) =>
          h(
            'details',
            { key: asset },
            h('summary', null, asset + ' · ' + reasons.size + ' 种待查原因'),
            ...[...reasons].map(([text, n]) => h('p', { key: text, className: 'lwiki-meta' }, text + (n > 1 ? '（' + n + ' 次）' : ''))),
          ),
        )
      }
      const pageForField = (asset, path) =>
        allPages.find((p) =>
          p.facts.some((x) => x.model?.mappings?.some((m) => m.ref === asset && (m.paths ?? []).includes(path))),
        )
      const fieldList = (items) =>
        items.map((p) => {
          const rows = p.fields.filter((f) =>
            [p.asset, f.path, f.priority, f.reason]
              .join(' ')
              .toLowerCase()
              .includes(quality.trim().toLowerCase()),
          )
          return rows.length
            ? h(
                'details',
                { key: p.ref, open: !!quality },
                h('summary', null, p.asset + ' · ' + rows.length + ' 个字段'),
                ...rows.map((f) => {
                  const page = pageForField(p.ref, f.path)
                  const field = outline.assets.find(o=>o.ref===p.ref)?.paths.find(o=>!o.structural && o.data.path===f.path)
                  return h(
                    'button',
                    {
                      type: 'button',
                      key: f.path,
                      className: 'lwiki-kn-field',
                      disabled: !field&&!page,
                      onClick: () => openTopic(field?'@node/'+field.id:page.id,true,page?.id),
                    },
                    h('b', null, f.path),
                    sub(f.verified ? '全列统计' : f.conditionalOnly ? '条件验证' : '基础画像'),
                    sub(
                      [
                        f.status === 'empty asset' ? '空资产' : '',
                        f.declared ? '有注释' : '',
                        f.explained ? '定义已核实' : '',
                        f.inferred ? '有推断' : '',
                        f.priority && (f.hypothesisVerified?'重点假设已验证':'重点假设缺少有效验证'),
                        f.reason,
                        page ? '章节 ' + page.title : '',
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  )
                }),
              )
            : null
        })
      const receipt = (e) => {
        const d = e.data || {}
        return h(
          'div',
          { key: e.id, className: 'lwiki-kn-receipt' },
          h('b', null, e.asset),
          ...(e.observation?.boundaries??[]).map(x=>sub([label(x.owner),
            ({'mysql-snapshot':'MySQL 一致读','mongo-snapshot':'MongoDB 快照',window:'时间窗口 · 可能含并发变更'})[x.mode]??'来源观测',
            new Date(x.at).toLocaleString(),x.ended&&'至 '+new Date(x.ended).toLocaleTimeString()].filter(Boolean).join(' · '))),
          sub((e.observation?.at || e.at || '') + ' · ' + (d.method || d.kind || e.kind || '')),
          d.rows != null && sub('总行数 ' + d.rows + (d.sampled != null ? ' · 抽样 ' + d.sampled : '')),
          d.field && sub('字段 ' + d.field),
          d.checked != null && sub(receiptSummary({...d,terminal:d.scope?.terminal})),
          d.scope?.grain && sub(d.scope.grain==='element'?'按展开元素核验':'按记录核验'),
          d.nonNull != null && sub('非空 ' + d.nonNull),
          d.distinct != null && sub('不同值 ' + d.distinct),
          d.window && sub('窗口 ' + d.window),
          d.i != null &&
            sub(
              '两端不同键 ' +
                d.a +
                ' / ' +
                d.b +
                ' · 交集 ' +
                d.i +
                ' · 命中 ' +
                (d.matchedLeft ?? '—') +
                ' / ' +
                (d.matchedRight ?? '—') +
                ' · 连接行数 ' +
                d.joinRows,
            ),
          d.selected != null && sub('筛选后 ' + d.selected + ' 行'),
          Array.isArray(d.values) && d.values.length
            ? sub('值域 ' + d.values.slice(0, 8).map((v) => (Array.isArray(v.value) ? v.value[1] : v.value)).join('、'))
            : null,
          Array.isArray(d.fragments) && d.fragments[0]?.text
            ? h('p', { className: 'lwiki-meta' }, String(d.fragments[0].text).slice(0, 240))
            : null,
        )
      }
      const stateLabel = (r) =>
        r.status === 'running' && !activeIds.has(r.id)
          ? r.latestStage ? '已中断 · 已阶段发布' : '已中断 · 未发布'
          : r.status === 'partial' && r.unchanged
            ? '保留上版 · 需要重验'
            : r.status === 'partial' && r.release
              ? '已发布 · 有待核验项'
              : ({
                  done: r.unchanged ? '已完成 · 沿用上版' : '已发布',
                  paused: r.latestStage ? '已暂停 · 已阶段发布' : '已暂停 · 未发布',
                  running: '运行中',
                  failed: '失败',
                  cancelled: '已取消',
                }[r.status] ?? r.status)
      const baseName = status?.base?.name ?? catalogue.find((b) => b.id === kb)?.name ?? ''
      const available = gate?.participants ?? []
      const openCompile = (force = false) => {
        setError('')
        setNotice('')
        setConfirm({ kind: 'compile', force: force === true, selected: available.map((b) => b.id) })
      }
      const selected = available.filter((b) => confirm?.selected?.includes(b.id))
      const compileDialog =
        confirm?.kind === 'compile' && status
          ? overlay(
              'lwiki-kn-compile',
              '全局编译 · ' + baseName,
              h(
                'div',
                { className: 'lwiki-config-content' },
                h('strong', null, '本次编译范围 · 已选 ' + selected.length + ' / ' + available.length),
                sub(gate?.reason || '启动时锁定所选单源版本。采集中的内容在下次编译时纳入。'),
                ...bound.map((b) => {
                  const ready = available.some((x) => x.id === b.id)
                  const version = status.heads[b.id]
                  return h(
                    'label',
                    { key: b.id, className: 'lwiki-kn-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: ready && confirm.selected.includes(b.id),
                      disabled: !ready,
                      onChange: (e) =>
                        setConfirm({
                          ...confirm,
                          selected: e.target.checked
                            ? [...confirm.selected, b.id]
                            : confirm.selected.filter((id) => id !== b.id),
                        }),
                    }),
                    b.name +
                      ' · ' +
                      (ready
                        ? version.slice(0, 8)
                        : !b.available
                          ? '连接不可用'
                          : version
                            ? '需重新采集'
                            : '尚未发布'),
                  )
                }),
                error && sub(error),
              ),
              h(
                'div',
                { className: 'lwiki-actions' },
                button('取消', () => setConfirm(null)),
                !gate?.ready &&
                  button('管理数据源', () => {
                    setConfirm(null)
                    openPane('sources')
                  }),
                button(
                  occupied('global') ? '正在编译' : '开始全局编译',
                  () => {
                    setConfirm(null)
                    return start(
                      'global',
                      undefined,
                      confirm.force,
                      selected.map(({ id, version }) => ({ id, version: version ?? status.heads[id] })),
                    )
                  },
                  true,
                  !gate?.ready || !selected.length || occupied('global'),
                ),
              ),
              () => setConfirm(null),
            )
          : null

      const drawerBody = !drawer
        ? null
        : drawer.op==='trace'?h(TraceList,{trace:drawer,read:traceDetail})
        : drawer.from
          ? h(
              'div',
              null,
              drawer.reobserved?.length > 0 && sub('已重新观测 ' + drawer.reobserved.length + ' 条结论'),
              sub(drawer.from.slice(0, 8) + ' → ' + drawer.to.slice(0, 8)),
              ...['added', 'removed'].map((k) =>
                h(
                  'div',
                  { key: k },
                  h('b', null, k === 'added' ? '新增' : '移除'),
                  ...drawer[k].flatMap((p) =>
                    [...p.facts, ...p.inferences].map((x) =>
                      h('p', { key: x.id }, p.title + ' · ' + (x.nature === 'inferred' ? '[推断] ' : '') + x.text),
                    ),
                  ),
                ),
              ),
            )
          : h(
              'div',
              null,
              drawer.parent&&button('返回来源列表',()=>setDrawer(drawer.parent)),
              drawer.claim?.assertion?.text&&drawer.claim.interpreted&&sub('测量结果 · '+drawer.claim.assertion.text),
              drawer.invalidation && sub('已失效 · ' + drawer.invalidation.reason),
              drawer.claim &&
                h(
                  'div',
                  { className: 'lwiki-kn-receipt' },
                  h('p', null, drawer.claim.statement?.text || drawer.claim.text),
                  sub(
                    [
                      natureLabel[drawer.claim.statement?.nature || drawer.claim.nature],
                      drawer.claim.statement?.scope,
                      drawer.claim.observedAt ? new Date(drawer.claim.observedAt).toLocaleString() : '',
                      drawer.active ? '当前有效' : '仅供追溯',
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                ),
              drawer.claim?.review &&
                h(
                  'div',
                  { className: 'lwiki-kn-receipt' },
                  sub('复核理由 · ' + (drawer.claim.review.reason || '')),
                  sub('反例检查 · ' + (drawer.claim.review.countercheck || '')),
                ),
              drawer.ontology &&
                h(
                  'div',
                  { className: 'lwiki-kn-receipt' },
                  h('b', null, drawer.ontology.concept?.name || '对象'),
                  sub(
                    [drawer.ontology.identity?.namespace, drawer.ontology.identity?.grain, drawer.ontology.identity?.identity]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                  ...(drawer.ontology.mappings ?? []).map((m) =>
                    sub([m.asset, ...(m.paths ?? []), m.condition].filter(Boolean).join(' · ')),
                  ),
                ),
              ...[...(drawer.evidence ?? []), ...(drawer.data ? [drawer] : [])].map(receipt),
              h('details', null, h('summary', null, '技术记录与引用'), code({...drawer,parent:undefined})),
            )
      const confirmDialog = confirm?.kind === 'compile' ? compileDialog : confirm
        ? overlay(
            'lwiki-kn-confirm',
              confirm.kind === 'revoke' ? '撤销数据源授权' : '回滚到该版本',
            h(
              'p',
              { className: 'lwiki-intro' },
              confirm.kind === 'revoke'
                ? '撤销后，该数据源的已发布结论将不再进入当前阅读范围。'
                : '回滚会新建一个版本，并重新检查当前授权与证据是否仍有效。',
            ),
            h(
              'div',
              { className: 'lwiki-actions' },
              button('取消', () => setConfirm(null)),
              button(
                '确认',
                async () => {
                  const pending = confirm
                  setConfirm(null)
                  if (pending.kind === 'revoke') {
                    await command('revoke', { owner: pending.id })
                    trigger()
                    if (creating) {
                      const overrides={...draft.overrides};delete overrides[pending.id]
                      setDraft({...draft,overrides})
                    }
                    if(owner===pending.id)leaveDetail()
                  } else {
                    const target = pending.owner || owner
                    await command('rollback', { version: pending.id, expected: status.heads[target], owner: target })
                    trigger()
                    changeOwner(target)
                    setPane('wiki')
                    setPickedRun('')
                  }
                },
                true,
              ),
            ),
            () => setConfirm(null),
          )
        : null
      const cardMenu = (id, items) =>
        h(
          React.Fragment,
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'lwiki-icon-btn lwiki-more',
              'data-lwiki-menu': 'true',
              'aria-label': dict('more'),
              'aria-expanded': menuId === id ? 'true' : 'false',
              onClick: (event) => {
                event.stopPropagation()
                setMenuId(menuId === id ? null : id)
              },
            },
            '…',
          ),
          menuId === id
            ? h(
                'div',
                { className: 'lwiki-menu', 'data-lwiki-menu': 'true' },
                ...items,
              )
            : null,
        )
      const menuItem = (text, onClick, danger = false, disabled = false) =>
        h(
          'button',
          {
            type: 'button',
            className: danger ? 'lwiki-menu-item lwiki-menu-danger' : 'lwiki-menu-item',
            disabled,
            onClick: () => {
              setMenuId(null)
              onClick()
            },
          },
          text,
        )
      const libraryTask = (snap, id) => snap?.tasks?.length === 1 && snap.tasks[0].knowledgeBaseId === id ? snap.tasks[0] : null
      const releaseHold = (holdRef) => {
        const current = holdRef.current
        holdRef.current = null
        if (current) {
          try {
            current.release()
          } catch {
            /* 连接已经放下 */
          }
        }
      }
      const closeLead = () => {
        releaseHold(leadHold)
        setLeadView(null)
        setLeadTab('chat')
      }
      const closeAside = () => {
        releaseHold(asideHold)
        setAsideView(null)
      }
      const dropLeadHover = () => {
        const pending = hoverRef.current
        if (pending?.timer) clearTimeout(pending.timer)
        if (pending?.leave) clearTimeout(pending.leave)
        hoverRef.current = null
        setHoverCard((current) => (current === null ? current : null))
      }
      const armLeadHover = (entry, node) => {
        const pending = hoverRef.current
        if (pending?.timer) clearTimeout(pending.timer)
        if (pending?.leave) clearTimeout(pending.leave)
        const show = () => {
          if (node && node.isConnected === false) return
          const place = leadCardCanAnchor()
            ? { anchor: '--lwiki-lead' }
            : placeLeadCard(
                node.getBoundingClientRect(),
                { width: window.innerWidth, height: window.innerHeight },
                { width: 244, height: cardRef.current?.offsetHeight || 0 },
              )
          hoverRef.current = { entry, node, timer: null, leave: null }
          setHoverCard({ entry, place })
        }
        if (pending?.node && hoverCard) {
          show()
          return
        }
        const timer = setTimeout(show, 500)
        hoverRef.current = { entry, node, timer, leave: null }
      }
      const endLeadHover = () => {
        const pending = hoverRef.current
        if (!pending) return
        if (pending.timer) clearTimeout(pending.timer)
        pending.timer = null
        if (pending.leave) clearTimeout(pending.leave)
        pending.leave = setTimeout(dropLeadHover, 80)
      }
      const retainLeadSession = (entry) => {
        const childSessionId = typeof entry === 'string' ? entry : entry?.sessionId
        const parentSessionId = typeof entry === 'string' ? watchSession : entry?.parentSessionId || watchSession
        const mode = typeof entry === 'string' ? undefined : entry?.mode
        if (!childSessionId || !parentSessionId || !mode) return null
        if (typeof SessionProvider !== 'function' || typeof renderSlot !== 'function' || typeof ctx.sessions?.retain !== 'function') {
          setError('知识库页里暂时打不开这段对话')
          return null
        }
        let reference
        try {
          reference = ctx.sessions.retain(
            { parentSessionId, childSessionId, mode },
            {
              source: 'controllerOperation',
              facets: { conversation: true },
            },
          )
        } catch (e) {
          setError(e.message)
          return null
        }
        return {
          reference,
          label: typeof entry === 'string' ? childSessionId : entry?.label || childSessionId,
          parentSessionId,
          childSessionId,
          mode,
        }
      }
      const showLead = (entry) => {
        const next = retainLeadSession(entry)
        if (!next) return
        const previous = leadHold.current
        leadHold.current = next.reference
        try {
          previous?.release?.()
        } catch {
          /* 连接已经放下 */
        }
        setLeadTab('chat')
        setLeadView(next)
        setActivityOpen(false)
      }
      const showAside = (entry) => {
        const next = retainLeadSession(entry)
        if (!next) return
        const previous = asideHold.current
        asideHold.current = next.reference
        try {
          previous?.release?.()
        } catch {
          /* 连接已经放下 */
        }
        setAsideView(next)
        setActivityOpen(false)
      }
      const jobBaseId = task => task.knowledgeBaseId
      const runningTasks = (status?.tasks ?? []).filter(t=>jobBaseId(t)===kb)
      const watchSession = knowledgeWatchSession(runningTasks, kb)
      const children = runningTasks.flatMap(t=>t.children ?? []).join(',')
      useEffect(() => {
        if (!watchSession) {
          setLeadEntries([])
          return undefined
        }
        const owned = new Set(children.split(','))
        const prepared = new Set()
        const watched = new Map()
        const prepare = () => {
          const sessions = ctx.sessions
          if (typeof sessions?.refreshProjections !== 'function') return
          const snapshot = sessions.list?.getSnapshot?.()
          const ids = [watchSession]
          for (const entry of leadEntriesOf(ctx, watchSession)) {
            if (!owned.has(entry.sessionId)) continue
            if (entry.activity === 'running') ids.push(entry.sessionId)
          }
          for (const parentId of ids) {
            if (!parentId || prepared.has(parentId)) continue
            const state = snapshot?.projectionsBySession?.[parentId]?.state
            if (state === 'ready' || state === 'error') continue
            prepared.add(parentId)
            Promise.resolve(sessions.refreshProjections(parentId)).catch(() => {})
          }
        }
        const read = () => {
          const entries = leadEntriesOf(ctx, watchSession).filter(x=>owned.has(x.sessionId))
          setLeadEntries((current) => (sameLeadEntries(current, entries) ? current : entries))
          syncAgentWatch(ctx, watched, entries)
        }
        prepare()
        read()
        const source = ctx.sessions?.list
        if (!source?.subscribe) {
          return () => {
            releaseAgentWatch(watched)
          }
        }
        let listFlushQueued = false
        let disposed = false
        const flushListWatch = () => {
          if (disposed) return
          listFlushQueued = false
          prepare()
          read()
        }
        const unsubscribe = source.subscribe(() => {
          if (listFlushQueued) return
          listFlushQueued = true
          queueMicrotask(flushListWatch)
        })
        return () => {
          disposed = true
          unsubscribe()
          releaseAgentWatch(watched)
        }
      }, [kb, watchSession, children])
      useEffect(() => {
        if (!activityOpen) return undefined
        const onDown = (event) => {
          const target = event.target
          if (activityRef.current?.contains(target)) return
          if (target instanceof Element && target.closest('.lwiki-session-panel, .lwiki-lead-card')) return
          dropLeadHover()
          setActivityOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [activityOpen])
      useEffect(() => {
        releaseHold(leadHold)
        releaseHold(asideHold)
        setLeadView(null)
        setLeadTab('chat')
        setAsideView(null)
        setActivityOpen(false)
      }, [kb])
      useLayoutEffect(() => {
        if (!hoverCard || hoverCard.place?.anchor) return
        const anchor = hoverRef.current?.node
        const cardNode = cardRef.current
        if (!anchor || !cardNode) return
        const place = placeLeadCard(
          anchor.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
          { width: 244, height: cardNode.offsetHeight },
        )
        if (place.left === hoverCard.place?.left && place.top === hoverCard.place?.top) return
        setHoverCard((current) => (current ? { ...current, place } : current))
      }, [hoverCard])
      const visibleLeads = (leadEntries ?? []).filter(entry=>runningTasks.some(t=>t.children?.includes(entry.sessionId)))
      const activity = createActivityPanel({
        t: dict,
        leads: visibleLeads,
        tasks: runningTasks,
        canOpen: typeof SessionProvider === 'function' && typeof renderSlot === 'function' && typeof ctx.sessions?.retain === 'function',
        onOpenLead: showLead,
        onOpenAside: showAside,
        onCancelTask: cancelTask,
        CloseIcon,
        unfoldLeads,
        onToggleUnfold: () => setUnfoldLeads((value) => !value),
        onHoverLead: armLeadHover,
        onLeaveLead: endLeadHover,
        hoverSessionId: hoverCard?.place?.anchor ? hoverCard.entry?.sessionId : undefined,
      })
      const floatingLead = hoverCard ? activity.detail(hoverCard.entry, { ...hoverCard.place, ref: cardRef }) : null
      const floatingLeadNode =
        floatingLead && typeof createPortal === 'function' ? createPortal(floatingLead, document.body) : floatingLead
      const canEmbed = typeof SessionProvider === 'function' && typeof renderSlot === 'function'
      const detailColumn =
        leadView && canEmbed
          ? h(
              'div',
              { className: 'lwiki-detail' },
              h(
                'header',
                { className: 'lwiki-conv-head' },
                h(
                  'div',
                  { className: 'lwiki-conv-title' },
                  h(
                    'nav',
                    { className: 'lwiki-conv-crumbs', 'aria-label': dict('sessionHierarchy') },
                    h(
                      'button',
                      { type: 'button', className: 'lwiki-conv-crumb', onClick: closeLead },
                      catalogue.find((b) => b.id === kb)?.name || '知识库',
                    ),
                    h('span', { className: 'lwiki-conv-sep', 'aria-hidden': 'true' }, '/'),
                    h('span', { className: 'lwiki-conv-current' }, leadView.label || dict('subagentChat')),
                  ),
                ),
                h(
                  'div',
                  { className: 'lwiki-conv-tabs', role: 'tablist' },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      className: 'lwiki-conv-tab',
                      'aria-selected': leadTab === 'chat' ? 'true' : 'false',
                      onClick: () => setLeadTab('chat'),
                    },
                    dict('viewChat'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      className: 'lwiki-conv-tab',
                      'aria-selected': leadTab === 'trajectory' ? 'true' : 'false',
                      onClick: () => setLeadTab('trajectory'),
                    },
                    dict('viewTrajectory'),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'lwiki-conv-body' },
                h(LeadConversation, {
                  SessionProvider,
                  renderSlot,
                  session: leadView.reference,
                  variant: 'main',
                  view: leadTab,
                }),
              ),
            )
          : null
      const asideColumn =
        asideView && canEmbed
          ? h(
              'aside',
              { className: 'lwiki-side', 'aria-label': asideView.label || dict('subagentChat') },
              h(
                'div',
                { className: 'lwiki-side-tab' },
                h('span', { className: 'lwiki-side-title' }, asideView.label || dict('subagentChat')),
                h(
                  'button',
                  { type: 'button', className: 'lwiki-icon-btn', 'aria-label': dict('close'), onClick: closeAside },
                  h(CloseIcon),
                ),
              ),
              h(
                'div',
                { className: 'lwiki-side-body' },
                h(LeadConversation, {
                  SessionProvider,
                  renderSlot,
                  session: asideView.reference,
                  variant: 'embedded',
                  view: 'chat',
                }),
              ),
            )
          : null
      return h(
        'div',
        { className: 'lwiki' },
        h(
          'div',
          { className: 'lwiki-stage' },
          h(
            'div',
            { className: 'lwiki-stage-main' },
            detailColumn ||
              h(
                React.Fragment,
                null,
        h(
          'header',
          { className: 'lwiki-top' },
          h(
            'div',
            { className: 'lwiki-title-row' },
            kb
              ? h(
                  'nav',
                  { className: 'lwiki-nav', 'aria-label': '知识库' },
                  h('button', { type: 'button', className: 'lwiki-back', onClick: leaveLibrary }, '知识库'),
                  h('span', { className: 'lwiki-nav-sep', 'aria-hidden': 'true' }, '/'),
                  owner !== 'global'
                    ? h('button', { type: 'button', className: 'lwiki-back', onClick: leaveDetail }, baseName)
                    : h('span', { className: 'lwiki-nav-current' }, baseName),
                  owner !== 'global' && h('span', { className: 'lwiki-nav-sep', 'aria-hidden': 'true' }, '/'),
                  owner !== 'global' && h('span', { className: 'lwiki-nav-current' }, label(owner)),
                )
              : h('span', { className: 'lwiki-nav-current' }, '知识库'),
            h('div', { className: 'lwiki-title-actions' },
              h(
                'span',
                { className: 'lwiki-activity', ref: activityRef },
                activity.toggle({ open: activityOpen, onToggle: () => setActivityOpen((open) => !open) }),
              ),
              kb && status && h('button',{type:'button',className:'lwiki-icon-btn',title:'知识库设置','aria-label':'知识库设置',
                onClick:()=>openSettings(owner==='global'?'info':'collect',owner==='global'?'':owner)},h(GearIcon)),
              kb && status && (occupied(owner)
                ? button(owner==='global'?'编译中 ↗':'采集中 ↗',()=>openPane('runs'))
                : owner==='global' ? button('全局编译',()=>openCompile(),true,!available.length)
                : button('采集',()=>start(owner),true,!currentBinding?.available)),
            ),
          ),
          kb &&
            h(
              'div',
              { className: 'lwiki-tabs', role: 'tablist', 'aria-label': '库内视图' },
              ...(owner==='global'?[
                ['wiki','全局 Wiki'], ['sources','数据源'],
                ['versions','全局版本'], ['runs','编译记录'],
              ]:[['wiki','单源知识'],['coverage','采集质量'],['versions','单源版本'],['runs','采集记录']]).map(([id, name]) =>
                h(
                  'button',
                  {
                    key: id,
                    type: 'button',
                    role: 'tab',
                    className: 'lwiki-tab',
                    'aria-selected': pane === id || (owner==='global' && pane==='coverage' && id==='wiki') ? 'true' : 'false',
                    onClick: () => openPane(id),
                  },
                  name,
                  id === 'sources' && status?.bindings?.some((b) => !status.heads[b.id])
                    ? h('span', { className: 'lwiki-tab-mark', 'data-tone': 'warn', 'aria-hidden': 'true' })
                    : null,
                ),
              ),
            ),
        ),
        h(
          'div',
          { className: 'lwiki-main lwiki-kn-main' },
          error && h('p', { className: 'lwiki-fail-title', role: 'alert' }, error),
          notice && sub(notice),
          !kb &&
            h(
              'div',
              { className: 'lwiki-scroll' },
              catalogue.length === 0
                ? h('p', { className: 'lwiki-empty' }, error ? '打开一个会话后即可查看知识库。' : '还没有知识库')
                : null,
              h(
                'div',
                { className: 'lwiki-grid' },
                ...catalogue.map((base) => {
                  const snap = summaries[base.id]
                  const count = snap?.bindings?.length ?? 0
                  return cards.baseCard(base, {
                    task: libraryTask(snap, base.id),
                    sourceLabel: snap ? '数据源 ' + count + (snap.tasks?.length > 1 ? ' · 运行中 ' + snap.tasks.length : '') : '数据源',
                    metaLabel: snap?.heads?.global ? '全局版 '+snap.heads.global.slice(0,8) : '尚未发布',
                    foot: snap?.base?.settings?.description || pendingFoot(snap) || (count ? '已发布单源 '+snap.bindings.filter(b=>snap.heads[b.id]).length+' / '+count : '尚未绑定数据源'),
                    onOpen: () => act(() => enterBase(base.id)),
                  })
                }),
                addCard('新建知识库', () => {
                  openSettings()
                }),
              ),
            ),
          kb && pane === 'wiki' && status && (!view?.version ? emptyWiki() :
            h('div',{className:'lwiki-kn-stage'},
              newVersion &&
                h(
                  'div',
                  { className: 'lwiki-actions' },
                  sub('新版本 ' + newVersion.slice(0, 8) + ' 已发布'),
                  button('阅读新版', () => changeOwner(owner), true),
                ),
              view?.history && sub('历史快照，仅用于追溯。可能包含已过期、已修订或撤回的结论。'),
              !!view?.affected?.length && h('details', { className:'lwiki-kn-past' },
                h('summary',null,'历史结论 · 已失效或待核验 ' + view.affected.length + ' 条'),
                sub('以下内容仅供追溯，已从当前问答和执行依据中排除。'),
                ...view.affected.map(x=>h('div',{key:x.id,className:'lwiki-kn-claim'},
                  h('strong',null,x.state==='invalid'?'已失效':'待核验'),
                  sub([x.at && new Date(x.at).toLocaleString(),x.reason,'原版本 '+x.version.slice(0,8)].filter(Boolean).join(' · ')),
                  h('p',null,x.text),
                  button('原始依据',()=>showDetail('explain',{owner,version:x.version,id:x.id})),
                  x.correction ? button('更正依据',()=>showDetail('explain',{owner:x.source,version:x.sourceVersion,id:x.correction}))
                    : x.refs?.[0] && button('反证回执',()=>showDetail('evidence',{owner:x.source,version:x.sourceVersion,id:x.refs[0]}))
                ))),
              !!view?.limited && sub('本版有 ' + view.limited + ' 条结论因授权、采集版本或证据有效期受限。'),
              h('div',{className:'lwiki-browser lwiki-kn-reader','data-dir':directory},
                catalogTree(),
                h('div',{className:'lwiki-kn-paper'},
                  h('div',{className:'lwiki-kn-tools'},
                    h('button',{type:'button',className:'lwiki-icon-btn lwiki-kn-wide',title:directory==='closed'?'展开目录':'收起目录',
                      'aria-label':directory==='closed'?'展开目录':'收起目录',onClick:()=>setDirectory(v=>v==='closed'?'auto':'closed')},h(ColumnsIcon)),
                    h('button',{type:'button',className:'lwiki-chip lwiki-kn-small',onClick:()=>setDirectory('open')},'目录'),
                    trail.length>0 && trail.at(-1).topic!=='@overview' && button('返回',goBack),
                    (orderedPages.length>0||outline.objects.size>0) && special?.[0]!=='@overview' && button('业务全景',()=>{ setQuery(''); setHits(null); setShowPast(false); setTrail([]); openTopic('@overview',false) }),
                    version && button('返回当前版本',()=>changeOwner(owner)),
                    h('button',{type:'button',className:'lwiki-chip',title:'查看版本',onClick:()=>openPane('versions')},'版本 '+view.version.slice(0,8)),
                    !version && owner==='global' && !!updates.size && button('来源有更新',()=>openCompile()),
                    h('span',{style:{flex:1}}),
                    h('button',{type:'button',className:'lwk-source-tool',title:'查看当前内容的来源与复核记录',onClick:()=>traceScope()},h(ReaderIcon),'溯源'),
                    h('button',{type:'button',className:'lwiki-icon-btn',title:'构建质量','aria-label':'构建质量',onClick:()=>openPane('coverage')},h(TraceIcon))),
                  h('div',{className:'lwiki-pane',key:currentPage?.id??special?.[0]??'empty'},
                    special ? h('article',{className:'lwiki-article'},

                      breadcrumbs(),
                      h('h2',{className:'lwiki-article-title'},special[1]),
                      activeBranch ? h(WikiLanding,{outline,branch:activeBranch,open:openTopic,prose,unfinished:view.unfinished}) :
                      activeObject||outline.facets.some(([id])=>id===special[0]) ? h(OntologyPage,{outline,node:activeObject,open:openTopic,prose,
                        issues:view.catalog?.issues,label,predicateLabel,origin:contextChapter?.page.id===viaPage?contextChapter:null,
                        section:special[0],tab:objectTab,switchTab:setObjectTab,usage:usageCard,
                        renderClaim:xs=>bySection(xs,owner==='global')}) : overview)
                    : currentPage ? articleOf(currentPage)
                    : h('div',{className:'lwiki-kn-empty'},sub('没有匹配的主题'),button('显示全部主题',()=>{setQuery('');setShowPast(false)})))),
                directory==='open' && h('button',{type:'button',className:'lwiki-kn-scrim','aria-label':'关闭目录',onClick:()=>setDirectory('auto')})))),
          kb && !status && sub('正在读取知识库…'),
          kb &&
            pane === 'sources' &&
            status &&
            h(
              'div',
              { className: 'lwiki-scroll' },
              !status.bindings.length && h('p', { className: 'lwiki-empty' }, '还没有绑定数据源。连接可在数据源设置中维护。'),
              h(
                'div',
                { className: 'lwiki-grid' },
                ...status.bindings.map((b) =>
                  h(
                    'div',
                    { key: b.id, className: 'lwiki-kn-source' },
                    cards.sourceCard(
                      {
                        id: b.id,
                        name: b.name,
                        type: b.type,
                        connection: { status: b.available ? 'ok' : 'failed' },
                      },
                      {
                        collectLabel: sourceState(b.id),
                        collectTone: occupied(b.id) ? 'active'
                          : sourceState(b.id).startsWith('已发布') ? 'ok' : 'warn',
                        detail: [b.type==='mysql'?'MySQL':b.type==='mongodb'?'MongoDB':'文件',scopeText(b),
                          !b.available?'连接不可用':status.heads[b.id]?(status.compiledInputs?.[b.id]===status.heads[b.id]?'已编入全局版':'待编译'):''].filter(Boolean).join(' · '),
                        progress: taskOf(b.id),
                        onOpen: () => openDetail(b.id),
                        menu: cardMenu(b.id, [
                          menuItem('采集', () => start(b.id), false, !b.available || occupied(b.id)),
                          menuItem('采集设置', () => openSettings('collect',b.id)),
                          menuItem('撤销', () => setConfirm({ kind: 'revoke', id: b.id }), true),
                        ]),
                      },
                    ),
                  ),
                ),
                addCard('绑定数据源', openBind),
              ),
            ),
          kb && pane === 'coverage' && status &&
            h(
              'div',
              { className: 'lwiki-scroll' },
              owner==='global' && button('返回全局 Wiki',()=>openPane('wiki')),
              version && button('返回当前版本',()=>changeOwner(owner)),
              sub('核对本次发布读取的表、集合与字段，检查仍需验证的内容。'),
              details
                ? h(
                    'div',
                    null,
                    h('h3', null, owner==='global'?'覆盖与待查项':'采集质量与待确认项'),
                    !details.complete && sub('部分数据源不可用，已隐藏相关覆盖、审计与缺口。'),
                    coverageSummary(details.summary),
                    sub(
                      '重点字段 ' +
                        (details.summary?.priorityFields ?? 0) +
                        ' · 尚无全列统计 ' +
                        (details.summary?.pendingFields ?? 0),
                    ),
                    !!details.work?.length &&
                      h(
                        'details',
                        null,
                        h('summary', null, '核验记录 · ' + details.work.length + ' 项'),
                        ...details.work.map((t) =>
                          h(
                            'div',
                            { key: t.id, className: 'lwiki-kn-field' },
                            h(
                              'b',
                              null,
                              [t.plan.left, t.plan.right]
                                .filter(Boolean)
                                .map(
                                  (end) =>
                                    (details.evidence.find((e) => e.id === end.ref)?.asset ?? '数据源') +
                                    '.' +
                                    end.keys.join('+'),
                                )
                                .join(' ↔ '),
                            ),
                            sub(workLabel[t.plan.op] ?? t.plan.op),
                            sub((workState[t.state] ?? t.state) + (t.reason ? ' · ' + t.reason : '')),
                            t.observed &&
                              sub(
                                '交集 ' +
                                  t.observed.intersection +
                                  ' 键 · 命中 ' +
                                  t.observed.matchedLeft +
                                  ' / ' +
                                  t.observed.matchedRight +
                                  ' 行 · 连接 ' +
                                  t.observed.joinRows +
                                  ' 行',
                              ),
                            t.semanticStatus && sub(t.semanticStatus),
                          ),
                        ),
                      ),
                    !!details.attempts?.length &&
                      h(
                        'details',
                        null,
                        h('summary', null, '补证与退回 · ' + details.attempts.length + ' 次'),
                        ...details.attempts.map((t) =>
                          sub('第 ' + t.round + ' 轮 · ' + t.reason + ' · 新增测量 ' + t.measures + ' · 提出 ' + t.proposed),
                        ),
                      ),
                    !!details.rounds?.length &&
                      h(
                        'details',
                        null,
                        h('summary', null, '探索轮次 · ' + details.rounds.length),
                        ...details.rounds.map((t) =>
                          sub(
                            '第 ' +
                              t.round +
                              ' 轮 · 新增测量 ' +
                              t.measures +
                              ' · 提出 ' +
                              t.proposed +
                              ' · 复核 ' +
                              t.reviewed +
                              ' · 准入 ' +
                              (t.accepted ?? 0),
                          ),
                        ),
                      ),
                    details.failures.length
                      ? h(
                          'details',
                          null,
                          h('summary', null, '失败测量 · ' + details.failures.length + ' 项'),
                          ...details.failures.map((f) =>
                            h(
                              'div',
                              { key: f.id, className: 'lwiki-kn-receipt' },
                              h('b', null, f.op + ' · ' + f.reason),
                              sub('回执 ' + f.id.slice(0, 8) + ' · ' + new Date(f.at).toLocaleString()),
                              sub(f.retryable ? '可再次补证' : '检查权限或执行条件后再试'),
                              ...f.endpoints.map((x) => sub(x.keys.join(' + '))),
                            ),
                          ),
                        )
                      : null,
                    h('input', {
                      className: 'lwiki-input',
                      value: quality,
                      placeholder: '筛选资产、字段或核验原因',
                      onChange: (e) => setQuality(e.target.value),
                    }),
                    ...fieldList(details.fields ?? []),
                    ...gapList(details),
                    h('details', null, h('summary', null, '测量与复用统计'), code(details.summary)),
                    h('details', null, h('summary', null, '范围处置'), code(details.coverage)),
                    details.gaps.length > 0 &&
                      h('details', null, h('summary', null, '完整待查记录与引用'), code(details.gaps)),
                    h('details', null, h('summary', null, '加工审计'), code(details.audit)),
                    !!details.evidence.length &&
                      h(
                        'details',
                        null,
                        h('summary', null, '证据回执 · ' + details.evidence.length + ' 项'),
                        ...details.evidence.map((e) =>
                          h(
                            'div',
                            { key: e.id, className: 'lwiki-actions' },
                            button(e.asset, () => showDetail('evidence', { id: e.id, version: view.version })),
                            sub(e.kind + ' · ' + e.at),
                          ),
                        ),
                      ),
                  )
                : sub(!view ? '正在读取版本…' : !view.version ? '当前范围尚无发布记录。构建或编译完成后，这里会列出已读资产和待查字段。' : '正在读取资产核验记录…'),
            ),
          kb && pane==='runs' && status && h('div',{className:'lwiki-scroll',key:owner+'-runs'},
              scopedRuns.length===0&&sub(owner==='global'?'暂无编译记录':'暂无采集记录'),
              !!pickedRun&&!selectedRun&&button('记录未加载，返回最近任务',()=>setPickedRun('')),
              selectedRun&&scopedRuns.length>1&&h('details',{className:'lwiki-run-history'},
                h('summary',null,'切换任务 · '+new Date(selectedRun.started).toLocaleString()+' · '+stateLabel(selectedRun)),
                h('div',{className:'lwiki-filters'},
                ...scopedRuns.map(r=>h('button',{key:r.id,type:'button',className:'lwiki-chip','aria-pressed':r===selectedRun,
                  onClick:()=>setPickedRun(r.id)},new Date(r.started).toLocaleString()+' · '+stateLabel(r))))),
              selectedRun?.inputs&&sub('本次输入 · '+Object.entries(selectedRun.inputs).map(([src,version])=>label(src)+' '+version.slice(0,8)).join(' / ')),
              selectedRun&&h(ExecutionTree,{key:kb+selectedRun.id+JSON.stringify(bound.map(b=>[b.rev,b.available])),run:selectedRun,active:activeIds.has(selectedRun.id),
                command,label,phaseLabel,workLabel,openVersion}),
              h('details',null,h('summary',null,'任务操作与待处理变化'),
                button('重新探索',()=>owner==='global'?openCompile(true):start(owner,null,true),false,occupied(owner)),
                button('创建备份',async()=>setNotice('备份已校验 '+(await command('backup')))),
                ...outstanding.filter(item=>owner==='global'||item.owner===owner).map(item=>sub(item.text))),
              status.runs.length >= limit &&
                limit < 1000 &&
                button('加载更多历史', () => setLimit(Math.min(1000, limit + 60))),
              ...scopedRuns.filter(r=>r===selectedRun)
                .map((r) =>
                  h(
                    'div',
                    { key: r.id, className: 'lwiki-kn-bind' },
                    h(
                      'div',
                      { className: 'lwiki-toolbar' },
                      h('b', null, label(r.owner)),
                      h('span', null, stateLabel(r)),
                      sub((phaseLabel[r.phase] ?? r.phase) + ' · ' + runElapsed(r)),
                      activeIds.has(r.id) && taskOf(r.owner) && button('取消本次任务', () => cancelTask(taskOf(r.owner))),
                      (r.release||r.latestStage||r.unchanged)&&button('查看版本',()=>openVersion(r.release||r.latestStage||r.unchanged)),
                      r.stageNumber > 0 && sub('本轮已发布 '+r.stageNumber+' 版'+(r.latestStage && !r.release?' · 可阅读与导出':'')),
                      r.release && sub('版本 ' + r.release.slice(0, 8)),
                      r.retryOf && sub('续自 ' + r.retryOf.slice(0, 8)),
                      sub(new Date(r.started).toLocaleString()),
                      !occupied(r.owner) && (r.owner === 'global' ? status.preflight?.ready : bound.some(b=>b.id===r.owner && b.available)) &&
                        ['running', 'paused', 'partial', 'cancelled'].includes(r.status) &&
                        button(r.resumable ? (r.release ? '继续补证' : '从检查点恢复') : '重新规划', () => !r.resumable && r.owner==='global' ? openCompile() : start(r.owner, r.resumable ? r.id : undefined)),
                    ),
                    h('details',null,h('summary',null,'执行统计与核验工单'),
                      r.summary?.observations>0 && sub('本轮观测 '+r.summary.observations+' 次 · 每次独立读取'),
                      r.rejectedPlans > 0 && sub('跳过 '+r.rejectedPlans+' 项不合规测量，已保留合格计划'),
                      r.firstUsableAt && sub('首次可用 '+new Date(r.firstUsableAt).toLocaleTimeString()),
                      r.summary?.reviewBatches > 0 && sub('复核 ' + r.summary.reviewBatches + ' 批'),
                      r.summary?.reviewedPages != null && sub('综合撰写 ' + r.summary.reviewedPages + ' 页'),
                      r.summary?.pagesToRewrite > 0 && sub('待重写 ' + r.summary.pagesToRewrite + ' 页'),
                      r.cost?.waitMs > 1000 && sub('资源等待 ' + runDuration(r.cost.waitMs)),
                      r.cost?.sourceMs > 1000 && sub('来源读取 ' + runDuration(r.cost.sourceMs)),
                      r.cost?.writingMs > 1000 && sub('撰写与校对 ' + runDuration(r.cost.writingMs)),
                    r.checks &&
                      sub(
                        '计划检查 ' +
                          r.checks.scheduled +
                          ' · 已处理 ' +
                          r.checks.processed +
                          ' · 受阻 ' +
                          r.checks.blocked +
                          ' · 剩余 ' +
                          (r.checks.scheduled - r.checks.processed - r.checks.blocked),
                      ),
                    r.progressInfo &&
                      sub('已完成 ' + r.progressInfo.round + ' 轮 · 余下探索项 ' + r.progressInfo.remaining +
                        (r.progressInfo.repairs != null ? ' · 其中待补证 ' + r.progressInfo.repairs : '')),
                    !!r.reviewProgress && r.reviewProgress.total > r.reviewProgress.reviewed &&
                      sub('尚有 ' + (r.reviewProgress.total - r.reviewProgress.reviewed) + ' 条候选未复核，未计入已发布事实。'),
                    r.elapsed && sub('累计执行 '+runDuration(r.elapsed.activeMs)+' · 总历时 '+runDuration(r.elapsed.elapsedMs)+
                      ' · 暂停间隔 '+runDuration(r.elapsed.pausedMs)+' · '+r.elapsed.attempts+' 次尝试'),
                    r.attemptsLog?.length>1 && h('details',null,h('summary',null,'历次执行与复用'),
                      ...r.attemptsLog.map((a,i)=>sub('第 '+(i+1)+' 次 · '+runDuration(a.cost.ms)+
                        ' · 等待 '+runDuration(a.cost.waitMs??0)+' · 复用 '+(a.cost.reusedSubmissions??0)+
                        ' · 局部重试 '+(a.cost.itemRetries??0)))),
                    !!Object.keys(r.timings ?? {}).length &&
                      h('details', null, h('summary', null, '各阶段耗时（已结束的会话）'),
                        ...Object.entries(r.timings).map(([phase,t]) => sub((phaseLabel[phase] ?? phase) + ' · ' +
                          runDuration(t.ms) + ' · ' + t.calls + ' 次会话 · ' + t.actions + ' 次工具调用'))),
                    r.reviewProgress && sub('复核进度 ' + r.reviewProgress.reviewed + ' / ' + r.reviewProgress.total),
                    r.cost &&
                      sub(
                        '探索与复核 ' +
                          r.cost.calls +
                          ' 次 · 写作 ' +
                          (r.cost.writing ?? 0) +
                          ' 次 · 流式扫描 ' +
                          (r.cost.scanned ?? 0) +
                          ' 行 · 阶段输入输出 ' +
                          Math.ceil(((r.cost.inputBytes ?? 0) + (r.cost.outputBytes ?? 0)) / 1024) +
                          ' KB',
                      ),
                    r.cost &&
                      r.budget &&
                      sub(
                        '探索调用 ' +
                          r.cost.actions +
                          ' / ' +
                          r.budget.actions +
                          ' · 数据源读取 ' +
                          r.cost.reads +
                          ' / ' +
                          r.budget.reads,
                      ),
                    r.error && sub(r.error === 'cancelled' ? '任务已取消' : pendingText(r.error)),
                    r.work?.length
                      ? h(
                          'details',
                          null,
                          h('summary', null, '核验工单 · ' + r.work.length + (r.checks?.scheduled > r.work.length ? ' / ' + r.checks.scheduled : '')),
                          ...r.work.map((item) =>
                            sub(
                              (workLabel[item.op] ?? item.op ?? '检查') +
                                ' · ' +
                                (workState[item.state] ?? item.state) +
                                (item.reason ? ' · ' + item.reason : ''),
                            ),
                          ),
                        )
                      : null,
                    coverageSummary(r.summary)),
                  ),
                ),
            ),
          kb && pane==='versions' && status && h('div',{className:'lwiki-scroll'},
              !status.history.some(r=>r.owner===owner)&&sub('暂无发布记录'),
              status.history.length>=limit&&limit<1000&&button('加载更多历史',()=>setLimit(Math.min(1000,limit+60))),
              ...status.history.filter(r=>r.owner===owner).map((r) =>
                  h(
                    'div',
                    { key: r.id, className: 'lwiki-toolbar' },
                    sub(label(r.owner) + ' · ' + new Date(r.at).toLocaleString()),
                    r.run && button('执行记录',()=>{setPane('runs');setPickedRun(r.run)}),
                    button(r.id.slice(0, 8), () => {
                      closeDrawer()
                      setPickedRun('')
                      if (r.owner !== owner) changeOwner(r.owner)
                      setPane('wiki')
                      setNewVersion('')
                      setTopic('')
                      setQuery('')
                      setView(null)
                      setVersion(r.id)
                    }),
                    status.heads[r.owner] !== r.id &&
                      button('对比当前版', async () =>
                        showDetail('diff', { version: r.id, against: status.heads[r.owner], owner: r.owner }),
                      ),
                    status.heads[r.owner] !== r.id &&
                      button('回滚', () => setConfirm({ kind: 'rollback', id: r.id, owner: r.owner }), false, occupied(r.owner)),
                  ),
                ),
            ),
          ),
              ),
            ),
          asideColumn,
        ),
        activityOpen ? h('div', { className: 'lwiki-session-panel' }, activity.popover()) : null,
        floatingLeadNode,
        drawer &&
          !binding &&
          sideDrawer(
            'lwiki-kn-drawer',
            drawer.from ? '版本差异' : drawer.op==='trace'?'知识溯源':'证据核对',
            drawerBody,
            null,
            closeDrawer,
          ),
        createDialog,
        bindDrawer,
        confirmDialog,
      )
    }


    function databasesOf(catalog, fallback) {
      const map = new Map()
      for (const group of catalog?.groups ?? []) {
        const name = group.kind === 'database' ? String(group.id) : String(group.id ?? '').split('.')[0]
        if (!name) continue
        const row = map.get(name) ?? {
          id: name,
          label: name,
          description: typeof group.description === 'string' ? group.description : '',
          tables: [],
        }
        if (!row.description && typeof group.description === 'string') row.description = group.description
        const schema = group.kind === 'database' ? '' : String(group.id ?? '').slice(name.length + 1)
        for (const table of group.tables ?? []) {
          if (!table?.id) continue
          row.tables.push({
            id: table.id,
            label: schema && schema !== 'public' ? `${schema}.${table.label}` : table.label,
            description: typeof table.description === 'string' ? table.description : '',
          })
        }
        map.set(name, row)
      }
      for (const sibling of catalog?.siblings ?? []) {
        const name = typeof sibling === 'string' ? sibling : sibling?.id
        const description = typeof sibling === 'object' && sibling ? String(sibling.description ?? '') : ''
        if (name && !map.has(name)) map.set(name, { id: name, label: name, description, tables: [] })
      }
      const preferred = String(fallback || catalog?.database || '')
      return [...map.values()].map((row) => ({ ...row, isDefault: row.id === preferred }))
    }

    function scopeFromCatalog(catalog, fallback, savedTables) {
      const rows = databasesOf(catalog, fallback)
      const saved = Array.isArray(savedTables) ? savedTables : []
      if (saved.length > 0) {
        const savedSet = new Set(saved)
        const chosen = []
        const tables = []
        for (const row of rows) {
          const hit = row.tables.filter((table) => savedSet.has(table.id)).map((table) => table.id)
          if (hit.length === 0) continue
          chosen.push(row.id)
          tables.push(...hit)
        }
        if (chosen.length > 0) return { chosen, tables }
      }
      const preferred = rows.find((row) => row.isDefault) ?? null
      return { chosen: preferred ? [preferred.id] : [], tables: preferred ? preferred.tables.map((table) => table.id) : [] }
    }

    function configFingerprint(form) {
      return [form.type, String(form.host ?? '').trim(), String(form.port ?? '').trim(), String(form.database ?? '').trim(), form.username ?? '', form.password ?? ''].join('\0')
    }

    function sameSet(left, right) {
      if (left.length !== right.length) return false
      const seen = new Set(left)
      return right.every((id) => seen.has(id))
    }

    function connectionFields(fields) {
      return {
        name: String(fields.name ?? '').trim(),
        type: fields.type,
        host: String(fields.host ?? '').trim(),
        port: Number(fields.port),
        database: String(fields.database ?? '').trim(),
        username: fields.username ?? '',
        password: fields.password ?? '',
      }
    }

    /**
     * 知识库主面板。
     *
     * SessionProvider / renderSlot 由框架注入：只有当宿主页面声明了
     * `scope: 'session'` 的子 slot（见 main 注册里的 children）时它们才存在，
     * 缺省时知识库功能照常可用，只是不能内嵌子代理对话。
     */
    /**
     * 与宿主对话页同一套阶段判断。选择器只返回稳定的原始值：
     * 把整份快照交回去时，每次推送都是新对象，useSyncExternalStore 会同步重绘，
     * 嵌套超过 50 层就是 React #185（Maximum update depth exceeded）。
     * @param {object} props 会话 slot 的标准 props
     * @returns {{ phase: string, hero: boolean }}
     */
    function sessionShellKey(session) {
      if (!session) return ''
      return `${session.blank ? 1 : 0}${session.awaitingFirstTurn ? 1 : 0}${session.running ? 1 : 0}${session.promptAttempted ? 1 : 0}${session.openState || ''}`
    }
    function conversationActiveKey(conversation) {
      return (conversation?.activeTargets?.size ?? 0) > 0 ? '1' : '0'
    }
    function summaryBlankSelector(sessionId) {
      let selector = summaryBlankSelectors.get(sessionId)
      if (selector) return selector
      selector = (state) => state.byId[sessionId]?.blank
      summaryBlankSelectors.set(sessionId, selector)
      return selector
    }
    function phaseFromShell(shell, activeKey, summaryBlank) {
      const present = shell !== ''
      const blank = present && shell.charAt(0) === '1'
      const awaiting = present && shell.charAt(1) === '1'
      const running = present && shell.charAt(2) === '1'
      const attempted = present && shell.charAt(3) === '1'
      const openState = present ? shell.slice(4) : ''
      const active = activeKey === '1' || (!blank && !awaiting) || running
      const shellPhase = active ? 'active' : attempted ? 'engaging' : 'blank'
      const settling = shellPhase === 'blank' && openState === 'loading' && summaryBlank !== true
      const hero = shellPhase === 'blank' && (openState === 'open' || summaryBlank === true)
      return { phase: settling ? 'settling' : hero ? 'hero' : 'active', hero }
    }
    function wikiConversationPhase(props) {
      return phaseFromShell(
        props.useSession(sessionShellKey),
        props.useConversation(conversationActiveKey),
        props.useSessions(summaryBlankSelector(props.sessionId)),
      )
    }
    function ignoreWorkspaceSelected() {}
    // 必须是函数声明。页面槽位的 effect 会在工厂还没跑到后面的 const 时就渲染主栏，
    // const 组件会落在暂时性死区里：Cannot access 'LeadConversation' before initialization。
    function LeadConversation(props) {
      return h(props.SessionProvider, { session: props.session },
        props.renderSlot('wiki.subagent.conversation', { variant: props.variant, view: props.view }))
    }
    function Panel({ ctx, t, mode = 'base', SessionProvider, renderSlot }) {
      const [tab, setTab] = useState('wiki')
      const [bases, setBases] = useState([])
      const hidingBases = useRef(new Set())
      const [baseId, setBaseId] = useState(null)
      const [sources, setSources] = useState([])
      const [materials, setMaterials] = useState([])
      const [pages, setPages] = useState([])
      const [proposals, setProposals] = useState([])
      const [page, setPage] = useState(null)
      const [tracePick, setTracePick] = useState({ spanId: '', tab: 'overview' })
      const [traceRun, setTraceRun] = useState('')
      const [traceOpen, setTraceOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const noticeTimer = useRef(0)
      const flashNotice = (text) => {
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
        setNotice(text)
        noticeTimer.current = window.setTimeout(() => {
          setNotice('')
          noticeTimer.current = 0
        }, 2000)
      }
      useEffect(() => () => {
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
      }, [])
      const [busy, setBusy] = useState('')
      const [editingId, setEditingId] = useState(null)
      const [showForm, setShowForm] = useState(false)
      const [showCreate, setShowCreate] = useState(false)
      const [baseDraft, setBaseDraft] = useState(emptyBase)
      const [wizardStep, setWizardStep] = useState('type')
      const [syncNow, setSyncNow] = useState(false)
      const [form, setForm] = useState(blank)
      const [catalog, setCatalog] = useState({ groups: [], siblings: [], database: '' })
      const [picked, setPicked] = useState([])
      const [chosenDbs, setChosenDbs] = useState([])
      const [dbMenu, setDbMenu] = useState(null)
      const [dbDraft, setDbDraft] = useState([])
      const [verifiedKey, setVerifiedKey] = useState('')
      const [savedProbe, setSavedProbe] = useState(null)
      const [attempt, setAttempt] = useState(null)
      const [baseline, setBaseline] = useState(null)
      const [followDefault, setFollowDefault] = useState(false)
      const [scopeError, setScopeError] = useState('')
      const [scopeBusy, setScopeBusy] = useState(false)
      const [ownTasks, setOwnTasks] = useState([])
      // 本知识库的 lead 子代理（采集/编译时由宿主 spawn）。
      const [leadEntries, setLeadEntries] = useState([])
      const [leadView, setLeadView] = useState(null)
      const [leadTab, setLeadTab] = useState('chat')
      const [asideView, setAsideView] = useState(null)
      const leadHold = useRef(null)
      const asideHold = useRef(null)
      const releaseHold = (holdRef) => {
        const current = holdRef.current
        holdRef.current = null
        if (current) {
          try { current.release() } catch { /* 连接已经放下 */ }
        }
      }
      const closeLead = () => {
        releaseHold(leadHold)
        setLeadView(null)
        setLeadTab('chat')
      }
      const closeAside = () => {
        releaseHold(asideHold)
        setAsideView(null)
      }
      // 活动面板的展开状态：默认收起，只在用户点击时展开。
      const [activityOpen, setActivityOpen] = useState(false)
      const [unfoldLeads, setUnfoldLeads] = useState(false)
      const activityRef = useRef(null)
      const hoverRef = useRef(null)
      const cardRef = useRef(null)
      const [hoverCard, setHoverCard] = useState(null)
      const dropLeadHover = () => {
        const pending = hoverRef.current
        if (pending?.timer) clearTimeout(pending.timer)
        if (pending?.leave) clearTimeout(pending.leave)
        hoverRef.current = null
        setHoverCard((current) => (current === null ? current : null))
      }
      // 与 HoverCard 相同：停留 500ms 才打开；已经打开时相邻行立即切换。
      // 指针离开行后留 80ms，避免从一行挪到下一行时卡片闪一下。
      const armLeadHover = (entry, node) => {
        const pending = hoverRef.current
        if (pending?.timer) clearTimeout(pending.timer)
        if (pending?.leave) clearTimeout(pending.leave)
        const show = () => {
          if (node && node.isConnected === false) return
          const place = leadCardCanAnchor()
            ? { anchor: '--lwiki-lead' }
            : placeLeadCard(
              node.getBoundingClientRect(),
              { width: window.innerWidth, height: window.innerHeight },
              { width: 244, height: cardRef.current?.offsetHeight || 0 },
            )
          hoverRef.current = { entry, node, timer: null, leave: null }
          setHoverCard({ entry, place })
        }
        if (pending?.node && hoverCard) {
          show()
          return
        }
        const timer = setTimeout(show, 500)
        hoverRef.current = { entry, node, timer, leave: null }
      }
      const endLeadHover = () => {
        const pending = hoverRef.current
        if (!pending) return
        if (pending.timer) clearTimeout(pending.timer)
        pending.timer = null
        if (pending.leave) clearTimeout(pending.leave)
        pending.leave = setTimeout(dropLeadHover, 80)
      }
      useEffect(() => {
        if (!activityOpen) return undefined
        const onDown = (event) => {
          const target = event.target
          if (activityRef.current?.contains(target)) return
          if (target instanceof Element && target.closest('.lwiki-session-panel, .lwiki-lead-card')) return
          dropLeadHover()
          setActivityOpen(false)
        }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          dropLeadHover()
          setActivityOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
        }
      }, [activityOpen])
      useEffect(() => {
        if (!activityOpen) dropLeadHover()
        return () => {
          const pending = hoverRef.current
          if (pending?.timer) clearTimeout(pending.timer)
          if (pending?.leave) clearTimeout(pending.leave)
        }
      }, [activityOpen])
      // 锚点定位会跟着行走。坐标回退要自己听滚动和尺寸。
      useEffect(() => {
        if (!hoverCard || hoverCard.place?.anchor) return undefined
        const sync = () => {
          const anchor = hoverRef.current?.node
          const entry = hoverRef.current?.entry
          if (!anchor || !entry || anchor.isConnected === false) {
            dropLeadHover()
            return
          }
          const place = placeLeadCard(
            anchor.getBoundingClientRect(),
            { width: window.innerWidth, height: window.innerHeight },
            { width: 244, height: cardRef.current?.offsetHeight || 0 },
          )
          setHoverCard((current) => {
            if (!current || current.place?.anchor) return current
            if (current.place?.left === place.left && current.place?.top === place.top) return current
            return { entry, place }
          })
        }
        window.addEventListener('scroll', sync, true)
        window.addEventListener('resize', sync)
        return () => {
          window.removeEventListener('scroll', sync, true)
          window.removeEventListener('resize', sync)
        }
      }, [hoverCard !== null && !hoverCard.place?.anchor])
      useLayoutEffect(() => {
        if (!hoverCard || hoverCard.place?.anchor) return
        const anchor = hoverRef.current?.node
        const cardNode = cardRef.current
        if (!anchor || !cardNode) return
        const place = placeLeadCard(
          anchor.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
          { width: 244, height: cardNode.offsetHeight },
        )
        if (place.left === hoverCard.place?.left && place.top === hoverCard.place?.top) return
        setHoverCard((current) => (current ? { ...current, place } : current))
      }, [hoverCard])
      // 列表页要画出每个库自己的进度。数据来自侧栏那份任务快照，不借用当前打开库的 job。
      const [runs, setRuns] = useState(() => navSnapshot.tasks ?? [])
      useEffect(() => {
        const sync = (next) => setRuns(next?.tasks ?? [])
        navListeners.add(sync)
        setRuns(navSnapshot.tasks ?? [])
        return () => { navListeners.delete(sync) }
      }, [])
      useEffect(() => retainNavWatch(ctx), [])
      // 完成提示的唯一来源：宿主持久化的 marks 记录。角标全部由它推导，不再各处 set。
      const [marks, setMarks] = useState([])
      const [view, setView] = useState(null)
      const [materialFilter, setMaterialFilter] = useState('all')
      const [materialFocus, setMaterialFocus] = useState(null)
      const [openNodes, setOpenNodes] = useState({})
      const [scopeOpen, setScopeOpen] = useState({})
      const [sourceMode, setSourceMode] = useState('existing')
      const [confirm, setConfirm] = useState(null)
      const [settingsId, setSettingsId] = useState(null)
      const [settingsSection, setSettingsSection] = useState('sources')
      const [settingsDraft, setSettingsDraft] = useState({ name: '', description: '' })
      const [createSection, setCreateSection] = useState('info')
      const [menuId, setMenuId] = useState(null)
      const [browse, setBrowse] = useState('columns')
      const [wikiGroup, setWikiGroup] = useState(null)
      const [materialGroup, setMaterialGroup] = useState(null)
      // 别的库的任务不能驱动这一页的进度和 tab。
      const runningTasks = (ownTasks ?? []).filter((item) => item?.status === 'running' && (!baseId || item.knowledgeBaseId === baseId))
      const compileTask = runningTasks.find((item) => item.kind === 'compile') ?? null
      const compileLive = Boolean(compileTask)
      const collectJobOf = (id) => runningTasks.find((item) => item.kind === 'collect' && Number(item.datasourceId) === Number(id)) ?? null
      // 四处角标全部由这一个纯函数推导，渲染路径里不再有任何 set。
      const derived = deriveMarks({ tasks: runningTasks, marks, base: baseId ? (bases.find((item) => item.id === baseId) ?? null) : null })
      const fail = (err) => setError(messageOf(err, t))
      const cancelTask = (knowledgeBaseId, datasourceId) => {
        const id = knowledgeBaseId || baseId || ''
        const ds = Number.isInteger(datasourceId) ? datasourceId : undefined
        call(ctx, `/wiki ${JSON.stringify({ op: 'taskCancel', ...(id ? { knowledgeBaseId: id } : {}), ...(ds != null ? { datasourceId: ds } : {}) })}`)
          .catch(fail)
      }
      const ownerSession = parentSessionIdOf(baseId ? bases.find((item) => item.id === baseId) : null)
      const liveParent = ownerSession || boundParents.get(baseId) || null
      if (liveParent) panelCommandSession = liveParent
      /**
       * 在这个知识库自己的父会话上跑采集或编译。
       * @param {object} base
       * @param {object} body
       * @returns {Promise<object>}
       */
      const runOnBase = async (base, body) => {
        const parent = await ensureParentSession(ctx, base)
        const cwd = cwdOf(ctx, parent)
        return callAt(ctx, parent, `/wiki ${JSON.stringify({
          ...body,
          knowledgeBaseId: base.id,
          ...(cwd ? { parentCwd: cwd } : {}),
        })}`)
      }
      /**
       * 采集/编译命令的公共范围参数。
       *
       * parentCwd 让宿主侧 spawn 子代理时沿用父会话的工作目录。
       * 少了它，子会话会落到 _no-cwd 工作区，而服务端按工作区定位会话，
       * 于是"历史加载失败 subagent/not-found"（磁盘上文件却明明存在）。
       *
       * @param {string} id 知识库 id
       * @returns {object}
       */
      const scopeOf = (id) => {
        const sessionId = sessionIdOf(ctx)
        const summary = sessionId ? ctx.sessions?.list?.getSnapshot?.()?.byId?.[sessionId] : null
        const cwd = summary?.cwd
        return { knowledgeBaseId: id, ...(typeof cwd === 'string' && cwd ? { parentCwd: cwd } : {}) }
      }
      // 处理中角标由 deriveMarks 从 job 推导，这里不再手动置位。
      const beginCollectMarks = () => {}
      const beginCompileMarks = () => {
        setMaterials((rows) => rows.map((item) => (
          item.status === 'failed'
            ? { ...item, status: 'captured', failureReason: undefined, decisionId: null }
            : item
        )))
      }
      /**
       * 把侧栏需要的两样东西推出去：完成提示 + 当前任务。
       * 转圈只看 task，数字只看 marks，两者缺一都会让侧栏显示不对。
       * @param {object[]} nextMarks 最新的 marks
       * @param {object|null} nextTask 最新的任务快照
       */
      const syncNav = (nextMarks) => {
        publishNav({ marks: nextMarks })
      }
      /** 取回持久化的完成提示。角标的唯一数据源，任何任务结束/点击后都应重新取。 */
      const reloadMarks = async () => {
        const result = await call(ctx, '/wiki {"op":"marks"}').catch(() => null)
        const next = result?.marks ?? []
        setMarks(next)
        // 侧栏在 Panel 之外，通过快照订阅拿到同一份数据。
        syncNav(next)
        return next
      }

      const load = async (id = baseId) => {
        setError('')
        const data = await takeCatalog(ctx)
        const visible = (data.bases ?? []).filter((row) => !hidingBases.current.has(row.id))
        rememberParents(visible)
        setBases(visible)
        publishNav({ tasks: liveWikiTasks(ctx.get('jobs')) })
        setSources(data.sources)
        // 任务进度只由 ctx.jobs 推送（见下面的 watchRows effect），这里不再合成第二份。
        const detail = await takeDetail(ctx, mode === 'defaults' ? null : id)
        setPages(detail.pages)
        setMaterials(detail.materials)
        setProposals(detail.proposals)
        // 角标数据：从宿主取回持久化记录，交给 deriveMarks 统一推导。
        // 渲染路径里不再有 publishNavMark / setTabMarks。
        await reloadMarks().catch(() => {})
        return detail
      }
      const reload = async (id = baseId) => {
        invalidateCatalog()
        await load(id)
      }
      useEffect(() => { load(baseId).catch(fail) }, [baseId])
      useEffect(() => () => {
        panelCommandSession = null
        if (heldForPanel) releaseHeld(heldForPanel)
        heldForPanel = null
        releaseHold(leadHold)
        releaseHold(asideHold)
      }, [])
      // 留着父会话的连接，子代理目录的后续更新才能进到列表里。
      useEffect(() => {
        if (liveParent) holdPanelSession(ctx, liveParent)
      }, [liveParent])
      // 还没有父会话的知识库（包括这次改动之前建的）打开时补一条。
      // 投影仍标着空白时，在原来的会话上再跑一轮，不另开一条。
      useEffect(() => {
        if (mode === 'defaults') return
        const base = baseId ? bases.find((item) => item.id === baseId) : null
        if (!base) return undefined
        let cancelled = false
        const recorded = parentSessionIdOf(base)
        // 不切主栏。父会话若不在知识库工作区，ensureParentSession 会换一条并收起旧行。
        ensureParentSession(ctx, base)
          .then((sessionId) => {
            if (cancelled || recorded === sessionId) return undefined
            return reload(base.id)
          })
          .catch((err) => { if (!cancelled) fail(err) })
        return () => { cancelled = true }
      }, [baseId, bases])
      // 子代理目录在知识库自己的父会话上，不在主栏正在看的那条对话上。
      useEffect(() => {
        if (!ownerSession) {
          setLeadEntries([])
          return undefined
        }
        const prepared = new Set()
        const watched = new Map()
        const prepare = () => {
          const sessions = ctx.sessions
          if (typeof sessions?.refreshProjections !== 'function') return
          const snapshot = sessions.list?.getSnapshot?.()
          const ids = [ownerSession]
          for (const entry of leadEntriesOf(ctx, ownerSession)) {
            if (entry.activity === 'running') ids.push(entry.sessionId)
          }
          for (const parentId of ids) {
            if (!parentId || prepared.has(parentId)) continue
            const state = snapshot?.projectionsBySession?.[parentId]?.state
            if (state === 'ready' || state === 'error') continue
            prepared.add(parentId)
            Promise.resolve(sessions.refreshProjections(parentId)).catch(() => {})
          }
        }
        const read = () => {
          const entries = leadEntriesOf(ctx, ownerSession)
          // elapsedMs 用 Date.now()，每次列表通知都是新数组。只在目录本身变了时写入，
          // 避免任务进行中把整页（包括正在看的子对话）跟着重绘。
          setLeadEntries((current) => sameLeadEntries(current, entries) ? current : entries)
          syncAgentWatch(ctx, watched, entries)
        }
        prepare()
        read()
        const source = ctx.sessions?.list
        if (!source?.subscribe) {
          return () => { releaseAgentWatch(watched) }
        }
        // 订阅只做读取；prepare 自身有幂等保护，不会重复发 RPC。
        // 列表通知来自宿主连接的这一轮消息，读取和留连接放到这轮返回之后。
        let listFlushQueued = false
        let disposed = false
        const flushListWatch = () => {
          if (disposed) return
          listFlushQueued = false
          prepare()
          read()
        }
        const unsubscribe = source.subscribe(() => {
          if (listFlushQueued) return
          listFlushQueued = true
          queueMicrotask(flushListWatch)
        })
        return () => {
          disposed = true
          unsubscribe()
          releaseAgentWatch(watched)
        }
      }, [baseId, ownerSession])
      useEffect(() => {
        const onBases = () => { load(baseId).catch(fail) }
        return onBasesChanged(onBases)
      }, [baseId])
      // 进度只读这个知识库父会话上的任务行。任务离开 running 之后再读 collects 和 marks。
      useEffect(() => {
        const jobs = ctx.get('jobs')
        let stop
        let cancelled = false
        let seenRunning = false
        let lastKey = ''
        const watchingSession = ownerSession
        if (!watchingSession) {
          setOwnTasks([])
          return undefined
        }
        const apply = () => {
          if (cancelled) return
          const rows = jobs?.state?.getSnapshot?.()?.rows?.[watchingSession] ?? []
          const tasks = rows
            .filter((row) => row?.kind === 'wiki-collect' || row?.kind === 'wiki-compile')
            .map((row) => taskFromJobRow(row, baseId))
            .filter(Boolean)
          const key = tasks.map((item) => `${item.id}|${item.progress}|${item.datasourceId ?? ''}`).sort().join(';')
          if (tasks.length) {
            seenRunning = true
            if (key === lastKey) return
            lastKey = key
            setOwnTasks(tasks)
            return
          }
          if (key === lastKey && !seenRunning) return
          lastKey = key
          setOwnTasks([])
          if (!seenRunning) return
          seenRunning = false
          load(baseId).catch(() => {})
        }
        if (jobs?.watchRows && watchingSession) stop = jobs.watchRows(watchingSession)
        const unsubscribe = jobs?.state?.subscribe?.(apply)
        apply()
        return () => {
          cancelled = true
          stop?.()
          unsubscribe?.()
        }
      }, [baseId, ownerSession])
      useEffect(() => {
        releaseHold(leadHold)
        releaseHold(asideHold)
        setLeadView(null)
        setLeadTab('chat')
        setAsideView(null)
      }, [baseId])
      useEffect(() => {
        if (!activityOpen && !asideView && !leadView && !view && !showForm && !showCreate && !confirm && !settingsId && !materialFocus && !page && !menuId && !traceOpen) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape' || busy !== '' || scopeBusy) return
          if (activityOpen) setActivityOpen(false)
          else if (asideView) closeAside()
          else if (leadView) closeLead()
          else if (traceOpen) setTraceOpen(false)
          else if (confirm) setConfirm(null)
          else if (showForm) closeWizard()
          else if (view) setView(null)
          else if (materialFocus) setMaterialFocus(null)
          else if (page) setPage(null)
          else if (settingsId) setSettingsId(null)
          else if (showCreate) setShowCreate(false)
          else setMenuId(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [activityOpen, asideView, leadView, view, scopeBusy, showForm, showCreate, confirm, settingsId, materialFocus, page, menuId, busy, traceOpen])
      useEffect(() => { setTraceOpen(false); setTraceRun('') }, [materialFocus, page?.slug, tab, browse])
      useEffect(() => {
        if (!menuId) return undefined
        const onPointer = (event) => {
          const target = event.target
          if (target instanceof Element && target.closest('[data-lwiki-menu]')) return
          setMenuId(null)
        }
        window.addEventListener('pointerdown', onPointer)
        return () => window.removeEventListener('pointerdown', onPointer)
      }, [menuId])
      useEffect(() => {
        if (!settingsId) return
        const found = bases.find((item) => item.id === settingsId)
        if (!found) return
        setSettingsDraft({
          name: found.name ?? '',
          description: found.description ?? '',
        })
        setSettingsSection('sources')
      }, [settingsId])
      const openPage = async (slug) => {
        setError('')
        const scope = scopeOf(baseId)
        const found = await call(ctx, `/wiki ${JSON.stringify({ op: 'page', slug, ...scope })}`)
        setPage(found.page)
      }
      const scopeRequest = useRef(0)
      const catalogLine = ({ id, inline, fields, databaseFilter }) => {
        const body = inline
          ? { op: 'catalog', ...connectionFields(fields ?? form), ...(id != null ? { id } : {}) }
          : { op: 'catalog', id }
        if (databaseFilter) body[inline ? 'databaseFilter' : 'database'] = databaseFilter
        return `/datasource ${JSON.stringify(body)}`
      }
      const loadCatalog = async ({ id, inline, fields, databaseName, savedTables, databaseFilter } = {}) => {
        const request = ++scopeRequest.current
        const used = fields ?? form
        setScopeError('')
        setCatalog({ groups: [], siblings: [], database: '' })
        setScopeBusy(true)
        try {
          const data = await call(ctx, catalogLine({ id, inline, fields: used, databaseFilter }))
          if (request !== scopeRequest.current) return null
          const next = { groups: data.groups ?? [], siblings: data.siblings ?? [], database: data.database ?? '', connectionKey: configFingerprint(used) }
          setCatalog(next)
          const scope = scopeFromCatalog(next, databaseName || data.database, savedTables)
          setChosenDbs(scope.chosen)
          setPicked(scope.tables)
          setScopeOpen(Object.fromEntries(scope.chosen.map((dbId) => [dbId, true])))
          return { tables: scope.tables }
        } catch (err) {
          setScopeError(messageOf(err, t))
          setChosenDbs([])
          setPicked([])
          setScopeOpen({})
          setDbMenu(null)
          return null
        } finally {
          setScopeBusy(false)
        }
      }
      const payload = () => connectionFields(form)
      const field = (key, label, type = 'text') => h('label', { className: 'lwiki-field' },
        h('span', { className: 'lwiki-label' }, label),
        h('input', {
          className: 'lwiki-input',
          type,
          value: form[key],
          autoComplete: type === 'password' ? 'new-password' : 'off',
          onChange: (event) => setForm({ ...form, [key]: event.target.value }),
        }),
      )
      const needle = query.trim().toLowerCase()
      const visiblePages = pages.filter((item) => !needle || `${item.title ?? ''} ${item.slug ?? ''}`.toLowerCase().includes(needle))
      const pageTypeOrder = ['entity', 'concept', 'relation', 'summary', 'index', 'synthesis', 'comparison']
      const grouped = new Map(pageTypeOrder.map((key) => [key, []]))
      for (const item of visiblePages) {
        const key = item.pageType || 'page'
        grouped.set(key, [...(grouped.get(key) ?? []), item])
      }
      for (const [key, rows] of grouped) if (rows.length === 0) grouped.delete(key)
      const body = page?.published?.body || page?.draft?.body || ''
      const cited = page?.published?.sources || page?.draft?.sources || []
      const selected = bases.find((item) => item.id === baseId) ?? null
      /**
       * 在知识库页内留住一条子代理对话。mode 用目录上的 entry.mode。
       * @param {object|string} entry
       * @returns {object|null}
       */
      const retainLead = (entry) => {
        const childSessionId = typeof entry === 'string' ? entry : entry?.sessionId
        const parentSessionId = typeof entry === 'string' ? ownerSession : (entry?.parentSessionId || ownerSession)
        const mode = typeof entry === 'string' ? undefined : entry?.mode
        if (!childSessionId || !parentSessionId || !mode) return null
        if (typeof SessionProvider !== 'function' || typeof renderSlot !== 'function' || typeof ctx.sessions?.retain !== 'function') {
          fail(new Error('知识库页里暂时打不开这段对话'))
          return null
        }
        let reference
        try {
          reference = ctx.sessions.retain({ parentSessionId, childSessionId, mode }, {
            source: 'controllerOperation',
            facets: { conversation: true },
          })
        } catch (err) {
          fail(err)
          return null
        }
        return {
          reference,
          label: typeof entry === 'string' ? childSessionId : (entry?.label || childSessionId),
          parentSessionId,
          childSessionId,
          mode,
        }
      }
      const showLead = (entry) => {
        const next = retainLead(entry)
        if (!next) return
        const previous = leadHold.current
        leadHold.current = next.reference
        try { previous?.release?.() } catch { /* 连接已经放下 */ }
        setLeadTab('chat')
        setLeadView(next)
        setActivityOpen(false)
      }
      const showAside = (entry) => {
        const next = retainLead(entry)
        if (!next) return
        const previous = asideHold.current
        asideHold.current = next.reference
        try { previous?.release?.() } catch { /* 连接已经放下 */ }
        setAsideView(next)
        setActivityOpen(false)
      }
      const settingsBase = bases.find((item) => item.id === settingsId) ?? null
      const manageBase = settingsBase ?? selected
      const boundIds = selected?.datasourceIds ?? []
      const bound = sources.filter((row) => boundIds.includes(row.id))
      const manageIds = manageBase?.datasourceIds ?? []
      const manageBound = sources.filter((row) => manageIds.includes(row.id))
      const manageAvailable = sources.filter((row) => !manageIds.includes(row.id))
      const tabs = [
        ['sources', t('sources'), bound.length],
        ['materials', t('materials'), materials.length],
        ['wiki', t('wiki'), pages.length],
        ['proposals', t('proposals'), proposals.length],
      ]
      const databaseCountText = (tables) => {
        if (!tables?.length) return t('scopeDefault')
        const names = new Set(tables.map((id) => String(id).split('.')[0]).filter(Boolean))
        return t('scopeSummary').replace('{databases}', String(names.size)).replace('{tables}', String(tables.length))
      }
      const scopeText = (id) => databaseCountText(selected?.scopes?.[String(id)]?.tables)
      const generationStatus = (item) => {
        if (item.needsCompile === true) return 'captured'
        if (item.needsCompile === false && item.artifacts?.closed?.outcome === 'closed') return 'decided'
        return item.status
      }
      const pendingCompile = materials.filter((item) => item.needsCompile === true).length
      const materialStatusOf = (item) => {
        const generation = generationStatus(item)
        if (compileLive && generation === 'captured') {
          const current = compileTask.materialId && compileTask.materialId === item.id
          const byRef = !compileTask.materialId && compileTask.message && compileTask.message === item.sourceRef
          if (current || byRef) return 'compiling'
        }
        return generation
      }
      const shownMaterials = materials.filter((item) => materialFilter === 'all' || materialStatusOf(item) === materialFilter || (materialFilter === 'captured' && materialStatusOf(item) === 'compiling'))
      const tabMarkNode = (id) => {
        const mark = derived[id]
        if (!mark) return null
        if (mark.kind === 'spinner') return h('span', { className: 'lwiki-tab-spin' }, h(SpinnerIcon, { size: 12 }))
        if (mark.kind === 'count' && mark.count > 0) {
          const text = mark.count > 99 ? '99+' : String(Math.floor(mark.count))
          return h('span', { className: 'lwiki-tab-badge', 'data-tone': mark.tone }, text)
        }
        if (mark.kind === 'tone') return h('span', { className: 'lwiki-tab-mark', 'data-tone': mark.tone })
        return null
      }
      const scopeName = (label, description) => h('span', { className: 'lwiki-scope-label' },
        h('span', null, label),
        description ? h('span', { className: 'lwiki-scope-desc', title: description }, description) : null,
      )
      const studioSections = [
        { group: t('groupBasic'), id: 'info', label: t('sectionInfo'), title: t('sectionInfo'), hint: t('sectionInfoHint') },
        { group: t('groupStore'), id: 'sources', label: t('sectionSources'), title: t('sectionSources'), hint: t('sectionSourcesHint') },
      ]
      const studio = (titleId, brand, current, setCurrent, bodyNode, foot, onClose) => {
        let seen = ''
        const nav = []
        for (const item of studioSections) {
          if (item.group !== seen) {
            seen = item.group
            nav.push(h('div', { className: 'lwiki-settings-group', key: `g:${item.group}` }, item.group))
          }
          nav.push(h('button', {
            key: item.id, type: 'button', className: 'lwiki-settings-item',
            'aria-current': current === item.id ? 'page' : undefined,
            onClick: () => setCurrent(item.id),
          }, item.label))
        }
        const active = studioSections.find((item) => item.id === current) ?? studioSections[0]
        return h('div', { className: 'lwiki-mask', onClick: () => { if (busy === '' && !scopeBusy) onClose() } },
          h('div', {
            className: 'lwiki-settings', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId,
            onClick: (event) => event.stopPropagation(),
          },
            h('aside', { className: 'lwiki-settings-nav' },
              h('div', { className: 'lwiki-settings-brand' }, brand),
              nav,
            ),
            h('div', { className: 'lwiki-settings-main' },
              h('div', { className: 'lwiki-settings-head' },
                h('div', null,
                  h('h2', { id: titleId }, active.title),
                  h('p', { className: 'lwiki-settings-sub' }, active.hint),
                ),
                h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('close'), onClick: onClose }, h(CloseIcon)),
              ),
              h('div', { className: 'lwiki-settings-body' }, bodyNode),
              foot ? h('div', { className: 'lwiki-settings-foot' }, foot) : null,
            ),
          ))
      }
      // 纯格式化能力来自 createFormatView：与 src/panel-format.js 同一套逻辑，
      // 由 test/panel-format.test.mjs 直接验证，不必启动整个面板。
      const {
        materialName, tableShort, sameTableName, ownsRelation,
        shareText, liftZeroShares, formatWhen, withoutTitle, cell, valueTable,
      } = createFormatView()
      const filesOf = (item) => {
        const evidence = item.evidence
        if (evidence?.kind !== 'db.table') {
          return [{ id: item.id, folder: t('folderOther'), title: materialName(item.sourceRef), meta: '', item, slice: 'all' }]
        }
        const table = tableShort(evidence.table)
        const files = [{ id: `${item.id}:table`, folder: t('folderTable'), title: table, meta: '', item, slice: 'table' }]
        for (const column of evidence.columns ?? []) {
          if (column.dictionary) {
            const dictTitle = (() => {
              const raw = String(column.comment ?? '').trim()
              if (!raw) return column.name
              let phrase = raw.split(/[：:]/)[0].trim().replace(/[（(].*$/, '').trim()
              if (!phrase || phrase.toLowerCase() === String(column.name).toLowerCase()) return column.name
              return phrase
            })()
            files.push({ id: `${item.id}:dict:${column.name}`, folder: t('folderDict'), title: dictTitle, meta: `${table}.${column.name}`, item, slice: 'dict', column })
          } else if (column.domain?.kind === 'values' && (column.domain.values?.length ?? 0) > 0) {
            files.push({ id: `${item.id}:domain:${column.name}`, folder: t('folderDomain'), title: `${table}.${column.name}`, meta: column.comment || '', item, slice: 'domain', column })
          }
        }
        for (const rel of evidence.relations ?? []) {
          if ((rel.verdict !== 'accepted' && rel.verdict !== 'review') || !ownsRelation(evidence.table, rel)) continue
          const title = `${tableShort(rel.fromTable)}.${rel.fromColumn} → ${tableShort(rel.toTable)}.${rel.toColumn}`
          files.push({ id: `${item.id}:link:${rel.fromColumn}:${rel.toTable}:${rel.toColumn}`, folder: t('folderLink'), title, meta: rel.verdict === 'review' ? t('reviewInProposals') : '', item, slice: 'link', rel })
        }
        for (const fk of evidence.declaredForeignKeys ?? []) {
          if (!sameTableName(fk.fromTable, evidence.table)) continue
          const title = `${tableShort(fk.fromTable)}.${(fk.fromColumns ?? []).join(',')} → ${tableShort(fk.toTable)}.${(fk.toColumns ?? []).join(',')}`
          files.push({ id: `${item.id}:fk:${title}`, folder: t('folderLink'), title, meta: '', item, slice: 'fk', fk })
        }
        return files
      }
      const openAdd = () => {
        setShowForm(true)
        setEditingId(null)
        setWizardStep('type')
        setSourceMode(mode === 'defaults' || sources.length === 0 ? 'new' : 'existing')
        setForm({ ...blank(), type: '' })
        setPicked([])
        setChosenDbs([])
        setDbMenu(null)
        setDbDraft([])
        setVerifiedKey('')
        setSavedProbe(null)
        setAttempt(null)
        setBaseline(null)
        setFollowDefault(false)
        setCatalog({ groups: [], siblings: [], database: '' })
        setScopeError('')
        setSyncNow(false)
        setError('')
      }
      const leaveBase = () => {
        setBaseId(null)
        setPage(null)
        setShowForm(false)
        setEditingId(null)
        setConfirm(null)
        setView(null)
        setNotice('')
        setMaterialFocus(null)
        setOpenNodes({})
        setSettingsId(null)
        setMenuId(null)
      }
      const collectSaved = async (row) => {
        if (!baseId) return
        setMenuId(null)
        setError('')
        setNotice('')
        try {
          beginCollectMarks()
          const base = bases.find((item) => item.id === baseId)
          const result = await runOnBase(base, { op: 'collect', datasourceId: row.id, sourceName: row.name || '' })
          adoptStartedTask(setOwnTasks, result?.task)
          invalidateCatalog()
          await load(baseId)
        } catch (err) {
          fail(err)
        }
      }
      // 采集/编译的呈现规则来自 createCollectView：数据源卡片与知识库卡片共用同一份进度口径。
      const collectView = createCollectView(t)
      // 浮层容器：忙时遮罩点击不关闭，统一在这里判断。
      const { overlay, drawer } = createOverlays({ canClose: () => busy === '' && !scopeBusy, t })
      const { typeLetter, connectLabel, connectTone } = collectView
      const activity = createActivityPanel({
        t,
        leads: leadEntries,
        tasks: runningTasks,
        canOpen: typeof SessionProvider === 'function' && typeof renderSlot === 'function' && typeof ctx.sessions?.retain === 'function',
        onOpenLead: showLead,
        onOpenAside: showAside,
        onCancelTask: (task) => cancelTask(task?.knowledgeBaseId, task?.kind === 'collect' ? task?.datasourceId : undefined),
        CloseIcon,
        unfoldLeads,
        onToggleUnfold: () => setUnfoldLeads((value) => !value),
        onHoverLead: armLeadHover,
        onLeaveLead: endLeadHover,
        hoverSessionId: hoverCard?.place?.anchor ? hoverCard.entry?.sessionId : undefined,
      })
      // 挂到 body 上，面板的 overflow 裁不到。锚点定位时贴在行的外侧，和 HoverCard compact 一样。
      const floatingLead = hoverCard ? activity.detail(hoverCard.entry, { ...hoverCard.place, ref: cardRef }) : null
      const floatingLeadNode = floatingLead && typeof createPortal === 'function'
        ? createPortal(floatingLead, document.body)
        : floatingLead
      // 状态点是纯展示元素，留在视图层。
      const statusChip = (label, tone) => h('span', { className: 'lwiki-ds-status', 'data-tone': tone || undefined },
        h('span', { className: 'lwiki-ds-dot', 'aria-hidden': 'true' }),
        h('span', null, label),
      )
      // 卡片：数据源与知识库共用 createCards 的骨架与固定行高。
      const cards = createCards({
        t,
        collectView,
        statusChip,
        onCancelTask: (task) => cancelTask(task?.knowledgeBaseId, task?.kind === 'collect' ? task?.datasourceId : undefined),
      })
      const sourceCard = cards.sourceCard
      const wizardSteps = mode === 'defaults'
        ? (sourceMode === 'edit'
          ? [['config', t('stepConfig')], ['scope', t('stepScope')]]
          : [['type', t('stepType')], ['config', t('stepConfig')], ['scope', t('stepScope')]])
        : sourceMode === 'edit'
          ? [['config', t('stepConfig')], ['scope', t('stepScope')], ['sync', t('stepSync')]]
          : sourceMode === 'existing'
            ? [['type', t('stepType')], ['scope', t('stepScope')], ['sync', t('stepSync')]]
            : [['type', t('stepType')], ['config', t('stepConfig')], ['scope', t('stepScope')], ['sync', t('stepSync')]]
      const lastStep = wizardSteps[wizardSteps.length - 1][0]
      const wizardIndex = Math.max(0, wizardSteps.findIndex(([id]) => id === wizardStep))
      const wizardBase = showCreate ? null : (settingsBase ?? selected)
      const closeWizard = async () => {
        const orphan = sourceMode === 'new' ? editingId : null
        setShowForm(false)
        setEditingId(null)
        setBaseline(null)
        setVerifiedKey('')
        setSavedProbe(null)
        setAttempt(null)
        if (orphan == null) return
        const used = bases.some((item) => (item.datasourceIds ?? []).includes(orphan))
          || baseDraft.datasourceIds.includes(orphan)
          || sources.some((row) => row.clonedFrom === orphan)
        if (used) return
        try {
          await call(ctx, `/datasource ${JSON.stringify({ op: 'remove', id: orphan })}`)
          await reload(mode === 'defaults' ? null : baseId)
        } catch (err) {
          fail(err)
        }
      }
      const rememberSource = async (id, fresh = false) => {
        if (mode === 'defaults') {
          await call(ctx, `/datasource ${JSON.stringify({ op: 'update', id, scope: { tables: picked } })}`)
          await call(ctx, catalogLine({ id, inline: false }))
          setShowForm(false)
          setEditingId(null)
          setBaseline(null)
          flashNotice(t('saved'))
          await reload(null)
          return
        }
        if (fresh) {
          await call(ctx, `/datasource ${JSON.stringify({ op: 'update', id, scope: { tables: picked } })}`)
          await call(ctx, catalogLine({ id, inline: false }))
        }
        const tables = fresh || followDefault ? [] : picked
        if (wizardBase) {
          if (!(wizardBase.datasourceIds ?? []).includes(id)) {
            await call(ctx, `/wiki ${JSON.stringify({ op: 'bind', id: wizardBase.id, datasourceId: id })}`)
          }
          await call(ctx, `/wiki ${JSON.stringify({ op: 'setScope', id: wizardBase.id, datasourceId: id, tables })}`)
          if (syncNow) {
            beginCollectMarks()
            const named = sources.find((row) => row.id === id)
            const result = await runOnBase(wizardBase, { op: 'collect', datasourceId: id, sourceName: named?.name || '' })
            adoptStartedTask(setOwnTasks, result?.task)
          }
          await reload(baseId || wizardBase.id)
        } else {
          setBaseDraft((current) => ({
            ...current,
            datasourceIds: current.datasourceIds.includes(id) ? current.datasourceIds : [...current.datasourceIds, id],
            scopes: { ...current.scopes, [id]: tables },
            collectIds: syncNow ? [...new Set([...current.collectIds, id])] : current.collectIds.filter((item) => item !== id),
          }))
          await reload(null)
        }
        setShowForm(false)
        setEditingId(null)
        setBaseline(null)
        flashNotice(t('saved'))
      }
      const takenIds = new Set(showCreate ? (baseDraft.datasourceIds ?? []) : (wizardBase?.datasourceIds ?? []))
      const configKey = configFingerprint(form)
      const connectionReady = verifiedKey !== '' && verifiedKey === configKey
      const sourceSaved = sourceMode !== 'new' && editingId != null && baseline != null
      const stepDirty = (step) => {
        if (!baseline || sourceMode === 'new') return false
        if (step === 'config') return form.name.trim() !== baseline.name || configKey !== baseline.key
        if (step === 'scope') return followDefault !== baseline.follow || !sameSet(picked, baseline.tables)
        if (step === 'sync') return syncNow !== baseline.syncNow
        return false
      }
      const passwordReady = editingId != null || form.password !== ''
      const configValid = connectionReady && passwordReady && form.name.trim() !== '' && form.host.trim() !== '' && form.database.trim() !== ''
      const scopeValid = followDefault || (chosenDbs.length > 0 && picked.length > 0)
      const stepValid = (step) => {
        if (step === 'type') return sourceMode === 'existing' ? Boolean(editingId) && !takenIds.has(editingId) : Boolean(form.type)
        if (step === 'config') return configValid
        if (step === 'scope') return scopeValid
        return true
      }
      const connectionNote = connectionReady
        ? { tone: 'ok', text: t('connectReady') }
        : attempt?.key === configKey
          ? { tone: 'error', text: attempt.error }
          : savedProbe?.key === configKey && savedProbe.status === 'failed'
            ? { tone: 'error', text: savedProbe.error || t('connectFailed') }
            : { tone: 'hint', text: t('connectRequired') }
      const kbTablesOf = (id) => (showCreate ? (baseDraft.scopes?.[id] ?? []) : ((settingsBase ?? selected)?.scopes?.[String(id)]?.tables ?? []))
      const defaultTablesOf = (id) => sources.find((row) => row.id === id)?.scope?.tables ?? []
      const enterScope = (id, fresh) => {
        if (mode === 'defaults') {
          setFollowDefault(false)
          return defaultTablesOf(id)
        }
        const kb = kbTablesOf(id)
        const follow = !fresh && kb.length === 0
        setFollowDefault(follow)
        return kb.length ? kb : (fresh ? [] : defaultTablesOf(id))
      }
      const testConnection = async () => {
        if (form.type === '' || form.host.trim() === '' || form.database.trim() === '') return
        if (editingId == null && form.password === '') return
        const key = configFingerprint(form)
        setBusy('check')
        setScopeError('')
        setError('')
        setAttempt(null)
        try {
          await call(ctx, `/datasource ${JSON.stringify({ op: 'check', ...(editingId != null ? { id: editingId } : {}), ...payload() })}`)
          setVerifiedKey(key)
        } catch (err) {
          setAttempt({ key, error: messageOf(err, t) })
        } finally {
          setBusy('')
        }
      }
      const openScopeStep = async () => {
        const hasRows = (catalog.groups?.length ?? 0) > 0 || (catalog.siblings?.length ?? 0) > 0
        if (catalog.connectionKey === configKey && hasRows) return true
        const inline = editingId == null || (baseline != null && configKey !== baseline.key)
        const savedTables = editingId == null ? (catalog.connectionKey === configKey ? picked : []) : picked
        const loaded = await loadCatalog({ id: editingId, inline, databaseName: form.database, savedTables })
        if (!loaded) return false
        if (baseline && sourceMode !== 'new' && baseline.scopeKey === baseline.key && sameSet(savedTables, baseline.tables)) {
          setBaseline((current) => current ? { ...current, tables: [...loaded.tables].sort() } : current)
        }
        return true
      }
      const saveConfig = async () => {
        if (!configValid || editingId == null) return null
        const connectionChanged = baseline != null && configKey !== baseline.key
        if (!stepDirty('config')) return { connectionChanged: false }
        await call(ctx, `/datasource ${JSON.stringify({ op: 'update', id: editingId, ...payload() })}`)
        if (connectionChanged) {
          await call(ctx, catalogLine({ id: editingId, inline: false }))
          if (mode !== 'defaults') setFollowDefault(false)
        }
        setVerifiedKey(configKey)
        setSavedProbe({ key: configKey, status: 'ok', error: '' })
        setAttempt(null)
        setBaseline((current) => ({
          name: form.name.trim(),
          key: configKey,
          tables: connectionChanged ? [] : (current?.tables ?? []),
          follow: connectionChanged && mode !== 'defaults' ? false : (current?.follow ?? followDefault),
          syncNow: current?.syncNow ?? false,
          scopeKey: current?.scopeKey ?? '',
        }))
        return { connectionChanged }
      }
      const saveScope = async (follow = followDefault) => {
        scopeRequest.current += 1
        if (!(follow || (chosenDbs.length > 0 && picked.length > 0)) || editingId == null) return false
        if (!stepDirty('scope') && follow === followDefault) return true
        const tables = follow ? [] : picked
        if (mode === 'defaults') {
          await call(ctx, `/datasource ${JSON.stringify({ op: 'update', id: editingId, scope: { tables: picked } })}`)
        } else if (wizardBase) {
          await call(ctx, `/wiki ${JSON.stringify({ op: 'setScope', id: wizardBase.id, datasourceId: editingId, tables })}`)
        } else {
          setBaseDraft((current) => ({ ...current, scopes: { ...current.scopes, [editingId]: tables } }))
        }
        setBaseline((current) => current ? { ...current, tables: [...picked].sort(), follow, scopeKey: configKey } : current)
        return true
      }
      const saveSync = async () => {
        if (!stepDirty('sync')) return true
        if (syncNow && wizardBase) {
          beginCollectMarks()
          const named = sources.find((row) => row.id === editingId)
          const result = await runOnBase(wizardBase, { op: 'collect', datasourceId: editingId, sourceName: named?.name || '' })
          adoptStartedTask(setOwnTasks, result?.task)
        } else if (!wizardBase) {
          setBaseDraft((current) => ({
            ...current,
            collectIds: syncNow ? [...new Set([...current.collectIds, editingId])] : current.collectIds.filter((item) => item !== editingId),
          }))
        }
        setBaseline((current) => current ? { ...current, syncNow } : current)
        return true
      }
      const saveDirtySteps = async () => {
        let connectionChanged = false
        if (wizardSteps.some(([id]) => id === 'config') && stepDirty('config')) {
          const result = await saveConfig()
          if (!result) return false
          connectionChanged = result.connectionChanged
        }
        if (wizardSteps.some(([id]) => id === 'scope') && (connectionChanged || stepDirty('scope'))) {
          if (!await saveScope(connectionChanged && mode !== 'defaults' ? false : followDefault)) return false
        }
        if (wizardSteps.some(([id]) => id === 'sync') && stepDirty('sync')) {
          if (!await saveSync()) return false
        }
        return true
      }
      const chooseType = (type, port) => {
        setSourceMode('new')
        setEditingId(null)
        setForm({ ...blank(), type, port })
        setVerifiedKey('')
        setSavedProbe(null)
        setAttempt(null)
        setBaseline(null)
        setScopeError('')
        setWizardStep('config')
      }
      const chooseExisting = async (row) => {
        if (takenIds.has(row.id) || busy !== '' || scopeBusy) return
        const nextForm = { name: row.name ?? '', type: row.type, host: row.host ?? '', port: String(row.port ?? ''), database: row.database ?? '', username: row.username ?? '', password: '' }
        const key = configFingerprint(nextForm)
        const status = row.connection?.status ?? 'unknown'
        setEditingId(row.id)
        setForm(nextForm)
        setScopeError('')
        setAttempt(null)
        setVerifiedKey(status === 'ok' ? key : '')
        setSavedProbe({ key, status, error: row.connection?.error ?? '' })
        const savedTables = enterScope(row.id, false)
        const follow = mode !== 'defaults' && kbTablesOf(row.id).length === 0
        setWizardStep('scope')
        setBusy('save')
        try {
          const loaded = await loadCatalog({ id: row.id, inline: false, fields: nextForm, databaseName: nextForm.database, savedTables })
          if (!loaded) {
            setWizardStep('type')
            return
          }
          setVerifiedKey(key)
          setSavedProbe({ key, status: 'ok', error: '' })
          setBaseline({ name: nextForm.name.trim(), key, tables: [...loaded.tables].sort(), follow, syncNow: false, scopeKey: key })
        } catch (err) {
          setWizardStep('type')
          fail(err)
        } finally {
          setBusy('')
        }
      }
      const pastScopeLocked = (id) => {
        const scopeIndex = wizardSteps.findIndex(([step]) => step === 'scope')
        const target = wizardSteps.findIndex(([step]) => step === id)
        if (scopeIndex < 0 || target <= scopeIndex) return false
        if (stepDirty('scope')) return true
        return Boolean(baseline && baseline.scopeKey !== baseline.key)
      }
      const pastConfigLocked = (id) => {
        const configIndex = wizardSteps.findIndex(([step]) => step === 'config')
        const target = wizardSteps.findIndex(([step]) => step === id)
        if (configIndex < 0 || target <= configIndex) return false
        return !connectionReady
      }
      const jumpStep = async (id) => {
        if (id === wizardStep || busy !== '' || scopeBusy) return
        if (!sourceSaved || stepDirty(wizardStep) || pastScopeLocked(id) || pastConfigLocked(id)) return
        if (id === 'scope') {
          setBusy('save')
          setError('')
          try {
            if (!await openScopeStep()) return
          } catch (err) {
            fail(err)
            return
          } finally {
            setBusy('')
          }
        }
        setWizardStep(id)
      }
      const goNext = async () => {
        if (wizardStep === 'type' && sourceMode === 'existing') {
          const row = sources.find((item) => item.id === editingId)
          if (!row || takenIds.has(row.id)) return
          await chooseExisting(row)
          return
        }
        if (wizardStep === 'type') {
          if (!form.type) return
          setWizardStep('config')
          return
        }
        if (wizardStep === 'config') {
          if (!configValid) return
          setBusy('save')
          setError('')
          try {
            if (await openScopeStep()) setWizardStep('scope')
          } catch (err) {
            fail(err)
          } finally {
            setBusy('')
          }
          return
        }
        if (wizardStep === 'scope' && scopeValid) setWizardStep('sync')
      }
      const finishCreate = async () => {
        if (sourceMode === 'existing') {
          if (!editingId || !scopeValid) return
          setBusy('save')
          setError('')
          try {
            await rememberSource(editingId, false)
          } catch (err) {
            fail(err)
          } finally {
            setBusy('')
          }
          return
        }
        if (!configValid || !scopeValid) return
        setBusy('save')
        setError('')
        try {
          let id = editingId
          if (id == null) {
            const added = await call(ctx, `/datasource ${JSON.stringify({ op: 'add', ...payload() })}`)
            id = added.id
            setEditingId(id)
          }
          await rememberSource(id, true)
        } catch (err) {
          fail(err)
        } finally {
          setBusy('')
        }
      }
      const primaryClick = async () => {
        if (sourceMode !== 'edit') {
          if (wizardStep === lastStep) await finishCreate()
          else await goNext()
          return
        }
        setBusy('save')
        setError('')
        try {
          if (wizardStep === lastStep && baseline && baseline.scopeKey !== baseline.key && wizardStep !== 'scope') {
            if (await openScopeStep()) setWizardStep('scope')
            return
          }
          if (wizardStep === lastStep) {
            if (!await saveDirtySteps()) return
            setShowForm(false)
            setEditingId(null)
            setBaseline(null)
            flashNotice(t('saved'))
            await reload(mode === 'defaults' || !wizardBase ? null : (baseId || wizardBase.id))
            return
          }
          const wasDirty = stepDirty(wizardStep)
          const ok = wizardStep === 'config' ? await saveConfig() : wizardStep === 'scope' ? await saveScope() : await saveSync()
          if (!ok) return
          if (wasDirty) {
            flashNotice(t('saved'))
            await reload(mode === 'defaults' || !wizardBase ? null : (baseId || wizardBase.id))
          }
          const next = wizardSteps[wizardIndex + 1]?.[0]
          if (next === 'scope' && !await openScopeStep()) return
          if (next) setWizardStep(next)
        } catch (err) {
          fail(err)
        } finally {
          setBusy('')
        }
      }
      const databaseRows = databasesOf(catalog, form.database || catalog.database)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.label.localeCompare(b.label))
      const tableIds = (row) => row.tables.map((table) => table.id)
      const openDbMenu = (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const width = 280
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
        const estimated = Math.min(360, databaseRows.length * 32 + 16)
        const spaceBelow = window.innerHeight - rect.bottom
        const top = spaceBelow < estimated && rect.top > spaceBelow ? Math.max(8, rect.top - estimated - 4) : rect.bottom + 4
        setDbDraft([...chosenDbs])
        setDbMenu({ top, left, width })
      }
      const closeDbMenu = async () => {
        if (!dbMenu) return
        const draft = dbDraft
        setDbMenu(null)
        const removed = chosenDbs.filter((id) => !draft.includes(id))
        const addedIds = draft.filter((id) => !chosenDbs.includes(id))
        if (removed.length === 0 && addedIds.length === 0) return
        setFollowDefault(false)
        const drop = new Set()
        for (const row of databaseRows) {
          if (!removed.includes(row.id)) continue
          for (const id of tableIds(row)) drop.add(id)
        }
        let nextPicked = picked.filter((id) => !drop.has(id))
        const nextOpen = { ...scopeOpen }
        for (const id of removed) nextOpen[id] = false
        const extraGroups = []
        const accepted = draft.filter((id) => !addedIds.includes(id))
        const needsLoad = addedIds.some((id) => {
          const row = databaseRows.find((item) => item.id === id)
          return row && tableIds(row).length === 0
        })
        if (needsLoad) setScopeBusy(true)
        try {
          for (const id of addedIds) {
            const row = databaseRows.find((item) => item.id === id)
            if (!row) continue
            let ids = tableIds(row)
            if (ids.length === 0) {
              const inline = editingId == null || (baseline != null && configKey !== baseline.key)
              const data = await call(ctx, catalogLine({ id: editingId, inline, databaseFilter: id }))
              const extra = data.groups ?? []
              extraGroups.push(...extra)
              ids = extra.flatMap((group) => (group.tables ?? []).map((table) => table.id))
            }
            if (ids.length === 0) {
              setScopeError(t('scopeEmpty'))
              continue
            }
            accepted.push(id)
            nextPicked = [...new Set([...nextPicked, ...ids])]
            nextOpen[id] = true
          }
        } catch (err) {
          setScopeError(messageOf(err, t))
        } finally {
          if (needsLoad) setScopeBusy(false)
        }
        if (extraGroups.length > 0) {
          const loaded = new Set(addedIds)
          setCatalog((current) => ({
            database: current.database,
            connectionKey: current.connectionKey,
            siblings: (current.siblings ?? []).filter((sibling) => {
              const id = typeof sibling === 'string' ? sibling : sibling?.id
              return id && !loaded.has(id)
            }),
            groups: [...(current.groups ?? []), ...extraGroups],
          }))
        }
        setChosenDbs(accepted)
        setPicked(nextPicked)
        setScopeOpen(nextOpen)
      }
      useEffect(() => {
        if (!dbMenu) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopImmediatePropagation()
          closeDbMenu()
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      })
      const visibleDatabases = databaseRows.filter((row) => chosenDbs.includes(row.id))
      const scopeTree = h('div', null,
        scopeError ? h('p', { className: 'lwiki-error', role: 'alert' }, scopeError) : null,
        scopeBusy && databaseRows.length === 0 ? h('p', { className: 'lwiki-empty' }, t('scopeLoading')) : null,
        !scopeBusy && databaseRows.length === 0 && !scopeError ? h('p', { className: 'lwiki-empty' }, t('scopeEmpty')) : null,
        h('div', { className: 'lwiki-actions' },
          h('span', { className: 'lwiki-intro' }, t('scopeTablesLabel')),
          databaseRows.length > 0 ? h('button', {
            type: 'button', className: 'lwiki-db-trigger', 'aria-expanded': dbMenu ? 'true' : 'false', 'aria-haspopup': 'dialog', 'aria-label': t('scopeDbMenu'),
            disabled: scopeBusy, onClick: openDbMenu,
          }, t('scopeDbRatio').replace('{selected}', String(chosenDbs.length)).replace('{total}', String(databaseRows.length)), h(Caret, { open: Boolean(dbMenu) })) : null,
          mode === 'defaults' || sourceMode === 'new' ? null : h('button', {
            type: 'button', className: 'lwiki-btn',
            onClick: () => { setFollowDefault(true); setPicked(defaultTablesOf(editingId)) },
          }, t('useDefaultScope')),
          mode === 'defaults' || sourceMode === 'new' ? null : h('span', { className: 'lwiki-card-meta' }, followDefault ? t('scopeInherited') : t('scopeOverride')),
        ),
        visibleDatabases.length > 0 ? h('div', null,
          visibleDatabases.map((row) => {
            const ids = tableIds(row)
            const selectedCount = ids.filter((id) => picked.includes(id)).length
            const all = ids.length > 0 && selectedCount === ids.length
            const some = selectedCount > 0 && !all
            const open = scopeOpen[row.id] !== false
            return h('div', { key: row.id },
              h('div', { className: 'lwiki-scope-head' },
                h('button', {
                  type: 'button', className: 'lwiki-group', 'aria-expanded': open ? 'true' : 'false', 'aria-label': row.label,
                  onClick: () => setScopeOpen((current) => ({ ...current, [row.id]: current[row.id] === false })),
                }, h(Caret, { open })),
                h('label', { className: 'lwiki-check' },
                  h('input', {
                    type: 'checkbox', checked: all, disabled: ids.length === 0 || scopeBusy,
                    ref: (el) => { if (el) el.indeterminate = some },
                    onChange: () => { setFollowDefault(false); setPicked((current) => all ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])]) },
                  }),
                  scopeName(row.label, row.description),
                ),
              ),
              open ? h('div', { className: 'lwiki-tree' }, row.tables.map((table) => h('label', { className: 'lwiki-check', key: table.id },
                h('input', {
                  type: 'checkbox', checked: picked.includes(table.id),
                  onChange: () => { setFollowDefault(false); setPicked((current) => current.includes(table.id) ? current.filter((id) => id !== table.id) : [...current, table.id]) },
                }),
                scopeName(table.label, table.description),
              ))) : null,
            )
          }),
        ) : null,
        h('p', { className: 'lwiki-card-meta' }, visibleDatabases.length ? t('scopeSummary').replace('{databases}', String(visibleDatabases.length)).replace('{tables}', String(picked.length)) : t('scopeDefault')),
      )
      const primaryDisabled = busy !== '' || scopeBusy || (
        sourceMode === 'edit'
          ? !stepValid(wizardStep)
          : wizardStep === lastStep
            ? (sourceMode === 'existing' ? !editingId || !scopeValid : !configValid || !scopeValid)
            : !stepValid(wizardStep)
      )
      const primaryLabel = wizardStep === lastStep ? t('save') : t('next')
      const sourceDialog = showForm ? h('div', {
        className: 'lwiki-drawer-mask lwiki-wizard-mask',
        onClick: () => { if (busy === '' && !scopeBusy) closeWizard() },
      }, h('aside', {
        className: 'lwiki-drawer lwiki-drawer-doc lwiki-wizard',
        role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lwiki-source-title',
        onClick: (event) => event.stopPropagation(),
      },
        h('div', { className: 'lwiki-drawer-head' },
          h('h2', { id: 'lwiki-source-title' }, sourceMode === 'edit' ? t('wizardEdit') : t('wizardAdd')),
          h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('close'), onClick: () => closeWizard() }, h(CloseIcon)),
        ),
        h('div', { className: 'lwiki-drawer-body' },
          h('div', { className: 'lwiki-steps' }, wizardSteps.map(([id, label], index) => h('button', {
            key: id, type: 'button', className: 'lwiki-step',
            'data-state': index === wizardIndex ? 'current' : index < wizardIndex ? 'done' : undefined,
            'aria-current': index === wizardIndex ? 'step' : undefined,
            disabled: id !== wizardStep && (!sourceSaved || stepDirty(wizardStep) || pastScopeLocked(id) || pastConfigLocked(id) || busy !== '' || scopeBusy),
            onClick: () => jumpStep(id),
          }, h('span', { className: 'lwiki-step-index' }, String(index + 1)), label))),
          wizardStep === 'type' ? h('div', null,
            mode === 'defaults' ? null : h('div', { className: 'lwiki-kinds' },
              h('button', { type: 'button', className: 'lwiki-kind', 'aria-pressed': sourceMode === 'existing' ? 'true' : 'false', onClick: () => setSourceMode('existing') }, t('existingTab')),
              h('button', { type: 'button', className: 'lwiki-kind', 'aria-pressed': sourceMode === 'new' ? 'true' : 'false', onClick: () => { setSourceMode('new'); setEditingId(null); setVerifiedKey(''); setSavedProbe(null); setAttempt(null); setBaseline(null) } }, t('newTab')),
            ),
            mode !== 'defaults' && sourceMode === 'existing'
              ? ((() => {
                const templates = sources.filter((row) => !row.ownerBaseId)
                const copied = new Set(sources.filter((row) => row.ownerBaseId === (wizardBase?.id ?? baseId) && row.clonedFrom).map((row) => row.clonedFrom))
                return templates.length === 0 ? h('p', { className: 'lwiki-empty' }, t('emptySources')) : h('div', { className: 'lwiki-grid' }, templates.map((row) => {
                const taken = takenIds.has(row.id) || copied.has(row.id)
                return sourceCard(row, {
                  pressed: !taken && editingId === row.id && wizardStep !== 'type',
                  disabled: taken,
                  meta: taken ? t('alreadyAdded') : `${row.host}:${row.port}/${row.database}`,
                  onOpen: () => chooseExisting(row),
                })
              }))
              })())
              : h('div', { className: 'lwiki-type-grid' },
                h('button', {
                  type: 'button', className: 'lwiki-type', 'aria-pressed': form.type === 'mysql' ? 'true' : 'false',
                  onClick: () => chooseType('mysql', '3306'),
                }, h('span', { className: 'lwiki-badge' }, 'M'), h('span', { className: 'lwiki-card-title' }, 'MySQL'), h('span', { className: 'lwiki-card-meta' }, t('mysqlHint'))),
                h('button', {
                  type: 'button', className: 'lwiki-type', 'aria-pressed': form.type === 'postgresql' ? 'true' : 'false',
                  onClick: () => chooseType('postgresql', '5432'),
                }, h('span', { className: 'lwiki-badge' }, 'P'), h('span', { className: 'lwiki-card-title' }, 'PostgreSQL'), h('span', { className: 'lwiki-card-meta' }, t('pgHint'))),
                h('button', {
                  type: 'button', className: 'lwiki-type', 'aria-pressed': form.type === 'mongodb' ? 'true' : 'false',
                  onClick: () => chooseType('mongodb', '27017'),
                }, h('span', { className: 'lwiki-badge' }, 'Mg'), h('span', { className: 'lwiki-card-title' }, 'MongoDB'), h('span', { className: 'lwiki-card-meta' }, t('mongoHint'))),
              ),
            sourceMode === 'existing' && scopeError ? h('p', { className: 'lwiki-error', role: 'alert' }, scopeError) : null,
          ) : null,
          wizardStep === 'config' ? h('div', { className: 'lwiki-settings-form' },
            h('span', { className: 'lwiki-label' }, t('sectionBasic')),
            field('name', t('name')),
            h('span', { className: 'lwiki-label' }, t('sectionCredential')),
            field('username', t('username')),
            field('password', editingId != null ? t('passwordKeep') : t('password'), 'password'),
            field('host', t('host')),
            field('port', t('port')),
            field('database', t('database')),
          ) : null,
          wizardStep === 'scope' ? scopeTree : null,
          wizardStep === 'sync' ? h('div', { className: 'lwiki-settings-form' },
            h('p', { className: 'lwiki-intro' }, t('syncHint')),
            h('div', { className: 'lwiki-kinds' },
              h('button', { type: 'button', className: 'lwiki-kind', 'aria-pressed': syncNow ? 'false' : 'true', onClick: () => setSyncNow(false) }, t('syncLater')),
              h('button', { type: 'button', className: 'lwiki-kind', 'aria-pressed': syncNow ? 'true' : 'false', onClick: () => setSyncNow(true) }, t('syncNow')),
            ),
          ) : null,
        ),
        h('div', { className: 'lwiki-drawer-foot' },
          h('div', { className: 'lwiki-actions' },
            wizardStep === 'config' ? h('button', {
              type: 'button', className: 'lwiki-btn',
              disabled: busy !== '' || form.type === '' || form.host.trim() === '' || form.database.trim() === '' || (editingId == null && form.password === ''),
              onClick: () => testConnection(),
            }, t('testConnection')) : null,
            wizardStep === 'config' ? h('span', {
              className: connectionNote.tone === 'error' || scopeError ? 'lwiki-error' : 'lwiki-card-meta',
              role: connectionNote.tone === 'error' || scopeError ? 'alert' : undefined,
            }, scopeError || connectionNote.text) : null,
            wizardIndex > 0 ? h('button', { type: 'button', className: 'lwiki-btn', disabled: busy !== '' || scopeBusy, onClick: () => setWizardStep(wizardSteps[wizardIndex - 1][0]) }, t('prev')) : null,
          ),
          h('div', { className: 'lwiki-actions' },
            h('button', { type: 'button', className: 'lwiki-btn', disabled: busy !== '', onClick: () => closeWizard() }, t('cancel')),
            h('button', { type: 'button', className: 'lwiki-btn lwiki-btn-primary', disabled: primaryDisabled, onClick: () => primaryClick() }, primaryLabel),
          ),
        ),
      ),
      dbMenu && wizardStep === 'scope' ? h('div', {
        className: 'lwiki-db-mask',
        onClick: (event) => { event.stopPropagation(); closeDbMenu() },
      }) : null,
      dbMenu && wizardStep === 'scope' ? h('div', {
        className: 'lwiki-db-pop', role: 'dialog', 'aria-label': t('scopeDbMenu'),
        style: { top: `${dbMenu.top}px`, left: `${dbMenu.left}px`, width: `${dbMenu.width}px` },
        onClick: (event) => event.stopPropagation(),
      }, databaseRows.map((row) => h('label', { className: 'lwiki-check', key: row.id },
        h('input', {
          type: 'checkbox', checked: dbDraft.includes(row.id),
          onChange: () => setDbDraft((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]),
        }),
        scopeName(row.label, row.description),
        row.isDefault ? h('span', { className: 'lwiki-card-meta' }, t('defaultDatabase')) : null,
      ))) : null,
      ) : null
      const confirmTitle = !confirm ? ''
        : confirm.kind === 'base' ? t('confirmDelete').replace('{name}', confirm.name)
          : confirm.kind === 'source' ? t('confirmSource').replace('{name}', confirm.name)
            : confirm.kind === 'clear' ? t('confirmClear').replace('{name}', confirm.name)
              : confirm.kind === 'material' ? t('confirmMaterial').replace('{name}', confirm.name)
                : t('confirmUnbind').replace('{name}', confirm.name)
      const confirmBody = !confirm ? ''
        : confirm.kind === 'base' ? t('confirmBodyBase')
          : confirm.kind === 'source' ? t('confirmBodySource')
            : confirm.kind === 'clear' ? t('confirmBodyClear')
              : confirm.kind === 'material' ? t('confirmBodyMaterial')
                : t('confirmBodyUnbind')
      const confirmDialog = confirm ? overlay('lwiki-confirm-title', confirmTitle,
        h('p', { className: 'lwiki-intro' }, confirmBody),
        h(React.Fragment, null,
          h('span', null),
          h('div', { className: 'lwiki-actions' },
            h('button', { type: 'button', className: 'lwiki-btn', onClick: () => setConfirm(null) }, t('cancel')),
            h('button', {
              type: 'button', className: 'lwiki-btn lwiki-btn-primary', disabled: busy === confirm.kind,
              onClick: () => {
                const pending = confirm
                const line = pending.kind === 'base'
                  ? `/wiki ${JSON.stringify({ op: 'baseRemove', id: pending.id })}`
                  : pending.kind === 'source'
                    ? `/datasource ${JSON.stringify({ op: 'remove', id: pending.id })}`
                    : pending.kind === 'clear'
                    ? `/wiki ${JSON.stringify({ op: 'materialsClear', ...scopeOf(baseId) })}`
                    : pending.kind === 'material'
                      ? `/wiki ${JSON.stringify({ op: 'materialRemove', id: pending.id })}`
                      : `/wiki ${JSON.stringify({ op: 'unbind', id: manageBase?.id, datasourceId: pending.id })}`
                if (pending.kind === 'base') {
                  hidingBases.current.add(pending.id)
                  setBases((rows) => rows.filter((row) => row.id !== pending.id))
                  if (settingsId === pending.id) setSettingsId(null)
                  if (baseId === pending.id) setBaseId(null)
                  setConfirm(null)
                  setError('')
                  call(ctx, line).then(() => {
                    hidingBases.current.delete(pending.id)
                    publishBases()
                  }).catch((err) => {
                    hidingBases.current.delete(pending.id)
                    fail(err)
                    publishBases()
                  })
                  return
                }
                setBusy(pending.kind)
                call(ctx, line).then(() => {
                  setConfirm(null)
                  if (pending.kind === 'unbind') {
                    setShowForm(false)
                    setEditingId(null)
                    flashNotice(t('unbound'))
                  }
                  if (pending.kind === 'material' && materialFocus === pending.id) setMaterialFocus(null)
                  if (pending.kind === 'clear') setMaterialFocus(null)
                  if (pending.kind === 'source') flashNotice(t('removed'))
                  return load(baseId)
                }).catch(fail).finally(() => setBusy(''))
              },
            }, confirm.kind === 'base' ? t('removeBase') : confirm.kind === 'source' ? t('remove') : confirm.kind === 'clear' ? t('clearMaterials') : confirm.kind === 'material' ? t('removeMaterial') : t('unbind')),
          ),
        ), () => setConfirm(null), false, true) : null
      const failureStageOf = (reason) => {
        const text = String(reason || '')
        if (/^project failed:/i.test(text)) return 'project'
        if (/page belongs to another knowledge base|new decision targets|update decision targets|decision invalid/i.test(text)) return 'apply'
        return 'compile'
      }
      const failurePanel = (item) => {
        if (!item || item.status !== 'failed') return null
        const stage = failureStageOf(item.failureReason)
        const steps = [
          ['compile', t('failStageCompile')],
          ['apply', t('failStageApply')],
          ['project', t('failStageProject')],
        ]
        const order = { compile: 0, apply: 1, project: 2 }
        const failedAt = order[stage] ?? 0
        return h('section', { className: 'lwiki-fail', 'aria-label': t('failDetailTitle') },
          h('h3', { className: 'lwiki-fail-title' }, t('failDetailTitle')),
          h('p', { className: 'lwiki-fail-label' }, t('failProcess')),
          h('ol', { className: 'lwiki-fail-steps' }, steps.map(([id, label], index) => {
            const state = index < failedAt ? 'done' : index === failedAt ? 'failed' : 'pending'
            const mark = state === 'done' ? '✓' : state === 'failed' ? '✗' : '·'
            return h('li', { key: id, className: 'lwiki-fail-step', 'data-state': state },
              h('span', { className: 'lwiki-fail-mark', 'aria-hidden': 'true' }, mark),
              h('span', null, label),
            )
          })),
          h('p', { className: 'lwiki-fail-label' }, t('failReason')),
          h('pre', { className: 'lwiki-fail-reason' }, item.failureReason || t('failUnknown')),
          h('p', { className: 'lwiki-fail-hint' }, t('failHint')),
        )
      }
      const viewDialog = view ? drawer('lwiki-view-title', view.title,
        h('div', null,
          view.slug && view.kind === 'review' ? h('p', { className: 'lwiki-meta' }, view.slug) : null,
          view.guide ? h('div', { className: 'lwiki-md' }, renderMarkdown(t('reviewGuide'))) : null,
          h('div', { className: 'lwiki-md' }, renderMarkdown(view.body)),
          view.kind === 'delete' ? h('p', { className: 'lwiki-meta' }, t('deleteKeeps')) : null,
        ),
        view.id ? h('div', { className: 'lwiki-actions' },
          h('button', {
            type: 'button', className: 'lwiki-btn', disabled: busy !== '',
            onClick: () => { setBusy(view.id); call(ctx, `/wiki ${JSON.stringify({ op: 'resolve', id: view.id, status: 'accepted' })}`).then(() => { setView(null); return load(baseId) }).catch(fail).finally(() => setBusy('')) },
          }, t('accept')),
          h('button', {
            type: 'button', className: 'lwiki-btn', disabled: busy !== '',
            onClick: () => { setBusy(view.id); call(ctx, `/wiki ${JSON.stringify({ op: 'resolve', id: view.id, status: 'rejected' })}`).then(() => { setView(null); return load(baseId) }).catch(fail).finally(() => setBusy('')) },
          }, t('reject')),
        ) : null,
        () => setView(null),
      ) : null
      const folderOrder = [t('folderTable'), t('folderDomain'), t('folderLink'), t('folderDict'), t('folderOther')]
      const sourceBuckets = new Map()
      const materialFiles = []
      for (const item of shownMaterials) {
        const sourceId = item.datasourceId == null ? '' : String(item.datasourceId)
        const found = sources.find((row) => row.id === item.datasourceId)
        const name = item.datasourceId == null ? t('folderOther') : (found?.name || t('unnamedSource').replace('{id}', sourceId))
        const bucket = sourceBuckets.get(sourceId) ?? { id: sourceId || 'other', name, items: 0, folders: new Map() }
        bucket.items += 1
        sourceBuckets.set(sourceId, bucket)
        for (const file of filesOf(item)) {
          materialFiles.push(file)
          bucket.folders.set(file.folder, [...(bucket.folders.get(file.folder) ?? []), file])
        }
      }
      const materialNodes = [...sourceBuckets.values()]
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((bucket) => ({
          id: bucket.id,
          label: bucket.name,
          count: bucket.items,
          children: folderOrder.filter((name) => bucket.folders.has(name)).map((name) => ({
            id: `${bucket.id}/${name}`,
            label: name,
            count: bucket.folders.get(name).length,
            rows: bucket.folders.get(name),
          })),
        }))
      const focusedFile = materialFiles.find((file) => file.id === materialFocus) ?? null
      const openEdit = (row, step = 'config') => {
        setShowForm(true)
        setSourceMode('edit')
        setWizardStep(step)
        setEditingId(row.id)
        setSyncNow(false)
        setError('')
        setAttempt(null)
        const nextForm = { name: row.name ?? '', type: row.type, host: row.host ?? '', port: String(row.port ?? ''), database: row.database ?? '', username: row.username ?? '', password: '' }
        setForm(nextForm)
        const key = configFingerprint(nextForm)
        const status = row.connection?.status ?? 'unknown'
        setVerifiedKey(status === 'ok' ? key : '')
        setSavedProbe({ key, status, error: row.connection?.error ?? '' })
        const kb = showCreate ? (baseDraft.scopes?.[row.id] ?? []) : ((settingsBase ?? selected)?.scopes?.[String(row.id)]?.tables ?? [])
        const defaults = row.scope?.tables ?? []
        const follow = mode !== 'defaults' && kb.length === 0
        setFollowDefault(follow)
        const tables = mode === 'defaults' ? defaults : (kb.length ? kb : defaults)
        setPicked(tables)
        setChosenDbs([])
        setDbMenu(null)
        setDbDraft([])
        setBaseline({ name: nextForm.name.trim(), key, tables: [...tables].sort(), follow, syncNow: false, scopeKey: key })
        if (step === 'config') setCatalog({ groups: [], siblings: [], database: '' })
        else {
          loadCatalog({ id: row.id, inline: false, fields: nextForm, databaseName: row.database, savedTables: tables }).then((loaded) => {
            if (!loaded) return
            setVerifiedKey(key)
            setSavedProbe({ key, status: 'ok', error: '' })
            setBaseline((current) => current && current.key === key ? { ...current, tables: [...loaded.tables].sort(), scopeKey: key } : current)
          })
        }
      }
      const editorOpen = showCreate || Boolean(settingsBase)
      const editorSection = showCreate ? createSection : settingsSection
      const setEditorSection = showCreate ? setCreateSection : setSettingsSection
      const editorSources = showCreate ? sources.filter((row) => baseDraft.datasourceIds.includes(row.id)) : manageBound
      const editorMeta = (row) => {
        const inherited = (tables) => (tables?.length ? databaseCountText(tables) : (row.scope?.tables?.length ? t('scopeInherited') : t('scopeDefault')))
        if (showCreate) return inherited(baseDraft.scopes?.[row.id])
        const saved = settingsBase?.collects?.[String(row.id)]
        const state = displayedCollectState(saved, settingsBase?.id === baseId ? materials : [], row.id)
        const reason = state === 'failed' && typeof saved?.error === 'string' ? saved.error.trim() : ''
        const collect = state === 'done' ? t('collectOk') : state === 'partial' ? `${t('collectPartial')}${reason ? `：${reason}` : ''}` : state === 'failed' ? (reason ? t('collectFailDetail').replace('{reason}', reason) : t('collectFail')) : state === 'cancelled' ? t('taskCancelled') : t('collectNone')
        const tables = settingsBase?.scopes?.[String(row.id)]?.tables
        const scope = inherited(tables)
        const captured = capturedInScope(settingsBase?.id === baseId ? materials : [], row.id, tables?.length ? tables : row.scope?.tables)
        const scopeCount = tables?.length || row.scope?.tables?.length || 0
        const counts = scopeCount ? t('collectCount').replace('{captured}', String(captured)).replace('{scope}', String(scopeCount)) : ''
        return [collect, counts, scope].filter(Boolean).join(' · ')
      }
      const baseDialog = editorOpen ? studio(showCreate ? 'lwiki-create-title' : 'lwiki-settings-title', showCreate ? t('createTitle') : t('baseConfig'), editorSection, setEditorSection,
        editorSection === 'info' ? h('div', { className: 'lwiki-settings-form' },
          h('label', { className: 'lwiki-field' },
            h('span', { className: 'lwiki-label' }, t('baseName')),
            h('input', {
              className: 'lwiki-input',
              value: showCreate ? baseDraft.name : settingsDraft.name,
              onChange: (event) => (showCreate ? setBaseDraft({ ...baseDraft, name: event.target.value }) : setSettingsDraft({ ...settingsDraft, name: event.target.value })),
            }),
          ),
          h('label', { className: 'lwiki-field' },
            h('span', { className: 'lwiki-label' }, t('baseDescription')),
            h('input', {
              className: 'lwiki-input',
              value: showCreate ? baseDraft.description : settingsDraft.description,
              onChange: (event) => (showCreate ? setBaseDraft({ ...baseDraft, description: event.target.value }) : setSettingsDraft({ ...settingsDraft, description: event.target.value })),
            }),
          ),
        ) : h('div', { className: 'lwiki-grid' },
          editorSources.map((row) => sourceCard(row, { meta: editorMeta(row), onOpen: () => openEdit(row) })),
          h('button', { type: 'button', className: 'lwiki-source-add', onClick: openAdd }, h(PlusIcon), h('span', null, t('addSourceCard'))),
        ),
        h(React.Fragment, null,
          h('span', { className: 'lwiki-card-meta' }, !showCreate && editorSection === 'sources' ? t('settingsLive') : ''),
          h('div', { className: 'lwiki-actions' },
            showCreate ? h('button', { type: 'button', className: 'lwiki-btn', onClick: () => setShowCreate(false) }, t('cancel')) : null,
            showCreate ? h('button', {
              type: 'button', className: 'lwiki-btn lwiki-btn-primary', disabled: busy !== '' || baseDraft.name.trim() === '',
              onClick: async () => {
                setBusy('create')
                setError('')
                try {
                  const bindings = baseDraft.datasourceIds.map((datasourceId) => ({
                    datasourceId,
                    tables: baseDraft.scopes?.[datasourceId] ?? [],
                  }))
                  const created = await call(ctx, `/wiki ${JSON.stringify({ op: 'baseCreate', name: baseDraft.name.trim(), description: baseDraft.description.trim(), bindings })}`)
                  const collectSource = baseDraft.collectIds[0]
                  const collectId = created.base.copies?.[String(collectSource)] ?? collectSource
                  await ensureParentSession(ctx, created.base)
                  setShowCreate(false)
                  setBaseDraft(emptyBase())
                  setTab('sources')
                  setBaseId(created.base.id)
                  publishBases()
                  if (collectId) {
                    beginCollectMarks()
                    const named = sources.find((row) => row.id === collectSource || row.id === collectId)
                    const result = await runOnBase(created.base, { op: 'collect', datasourceId: collectId, sourceName: named?.name || '' })
                    adoptStartedTask(setOwnTasks, result?.task)
                  }
                } catch (err) {
                  fail(err)
                } finally {
                  setBusy('')
                }
              },
            }, t('createBase')) : null,
            !showCreate && editorSection === 'info' ? h('button', {
              type: 'button', className: 'lwiki-btn lwiki-btn-primary', disabled: busy !== '' || settingsDraft.name.trim() === '',
              onClick: () => {
                setBusy('settings')
                setError('')
                call(ctx, `/wiki ${JSON.stringify({ op: 'baseUpdate', id: settingsBase.id, name: settingsDraft.name.trim(), description: settingsDraft.description.trim() })}`)
                  .then(() => {
                    const parent = parentSessionIdOf(settingsBase)
                    const title = `知识库 · ${settingsDraft.name.trim().slice(0, 60)}`
                    const rename = ctx.remote?.session?.rename
                    if (!parent || !rename) return null
                    return rename({ sessionId: parent, title }).then((renamed) => {
                      if (renamed?.ok === false) throw new Error(renamed.error?.message || 'rename failed')
                    })
                  })
                  .then(() => { flashNotice(t('saved')); return load(baseId) })
                  .catch(fail)
                  .finally(() => setBusy(''))
              },
            }, t('save')) : null,
            showCreate ? null : h('button', { type: 'button', className: 'lwiki-btn', onClick: () => setSettingsId(null) }, t('close')),
          ),
        ),
        () => { if (!showForm) { setShowCreate(false); setSettingsId(null) } },
      ) : null
      const tabHint = { sources: t('stepSources'), materials: t('stepMaterials'), wiki: t('stepWiki'), proposals: t('stepProposals') }
      const selectTab = (id) => {
        setTab(id)
        setNotice('')
        if (noticeTimer.current) {
          window.clearTimeout(noticeTimer.current)
          noticeTimer.current = 0
        }
        // 点击 tab 清除它的完成角标。
        // 处理中的转圈不在这里清 —— deriveMarks 只看 job 状态，任务没结束它就还在。
        // 需要清的是持久化记录：写 seenAt，刷新后也不会再出现。
        // 不通过 derived 做前置判断：marks 是异步取回的，用户可能在它到达前就点了 tab，
        // 那时 derived[id] 还是 null，判掉就会「点了但没清」，刷新后又冒出来。
        // 宿主的 markSeen 对没有记录/已读的情况是安全 no-op，直接发即可。
        // 唯一要保留的判断：处理中的转圈不该被点击清掉（它由 job 驱动，本来就没有记录可写）。
        if (baseId && derived[id]?.kind !== 'spinner') {
          call(ctx, `/wiki ${JSON.stringify({ op: 'markSeen', knowledgeBaseId: baseId, slot: id })}`)
            .then(() => reloadMarks())
            .catch(() => {})
        }
        if (id !== 'wiki') setPage(null)
        if (id !== 'materials') setMaterialFocus(null)
        if (id !== 'proposals') setView(null)
        if (id !== 'sources') setMenuId(null)
      }
      if (mode === 'defaults') {
        return h('div', { className: 'lwiki' },
          h('p', { className: 'lwiki-intro' }, t('defaultsHint')),
          error ? h('p', { className: 'lwiki-error', role: 'alert' }, error) : null,
          notice ? h('p', { className: 'lwiki-intro' }, notice) : null,
          h('div', { className: 'lwiki-grid' },
            sources.filter((row) => !row.ownerBaseId).map((row) => {
              const menuKey = `ds:${row.id}`
              return sourceCard(row, {
                meta: row.scope?.tables?.length ? databaseCountText(row.scope.tables) : t('scopeDefault'),
                onOpen: () => { setMenuId(null); openEdit(row) },
                menu: h(React.Fragment, null,
                  h('button', {
                    type: 'button', className: 'lwiki-icon-btn lwiki-more', 'data-lwiki-menu': 'true', 'aria-label': t('more'), 'aria-expanded': menuId === menuKey ? 'true' : 'false',
                    onClick: (event) => { event.stopPropagation(); setMenuId(menuId === menuKey ? null : menuKey) },
                  }, '…'),
                  menuId === menuKey ? h('div', { className: 'lwiki-menu', 'data-lwiki-menu': 'true' },
                    h('button', { type: 'button', className: 'lwiki-menu-item', onClick: () => { setMenuId(null); openEdit(row, 'scope') } }, t('editScope')),
                    h('button', { type: 'button', className: 'lwiki-menu-item lwiki-menu-danger', onClick: () => { setMenuId(null); setConfirm({ kind: 'source', id: row.id, name: row.name }) } }, t('remove')),
                  ) : null,
                ),
              })
            }),
            h('button', { type: 'button', className: 'lwiki-source-add', onClick: openAdd }, h(PlusIcon), h('span', null, t('addSourceCard'))),
          ),
          sourceDialog,
          confirmDialog,
        )
      }
      /**
       * 这个知识库上正在跑的任务（采集或编译），用于在知识库卡片上渲染进度。
       * 判定依据是宿主快照的 knowledgeBaseId —— 任务可能与当前打开的面板不同库。
       * @param {object} base 知识库行
       * @returns {object|null} 该任务的状态，或 null
       */
      const baseTaskOf = (base) => (
        (runs ?? []).find((item) => item.status === 'running' && item.knowledgeBaseId === base.id) ?? null
      )
      if (!baseId) {
        return h('div', { className: 'lwiki' },
          h('header', { className: 'lwiki-head' },
            h('div', { className: 'lwiki-title-row' },
              h('h1', null, t('nav')),
              h('button', {
                type: 'button', className: 'lwiki-btn lwiki-btn-primary',
                onClick: () => { setShowCreate(true); setCreateSection('info'); setBaseDraft(emptyBase()); setError('') },
              }, t('createBase')),
            ),
            h('p', { className: 'lwiki-sub' }, t('intro')),
          ),
          h('div', { className: 'lwiki-scroll' },
            error ? h('p', { className: 'lwiki-error', role: 'alert' }, error) : null,
            bases.length === 0 ? h('p', { className: 'lwiki-empty' }, t('emptyBases')) : h('div', { className: 'lwiki-grid' },
              bases.map((base) => cards.baseCard(base, {
                task: baseTaskOf(base),
                onOpen: () => {
                  // 进入知识库**不**清除任何角标：提示要留到用户逐个点开 tab。
                  setTab((base.pageCount ?? 0) > 0 ? 'wiki' : 'sources')
                  setPage(null)
                  setView(null)
                  setConfirm(null)
                  setShowForm(false)
                  setMaterialFocus(null)
                  setOpenNodes({})
                  setMenuId(null)
                  setSettingsId(null)
                  setBaseId(base.id)
                  setNotice('')
                },
                menu: h(React.Fragment, null,
                  h('button', {
                    type: 'button', className: 'lwiki-icon-btn lwiki-more', 'data-lwiki-menu': 'true', 'aria-label': t('more'),
                    'aria-expanded': menuId === base.id ? 'true' : 'false',
                    onClick: (event) => { event.stopPropagation(); setMenuId(menuId === base.id ? null : base.id) },
                  }, '…'),
                  menuId === base.id ? h('div', { className: 'lwiki-menu', 'data-lwiki-menu': 'true' },
                    h('button', {
                      type: 'button', className: 'lwiki-menu-item', disabled: base.isDefault,
                      onClick: () => {
                        setMenuId(null)
                        call(ctx, `/wiki ${JSON.stringify({ op: 'setDefault', id: base.id })}`).then(() => publishBases()).catch(fail)
                      },
                    }, t('setDefault')),
                    h('button', { type: 'button', className: 'lwiki-menu-item', onClick: () => { setMenuId(null); setSettingsId(base.id) } }, t('settings')),
                    h('button', { type: 'button', className: 'lwiki-menu-item lwiki-menu-danger', onClick: () => { setMenuId(null); setConfirm({ kind: 'base', id: base.id, name: base.name }) } }, t('removeBase')),
                  ) : null,
                ),
              })),
            ),
          ),
          baseDialog,
        sourceDialog,
        confirmDialog,
      )
      }
      const collectStateOf = (id) => {
        const live = collectJobOf(id)
        if (live) return { state: 'running', job: live }
        const saved = selected?.collects?.[String(id)]
        const state = displayedCollectState(saved, materials, id)
        if (state) return { ...(saved ?? {}), state }
        return null
      }
      const collectLabelOf = (state) => {
        if (!state) return t('collectNone')
        if (state.state === 'running') return t('taskCollect')
        if (state.state === 'done') return t('collectOk')
        if (state.state === 'partial') {
          const reason = typeof state.error === 'string' ? state.error.trim() : ''
          return reason ? `${t('collectPartial')}：${reason}` : t('collectPartial')
        }
        if (state.state === 'failed') {
          const reason = typeof state.error === 'string' ? state.error.trim() : ''
          return reason ? t('collectFailDetail').replace('{reason}', reason) : t('collectFail')
        }
        if (state.state === 'cancelled') return t('taskCancelled')
        return t('collectNone')
      }
      const collectToneOf = (state) => {
        if (state?.state === 'running') return 'active'
        if (state?.state === 'done') return 'ok'
        if (state?.state === 'partial') return 'warn'
        if (state?.state === 'failed' || state?.state === 'cancelled') return 'error'
        return undefined
      }
      const cardScopeDetail = (row) => {
        const own = selected?.scopes?.[String(row.id)]?.tables
        if (own?.length) return databaseCountText(own)
        const inherited = row.scope?.tables
        if (inherited?.length) return `${databaseCountText(inherited)} · ${t('scopeDefaultTag')}`
        const db = row.database || t('defaultDatabase')
        return `${db} · ${t('scopeDefaultTag')}`
      }
      const dirRow = (key, current, label, count, onClick, open) => h('button', {
        key, type: 'button', className: 'lwiki-dir-row', 'aria-current': current ? 'page' : undefined,
        'aria-expanded': open == null ? undefined : (open ? 'true' : 'false'),
        onClick,
      }, open == null ? null : h(Caret, { open }), h(FolderIcon), h('span', { className: 'lwiki-row-label' }, label), h('span', { className: 'lwiki-status' }, String(count)))
      const toneOf = (status) => (status === 'published' || status === 'decided' ? 'ok' : status === 'failed' ? 'error' : status === 'compiling' ? 'active' : '')
      const docRow = (key, current, title, meta, tag, status, tone, onClick, compact) => h('li', { key },
        h('button', {
          type: 'button', className: compact ? 'lwiki-doc' : 'lwiki-doc lwiki-doc-row',
          'aria-current': current ? 'page' : undefined, onClick,
        },
          h('span', { className: 'lwiki-doc-lead' },
            h('span', { className: 'lwiki-doc-icon' }, h(DocIcon)),
            h('span', { className: 'lwiki-doc-text' },
              h('span', { className: 'lwiki-doc-title' }, title),
              meta ? h('span', { className: 'lwiki-doc-meta' }, meta) : null,
            ),
          ),
          compact ? null : h('span', { className: 'lwiki-pill' }, tag || ''),
          compact
            ? (status ? h('span', { className: 'lwiki-pill' }, status) : null)
            : h('span', { className: 'lwiki-status-line', 'data-tone': tone || undefined }, h('span', { className: 'lwiki-dot' }), status),
        ),
      )
      const modeToggle = h('div', { className: 'lwiki-mode' },
        h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-pressed': browse === 'columns' ? 'true' : 'false', 'aria-label': t('modeColumns'), title: t('modeColumns'), onClick: () => setBrowse('columns') }, h(ColumnsIcon)),
        h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-pressed': browse === 'reader' ? 'true' : 'false', 'aria-label': t('modeReader'), title: t('modeReader'), onClick: () => setBrowse('reader') }, h(ReaderIcon)),
      )
      const openWikiLink = (slug) => { openPage(slug).catch(fail) }
      const wikiNodes = [...grouped.entries()].map(([key, rows]) => ({ id: key, label: labelOf(t, key), count: rows.length, rows }))
      const activeWiki = wikiNodes.some((node) => node.id === wikiGroup) ? wikiGroup : (wikiNodes[0]?.id ?? null)
      const materialLeaves = materialNodes.flatMap((node) => node.children ?? [])
      const activeMaterial = materialLeaves.some((node) => node.id === materialGroup) ? materialGroup : (materialLeaves[0]?.id ?? null)
      const wikiLeaf = (row, compact) => {
        const title = row.title || row.slug
        const when = formatWhen(row.published?.editedAt || row.draft?.editedAt || '')
        return docRow(row.slug, page?.slug === row.slug, title, compact ? (row.slug !== title ? row.slug : '') : (when || row.slug), labelOf(t, row.pageType), labelOf(t, row.status), toneOf(row.status), () => openWikiLink(row.slug), compact)
      }
      const materialLeafRow = (file, compact) => {
        const when = formatWhen(file.item.updatedAt || file.item.createdAt || '')
        const meta = compact ? file.meta : [when, file.meta].filter(Boolean).join(' · ')
        const status = materialStatusOf(file.item)
        return docRow(file.id, materialFocus === file.id, file.title, meta, file.folder, labelOf(t, status), toneOf(status), () => setMaterialFocus(file.id), compact)
      }
      const pageTitleText = page?.title || page?.slug || ''
      const editedAt = page?.published?.editedAt || page?.draft?.editedAt || ''
      const aliases = page?.published?.aliases || page?.draft?.aliases || []
      const backlinkSlugs = page ? [...new Set([
        ...(page.backlinks ?? []),
        ...pages.filter((item) => item.slug !== page.slug && (item.links ?? []).includes(page.slug)).map((item) => item.slug),
      ])] : []
      const traceSubject = tab === 'wiki' ? page : focusedFile?.item
      const traceRuns = Array.isArray(traceSubject?.runs) ? traceSubject.runs : []
      const chosenRun = traceRuns.find((run) => run.id === traceRun) ?? traceRuns[0] ?? null
      const activeTrace = chosenRun?.trace ?? traceSubject?.trace
      const traceTitle = tab === 'wiki' ? (page?.title || page?.slug) : focusedFile?.title
      const traceRef = tab === 'wiki' ? page?.slug : focusedFile?.item?.id
      const traceButton = h('button', {
        type: 'button',
        className: 'lwiki-icon-btn',
        'aria-label': t('tracePipeline'),
        'aria-pressed': traceOpen ? 'true' : 'false',
        onClick: (event) => { event.stopPropagation(); setTraceOpen((open) => !open) },
      }, h(TraceIcon))
      const tracePanel = (tree, docTitle, runs, chosen, onPickRun, subjectRef) => {
        const rows = flattenTrace(tree)
        if (!rows.length) return h('section', { className: 'lwiki-trace' }, h('p', { className: 'lwiki-empty' }, t('traceEmpty')))
        const selected = rows.find((row) => row.node.id === tracePick.spanId)?.node ?? rows[0].node
        const detailTab = tracePick.tab || 'overview'
        const spanWindow = traceWindowOf(rows)
        const stages = rows.filter((row) => row.depth === 1)
        const stageRows = stages.length ? stages : rows
        const stageDone = stageRows.filter((row) => row.node.status === 'done').length
        const activeMs = stageRows.reduce((sum, row) => sum + (Number(row.node.durationMs) || 0), 0)
        const shownMs = String(chosen?.id ?? '').startsWith('chain:') ? activeMs : spanWindow.span
        // 流水线标题看这次加工有没有收口。中间失败后已经重试成功的步骤留在链上，不把整份产物改成部分完成。
        const runStatus = chosen?.status
        const headTone = runStatus === 'failed' ? 'error' : runStatus === 'partial' || runStatus === 'cancelled' || runStatus === 'running' ? 'warn' : 'ok'
        const headLabel = runStatus === 'failed' ? t('traceFailed')
          : runStatus === 'partial' || runStatus === 'cancelled' ? t('tracePartial')
            : runStatus === 'running' ? t('traceRunning')
              : t('traceDone')
        const ticks = [0, 20, 40, 60, 80, 100]
        const overview = h(React.Fragment, null,
          h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceStatus')), h('span', { className: 'lwiki-trace-kv-val' }, labelOf(t, TRACE_STATUS[selected.status] ?? selected.status))),
          h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceStarted')), h('span', { className: 'lwiki-trace-kv-val' }, selected.startedAt || '—')),
          h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceFinished')), h('span', { className: 'lwiki-trace-kv-val' }, selected.finishedAt || '—')),
          h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceDuration')), h('span', { className: 'lwiki-trace-kv-val' }, formatTraceDuration(selected.durationMs))),
          selected.errorMessage ? h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceError')), h('span', { className: 'lwiki-trace-kv-val' }, traceReason(t, selected.errorMessage))) : null,
          selected.output?.reason ? h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceError')), h('span', { className: 'lwiki-trace-kv-val' }, traceReason(t, selected.output.reason))) : null,
          traceSubject?.unabsorbed?.length ? h('div', { className: 'lwiki-trace-kv' }, h('span', { className: 'lwiki-trace-kv-key' }, t('traceHistory')), h('span', { className: 'lwiki-trace-kv-val' }, t('traceUnabsorbed'))) : null,
        )
        const detail = detailTab === 'input' ? h('pre', { className: 'lwiki-trace-detail' }, traceText(selected.input ?? {}))
          : detailTab === 'output' ? h('pre', { className: 'lwiki-trace-detail' }, traceText(selected.output ?? {}))
            : detailTab === 'raw' ? h('pre', { className: 'lwiki-trace-detail' }, traceText(selected))
              : overview
        return h('section', { className: 'lwiki-trace' },
          h('header', { className: 'lwiki-trace-head' },
            h('div', { className: 'lwiki-trace-overline' }, t('tracePipeline')),
            h('div', { className: 'lwiki-trace-title-row' },
              h('h3', { className: 'lwiki-trace-doc', title: docTitle }, docTitle || t('tracePipeline')),
              h('span', { className: 'lwiki-trace-chip', 'data-tone': headTone }, headLabel),
            ),
            h('div', { className: 'lwiki-trace-stats' },
              h('span', { className: 'lwiki-trace-stat' }, h('span', { className: 'lwiki-trace-stat-label' }, t('traceDuration')), h('span', { className: 'lwiki-trace-stat-value' }, formatTraceDuration(shownMs))),
              h('span', { className: 'lwiki-trace-stat' }, h('span', { className: 'lwiki-trace-stat-label' }, t('traceStages')), h('span', { className: 'lwiki-trace-stat-value' }, `${stageDone}/${stageRows.length}`)),
            ),
            (runs?.length ?? 0) > 0 ? h('div', { className: 'lwiki-trace-commits' },
              h('span', { className: 'lwiki-trace-stat-label' }, t('traceHistory')),
              ...runs.map((run) => h('button', {
                key: run.id,
                type: 'button',
                className: 'lwiki-trace-commit',
                'aria-pressed': run.id === (chosen?.id ?? runs[0]?.id) ? 'true' : 'false',
                onClick: () => onPickRun(run.id),
              },
                h('span', { className: 'lwiki-trace-commit-title' }, run.title || t('traceHistory')),
                h('span', { className: 'lwiki-trace-commit-meta' }, `${formatWhen(run.startedAt) || run.startedAt} · ${formatTraceDuration(run.durationMs)}`),
              )),
            ) : null,
            (chosen?.changes?.length ?? 0) > 0 ? h('div', { className: 'lwiki-trace-changes' },
              h('span', { className: 'lwiki-trace-stat-label' }, t('traceChanges')),
              ...chosen.changes.map((change) => h('div', {
                key: `${change.kind}:${change.ref}`,
                className: 'lwiki-trace-change',
                'data-current': change.ref === subjectRef ? 'true' : undefined,
              },
                h('span', { className: 'lwiki-trace-change-title' }, change.title || change.ref),
                h('span', { className: 'lwiki-trace-change-action' }, [
                  t(`traceChange_${change.action}`) === `traceChange_${change.action}` ? change.action : t(`traceChange_${change.action}`),
                  change.note ? (t(`traceNote_${change.note}`) === `traceNote_${change.note}` ? change.note : t(`traceNote_${change.note}`)) : '',
                ].filter(Boolean).join(' · ')),
              )),
            ) : null,
          ),
          h('div', { className: 'lwiki-trace-ruler', 'aria-hidden': 'true' },
            h('span'),
            h('span'),
            h('span', { className: 'lwiki-trace-ruler-track' }, ticks.map((pct) => h('span', {
              key: pct,
              className: 'lwiki-trace-tick',
              'data-edge': pct === 0 ? 'first' : pct === 100 ? 'last' : undefined,
              style: { left: `${pct}%` },
            },
              h('span', { className: 'lwiki-trace-tick-line' }),
              formatTraceClock((spanWindow.span * pct) / 100),
            ))),
          ),
          h('div', { className: 'lwiki-trace-scroll', role: 'tree' }, rows.map(({ node, depth }) => {
            const bar = traceBarOf(node, spanWindow)
            return h('button', {
              key: node.id,
              type: 'button',
              className: 'lwiki-trace-row',
              role: 'treeitem',
              'aria-current': node.id === selected.id ? 'true' : undefined,
              onClick: () => setTracePick({ spanId: node.id, tab: detailTab }),
            },
              h('span', { className: 'lwiki-trace-name', style: { paddingLeft: `${depth * 14}px` } },
                h('span', { className: 'lwiki-trace-dot', 'data-status': node.status }),
                h('span', { className: 'lwiki-trace-label' }, labelOf(t, TRACE_NAMES[node.name] ?? node.name)),
              ),
              h('span', { className: 'lwiki-trace-dur' }, node.status === 'skipped' ? '—' : formatTraceDuration(node.durationMs)),
              h('span', { className: 'lwiki-trace-track' }, h('span', {
                className: 'lwiki-trace-bar',
                'data-status': node.status,
                style: { left: `${bar.left}%`, width: `${bar.width}%` },
              })),
            )
          })),
          h('div', { className: 'lwiki-trace-detail-wrap' },
            h('div', { className: 'lwiki-trace-detail-head' },
              h('span', { className: 'lwiki-trace-dot', 'data-status': selected.status }),
              h('span', { className: 'lwiki-trace-detail-name' }, labelOf(t, TRACE_NAMES[selected.name] ?? selected.name)),
              h('span', { className: 'lwiki-trace-chip', 'data-tone': selected.status === 'done' ? 'ok' : selected.status === 'failed' ? 'error' : 'warn' }, labelOf(t, TRACE_STATUS[selected.status] ?? selected.status)),
            ),
            h('div', { className: 'lwiki-trace-tabs', role: 'tablist' }, ['overview', 'input', 'output', 'raw'].map((id) => h('button', {
              key: id,
              type: 'button',
              className: 'lwiki-trace-tab',
              role: 'tab',
              'aria-selected': detailTab === id ? 'true' : 'false',
              onClick: () => setTracePick({ spanId: selected.id, tab: id }),
            }, t(id === 'overview' ? 'traceOverview' : id === 'input' ? 'traceInput' : id === 'output' ? 'traceOutput' : 'traceRaw')))),
            detail,
          ),
        )
      }
      const pageArticle = page ? h('article', { className: 'lwiki-article' },
        h('header', { className: 'lwiki-article-head' },
          h('div', { className: 'lwiki-article-main' },
            h('h2', { className: 'lwiki-article-title' }, pageTitleText),
            h('div', { className: 'lwiki-pills' },
              page.pageType ? h('span', { className: 'lwiki-pill' }, labelOf(t, page.pageType)) : null,
              h('span', { className: 'lwiki-pill' }, labelOf(t, page.status)),
              page.version != null ? h('span', { className: 'lwiki-pill' }, `v${page.version}`) : null,
              h('span', { className: 'lwiki-pill lwiki-pill-mono' }, page.slug),
            ),
          ),
          h('div', { className: 'lwiki-article-side' },
            editedAt ? h('time', { className: 'lwiki-article-time', dateTime: editedAt }, formatWhen(editedAt)) : null,
            browse === 'reader' ? traceButton : null,
          ),
        ),
        h('div', { className: 'lwiki-md' }, renderMarkdown(liftZeroShares(withoutTitle(body, pageTitleText)), openWikiLink)),
        aliases.length ? h('p', { className: 'lwiki-meta' }, `${t('aliases')}${aliases.join('、')}`) : null,
        backlinkSlugs.length || cited.length ? h('div', { className: 'lwiki-refs' },
          backlinkSlugs.length ? h('div', { className: 'lwiki-ref' },
            h('span', { className: 'lwiki-ref-label' }, t('backlinks')),
            h('span', { className: 'lwiki-ref-links' }, backlinkSlugs.map((slug) => h('button', {
              key: slug, type: 'button', className: 'lwiki-wikilink', onClick: () => openWikiLink(slug),
            }, pages.find((item) => item.slug === slug)?.title || slug))),
          ) : null,
          cited.length ? h('div', { className: 'lwiki-ref' },
            h('span', { className: 'lwiki-ref-label' }, t('sourceDocs')),
            h('span', { className: 'lwiki-ref-links' }, cited.map((id) => {
              const item = materials.find((row) => row.id === id)
              return h('span', { key: id }, item ? materialName(item.sourceRef) : id)
            })),
          ) : null,
        ) : null,
      ) : h('p', { className: 'lwiki-empty' }, t('readerEmpty'))
      const fileMarkdown = (file) => {
        if (file.slice === 'dict' || file.slice === 'domain') {
          const column = file.column
          const lines = []
          if (column.comment) lines.push(`注释：${column.comment}`, '')
          const sampled = Number(column.sampleRows) || Number(column.nullCount ?? 0) + Number(column.nonNullCount ?? 0)
          const nullRate = column.nullRate != null ? shareText(column.nullRate, column.nullCount) : (sampled > 0 ? shareText(column.nullCount / sampled, column.nullCount) : '—')
          const cardinality = column.cardinality === null || column.role === 'masked' || column.role === 'large' ? '—' : String(column.cardinality ?? column.distinctCount ?? 0)
          const selectivity = column.selectivity === null || column.role === 'masked' || column.role === 'large'
            ? '—'
            : (column.selectivity != null ? Number(column.selectivity).toFixed(2) : (column.nonNullCount ? (column.distinctCount / column.nonNullCount).toFixed(2) : '—'))
          lines.push('| 指标 | 数值 |', '| --- | --- |', `| 空值率 | ${nullRate} |`, `| 基数 | ${cardinality} |`, `| 区分度 | ${selectivity} |`, '', valueTable(column).trim())
          return lines.join('\n')
        }
        if (file.slice === 'link') {
          const rel = file.rel
          const lines = []
          if (rel.verdict === 'review') lines.push(t('reviewInProposals'), '')
          if (rel.holdText) lines.push(rel.holdText, '')
          const fixed = (value) => (Number.isFinite(Number(value)) ? Number(value).toFixed(2) : '—')
          const count = (value) => (Number.isFinite(Number(value)) ? String(value) : '—')
          const a = Number(rel.fromDistinct)
          const b = Number(rel.toDistinct)
          const cover = Number(rel.containment)
          const back = Number(rel.reverseContainment)
          const fromInter = Number.isFinite(a) && Number.isFinite(cover) ? Math.round(cover * a) : null
          const toInter = Number.isFinite(b) && Number.isFinite(back) ? Math.round(back * b) : null
          const inter = fromInter ?? toInter
          const overlap = Number.isFinite(inter) && Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.min(a, b, inter)) : null
          const coverCell = (rate, distinct) => {
            if (!Number.isFinite(Number(rate)) || !Number.isFinite(Number(distinct))) return '—'
            return Number.isFinite(overlap) ? `${shareText(rate)}（${overlap}/${distinct}）` : shareText(rate)
          }
          const jaccard = Number.isFinite(overlap) ? `${fixed(rel.jaccard)}（${overlap}/${a + b - overlap}）` : fixed(rel.jaccard)
          lines.push(
            `| 指标 | ${rel.fromTable}.${rel.fromColumn} | ${rel.toTable}.${rel.toColumn} |`,
            '| --- | --- | --- |',
            `| 表总行数 | ${count(rel.fromRows)} | ${count(rel.toRows)} |`,
            `| 基数 | ${count(rel.fromDistinct)} | ${count(rel.toDistinct)} |`,
            `| 区分度 | ${fixed(rel.fromUniqueness)} | ${fixed(rel.toUniqueness)} |`,
            `| 包含率 \\|A∩B\\|/\\|A\\| | ${coverCell(rel.containment, rel.fromDistinct)} | ${coverCell(rel.reverseContainment, rel.toDistinct)} |`,
            `| Jaccard \\|A∩B\\|/\\|A∪B\\| | ${jaccard} | — |`,
          )
          return lines.join('\n')
        }
        if (file.slice === 'fk') return '声明的外键'
        return file.item.content || ''
      }
      const materialArticle = (file) => file ? h('article', { className: 'lwiki-article' },
        h('header', { className: 'lwiki-article-head' },
          h('div', { className: 'lwiki-article-main' },
            h('h2', { className: 'lwiki-article-title' }, file.title),
            h('div', { className: 'lwiki-pills' },
              h('span', { className: 'lwiki-pill' }, file.folder),
              h('span', { className: 'lwiki-pill' }, labelOf(t, materialStatusOf(file.item))),
            ),
          ),
          h('div', { className: 'lwiki-article-side' },
            (file.item.updatedAt || file.item.createdAt) ? h('time', { className: 'lwiki-article-time', dateTime: file.item.updatedAt || file.item.createdAt }, formatWhen(file.item.updatedAt || file.item.createdAt)) : null,
            browse === 'reader' ? traceButton : null,
          ),
        ),
        (file.slice === 'table' || file.slice === 'all') ? failurePanel(file.item) : null,
        h('div', { className: 'lwiki-md' }, renderMarkdown(withoutTitle(fileMarkdown(file), file.title), openWikiLink)),
      ) : h('p', { className: 'lwiki-empty' }, t('readerEmptyMaterial'))
      const removeMaterialButton = focusedFile && (focusedFile.slice === 'table' || focusedFile.slice === 'all') ? h('button', {
        type: 'button', className: 'lwiki-btn', disabled: busy !== '' || runningTasks.length > 0,
        onClick: () => setConfirm({ kind: 'material', id: focusedFile.item.id, name: focusedFile.title }),
      }, t('removeMaterial')) : null
      const promoteButton = page && (page.draft || page.status === 'draft_only' || page.status === 'published_with_draft')
        ? h('button', {
          type: 'button', className: 'lwiki-btn', disabled: busy !== '',
          onClick: () => {
            setBusy('promote')
            call(ctx, `/wiki ${JSON.stringify({ op: 'promote', slug: page.slug, ...scopeOf(baseId) })}`).then(() => openPage(page.slug)).then(() => load(baseId)).catch(fail).finally(() => setBusy(''))
          },
        }, t('promote'))
        : null
      const holdsNode = (node, active, contains) => node.id === active || Boolean(node.rows && contains(node.rows)) || Boolean(node.children?.some((child) => holdsNode(child, active, contains)))
      const browserOf = (nodes, active, setActive, nodePrefix, leafOf, article, contains) => {
        const rowsOf = (list) => {
          for (const node of list) {
            if (node.children?.length) {
              const found = rowsOf(node.children)
              if (found) return found
            } else if (node.id === active) return node.rows ?? []
          }
          return null
        }
        const renderDir = (list) => list.map((node) => {
          const nodeKey = `${nodePrefix}:${node.id}`
          const stored = openNodes[nodeKey]
          if (node.children?.length) {
            const open = stored === false ? false : stored === true || holdsNode(node, active, contains)
            return h('div', { key: node.id },
              dirRow(nodeKey, false, node.label, node.count, () => setOpenNodes((current) => ({ ...current, [nodeKey]: !open })), open),
              open ? h('div', { className: 'lwiki-dir-nest' }, renderDir(node.children)) : null,
            )
          }
          if (browse === 'columns') return dirRow(node.id, node.id === active, node.label, node.count, () => setActive(node.id))
          const open = stored === false ? false : stored === true || contains(node.rows ?? []) || (nodePrefix === 'wiki' && needle !== '')
          return h('div', { key: node.id },
            dirRow(nodeKey, false, node.label, node.count, () => setOpenNodes((current) => ({ ...current, [nodeKey]: !open })), open),
            open ? h('ul', { className: 'lwiki-docs lwiki-docs-tree' }, (node.rows ?? []).map((row) => leafOf(row, true))) : null,
          )
        })
        return h('div', { className: browse === 'reader' ? 'lwiki-browser lwiki-browser-reader' : 'lwiki-browser' },
          h('div', { className: 'lwiki-dir' }, renderDir(nodes)),
          h('div', { className: 'lwiki-pane' }, browse === 'columns'
            ? h('div', { className: 'lwiki-doc-table' },
              h('div', { className: 'lwiki-doc-head' },
                h('span', null, t('colName')),
                h('span', null, t('colTag')),
                h('span', null, t('colStatus')),
              ),
              h('ul', { className: 'lwiki-docs' }, (rowsOf(nodes) ?? []).map((row) => leafOf(row, false))),
            )
            : article),
        )
      }
      const canEmbed = typeof SessionProvider === 'function' && typeof renderSlot === 'function'
      const detailColumn = leadView && canEmbed
        ? h('div', { className: 'lwiki-detail' },
          h('header', { className: 'lwiki-conv-head' },
            h('div', { className: 'lwiki-conv-title' },
              h('nav', { className: 'lwiki-conv-crumbs', 'aria-label': t('sessionHierarchy') },
                h('button', { type: 'button', className: 'lwiki-conv-crumb', onClick: closeLead }, selected?.name || t('nav')),
                h('span', { className: 'lwiki-conv-sep', 'aria-hidden': 'true' }, '/'),
                h('span', { className: 'lwiki-conv-current' }, leadView.label || t('subagentChat')),
              ),
            ),
            h('div', { className: 'lwiki-conv-tabs', role: 'tablist' },
              h('button', {
                type: 'button', role: 'tab', className: 'lwiki-conv-tab',
                'aria-selected': leadTab === 'chat' ? 'true' : 'false',
                onClick: () => setLeadTab('chat'),
              }, t('viewChat')),
              h('button', {
                type: 'button', role: 'tab', className: 'lwiki-conv-tab',
                'aria-selected': leadTab === 'trajectory' ? 'true' : 'false',
                onClick: () => setLeadTab('trajectory'),
              }, t('viewTrajectory')),
            ),
          ),
          h('div', { className: 'lwiki-conv-body' },
            h(LeadConversation, {
              SessionProvider,
              renderSlot,
              session: leadView.reference,
              variant: 'main',
              view: leadTab,
            }),
          ),
        )
        : null
      const asideColumn = asideView && canEmbed
        ? h('aside', { className: 'lwiki-side', 'aria-label': asideView.label || t('subagentChat') },
          h('div', { className: 'lwiki-side-tab' },
            h('span', { className: 'lwiki-side-title' }, asideView.label || t('subagentChat')),
            h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('close'), onClick: closeAside }, h(CloseIcon)),
          ),
          h('div', { className: 'lwiki-side-body' },
            h(LeadConversation, {
              SessionProvider,
              renderSlot,
              session: asideView.reference,
              variant: 'embedded',
              view: 'chat',
            }),
          ),
        )
        : null
      return h('div', { className: 'lwiki' },
        h('div', { className: 'lwiki-stage' },
          h('div', { className: 'lwiki-stage-main' },
            detailColumn || h(React.Fragment, null,
        h('header', { className: 'lwiki-top' },
          h('div', { className: 'lwiki-title-row' },
            h('nav', { className: 'lwiki-nav', 'aria-label': t('nav') },
              h('button', { type: 'button', className: 'lwiki-back', onClick: leaveBase }, t('nav')),
              h('span', { className: 'lwiki-nav-sep', 'aria-hidden': 'true' }, '/'),
              h('span', { className: 'lwiki-nav-current' }, selected?.name || ''),
            ),
            // 活动按钮与设置按钮都在 tablist 之外：tablist 的 role 与 flex 收缩会吞掉点击，
            // 浮层也需要相对这一行定位，而不是相对某个 tab 格子。
            h('div', { className: 'lwiki-title-actions' },
              h('span', { className: 'lwiki-activity', ref: activityRef },
                activity.toggle({ open: activityOpen, onToggle: () => setActivityOpen((open) => !open) }),
              ),
              h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('settings'), onClick: () => setSettingsId(baseId) }, h(GearIcon)),
            ),
          ),
          h('div', { className: 'lwiki-tabs', role: 'tablist' },
            tabs.map(([id, label, count]) => h('button', {
              key: id, type: 'button', className: 'lwiki-tab', role: 'tab', title: tabHint[id], 'aria-selected': tab === id ? 'true' : 'false', onClick: () => selectTab(id),
            },
              h('span', null, `${label} ${count}`),
              tabMarkNode(id),
            )),
          ),
        ),
        h('div', { className: 'lwiki-main' },
          error ? h('p', { className: 'lwiki-error', role: 'alert' }, error) : null,
          notice ? h('p', { className: 'lwiki-intro' }, notice) : null,
          tab === 'materials' ? h('div', { className: 'lwiki-toolbar' },
            h('div', { className: 'lwiki-filters' }, [
              ['all', t('filterAll'), materials.length],
              ['captured', t('captured'), materials.filter((item) => materialStatusOf(item) === 'captured' || materialStatusOf(item) === 'compiling').length],
              ['decided', t('decided'), materials.filter((item) => materialStatusOf(item) === 'decided').length],
              ['failed', t('failed'), materials.filter((item) => materialStatusOf(item) === 'failed').length],
            ].map(([id, label, count]) => h('button', {
              key: id, type: 'button', className: 'lwiki-chip', 'aria-pressed': materialFilter === id ? 'true' : 'false',
              onClick: () => setMaterialFilter(id),
            }, `${label} ${count}`))),
            h('div', { className: 'lwiki-actions' },
              modeToggle,
              h('button', {
                type: 'button', className: 'lwiki-btn lwiki-btn-primary', disabled: busy !== '' || runningTasks.length > 0 || pendingCompile === 0,
                onClick: () => {
                  setNotice('')
                  setError('')
                  beginCompileMarks()
                  const base = bases.find((item) => item.id === baseId)
                  runOnBase(base, { op: 'compile', sourceName: base?.name || '' }).then((result) => {
                    adoptStartedTask(setOwnTasks, result?.task)
                    return load(baseId)
                  }).catch((err) => {
                    fail(err)
                  })
                },
              }, t('compile')),
            ),
          ) : null,
          tab === 'wiki' ? h('div', { className: 'lwiki-toolbar' },
            h('input', { className: 'lwiki-input', value: query, placeholder: t('search'), 'aria-label': t('search'), onChange: (event) => setQuery(event.target.value) }),
            modeToggle,
          ) : null,
          h('div', { className: 'lwiki-list-scroll' },
          tab === 'sources' ? h('div', { className: 'lwiki-grid' }, bound.map((row) => {
              const menuKey = `ds:${row.id}`
              const collectState = collectStateOf(row.id)
              const collecting = collectState?.state === 'running'
              const scopeTables = selected?.scopes?.[String(row.id)]?.tables ?? row.scope?.tables ?? []
              const captured = capturedInScope(materials, row.id, scopeTables)
              const countText = scopeTables.length ? t('collectCount').replace('{captured}', String(captured)).replace('{scope}', String(scopeTables.length)) : ''
              return sourceCard(row, {
                collectLabel: [collectLabelOf(collectState), countText].filter(Boolean).join(' · '),
                collectTone: collectToneOf(collectState),
                detail: cardScopeDetail(row),
                progress: collecting ? collectState.job : null,
                onOpen: () => {
                  setMenuId(null)
                  openEdit(row)
                  // 打开卡片**不**清除角标：只有点开 tab 才算看过。
                },
                menu: h(React.Fragment, null,
                  h('button', {
                    type: 'button', className: 'lwiki-icon-btn lwiki-more', 'data-lwiki-menu': 'true', 'aria-label': t('more'), 'aria-expanded': menuId === menuKey ? 'true' : 'false',
                    onClick: (event) => { event.stopPropagation(); setMenuId(menuId === menuKey ? null : menuKey) },
                  }, '…'),
                  menuId === menuKey ? h('div', { className: 'lwiki-menu', 'data-lwiki-menu': 'true' },
                    h('button', { type: 'button', className: 'lwiki-menu-item', disabled: compileLive || collecting, onClick: () => collectSaved(row) }, t('collect')),
                    h('button', { type: 'button', className: 'lwiki-menu-item', onClick: () => { setMenuId(null); openEdit(row, 'scope') } }, t('editScope')),
                  ) : null,
                ),
              })
            }),
            h('button', { type: 'button', className: 'lwiki-source-add', onClick: openAdd }, h(PlusIcon), h('span', null, t('addSourceCard'))),
          ) : null,
          tab === 'materials' ? (
            shownMaterials.length === 0 ? h('p', { className: 'lwiki-empty' }, t('emptyMaterials')) : browserOf(materialNodes, activeMaterial, setMaterialGroup, 'mat', materialLeafRow, h('div', null, materialArticle(focusedFile), removeMaterialButton ? h('div', { className: 'lwiki-actions' }, removeMaterialButton) : null), (rows) => rows.some((file) => file.id === materialFocus))
          ) : null,
          tab === 'wiki' ? (
            visiblePages.length === 0 ? h('p', { className: 'lwiki-empty' }, t('emptyPages')) : browserOf(wikiNodes, activeWiki, setWikiGroup, 'wiki', wikiLeaf, h('div', null, pageArticle, promoteButton ? h('div', { className: 'lwiki-actions' }, promoteButton) : null), (rows) => Boolean(page && rows.some((row) => row.slug === page.slug)))
          ) : null,
          tab === 'proposals' ? (
            proposals.length === 0 ? h('p', { className: 'lwiki-empty' }, t('emptyProposals')) : h('ul', { className: 'lwiki-cards' }, proposals.map((item) => h('li', { key: item.id },
              h('button', {
                type: 'button', className: 'lwiki-card', 'aria-current': view?.id === item.id ? 'page' : undefined,
                onClick: () => setView({
                  id: item.id,
                  kind: item.kind,
                  title: item.kind === 'review' ? t('reviewAsk') : item.slug,
                  slug: item.slug,
                  guide: item.kind === 'review' && !item.brief,
                  body: item.brief || item.reason || (item.reasons ?? []).join('\n'),
                }),
              },
                h('span', { className: 'lwiki-card-text' },
                  h('span', { className: 'lwiki-card-title' }, item.kind === 'review' ? t('reviewAsk') : item.slug),
                  h('span', { className: 'lwiki-card-meta' }, item.kind === 'review' ? item.slug : labelOf(t, item.kind)),
                  item.kind === 'review' ? null : (item.reason ? h('span', { className: 'lwiki-card-meta' }, item.reason) : null),
                ),
              ),
            )))
          ) : null,
          ),
        ),
            ),
          ),
          asideColumn,
        ),
        activityOpen ? h('div', { className: 'lwiki-session-panel' }, activity.popover()) : null,
        floatingLeadNode,
        tab === 'materials' && browse === 'columns' && focusedFile ? drawer('lwiki-material-title', focusedFile.title,
          materialArticle(focusedFile),
          removeMaterialButton,
          () => setMaterialFocus(null),
          true,
          traceButton,
        ) : null,
        tab === 'wiki' && browse === 'columns' && page ? drawer('lwiki-page-title', page.title || page.slug,
          pageArticle,
          promoteButton,
          () => setPage(null),
          true,
          traceButton,
        ) : null,
        traceOpen ? (browse === 'columns'
          ? h('div', { className: 'lwiki-mask', onClick: () => setTraceOpen(false) }, h('div', {
            className: 'lwiki-dialog lwiki-dialog-wide lwiki-trace-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'lwiki-trace-title',
            onClick: (event) => event.stopPropagation(),
          },
            h('div', { className: 'lwiki-dialog-head' },
              h('h2', { id: 'lwiki-trace-title' }, t('tracePipeline')),
              h('button', { type: 'button', className: 'lwiki-icon-btn', 'aria-label': t('close'), onClick: () => setTraceOpen(false) }, h(CloseIcon)),
            ),
            h('div', { className: 'lwiki-dialog-body' }, tracePanel(activeTrace, traceTitle, traceRuns, chosenRun, setTraceRun, traceRef)),
          ))
          : drawer('lwiki-trace-title', t('tracePipeline'), tracePanel(activeTrace, traceTitle, traceRuns, chosenRun, setTraceRun, traceRef), null, () => setTraceOpen(false), true)
        ) : null,
        baseDialog,
        sourceDialog,
        confirmDialog,
        viewDialog,
      )
    }
  },
  meta: () => ({
    stylesheets: {
      'wiki/client.js': {
        // 内联文本：不引用 factory 内的变量，也不新增顶层 const
        // （combo 会把多个包的脚本拼成同一段，顶层同名声明会 SyntaxError）。
        // 模板字面量：CSS 原文直接嵌入，不需要 JSON 转义。
        // （之前用 JSON.stringify 二次转义，把换行写成了字面 \\n，整份样式失效过。）
        text: () => `
.lwiki { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-size: 14px; line-height: 22px; }
.lwiki-head { display: flex; flex-direction: column; align-items: stretch; gap: 0; box-sizing: border-box; padding: 8px 16px 10px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-top { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 0; box-sizing: border-box; padding: 8px 16px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); overflow: visible; }
.lwiki-title-row { display: flex; align-items: center; gap: 12px; min-width: 0; min-height: 30px; padding-inline-start: max(0px, calc(var(--dsh-frame-leading-clearance, 0px) - 16px)); }
.lwiki-title-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; margin-left: auto; }
.lwiki-top .lwiki-nav { flex: 1 1 auto; margin: 0; }
.lwiki-top .lwiki-tabs { flex: 0 0 auto; flex-wrap: wrap; gap: 2px 16px; min-width: 0; margin-top: 4px; padding: 0 0 0 6px; align-items: flex-end; }
.lwiki-titles { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.lwiki-head h1 { flex: 1 1 auto; min-width: 0; margin: 0; padding: 4px 6px; font-size: 14px; line-height: 20px; font-weight: 500; }
.lwiki-sub { margin: 2px 0 0; padding-inline-start: max(6px, calc(var(--dsh-frame-leading-clearance, 0px) - 10px)); font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
.lwiki-filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.lwiki-chip { height: 28px; padding: 0 10px; border: 0; border-radius: 14px; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 13px; line-height: 20px; cursor: pointer; }
.lwiki-chip[aria-pressed='true'], .lwiki-chip:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-chip:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-dialog-wide { width: min(720px, 100%); }
.lwiki-nav { display: flex; align-items: center; gap: 4px; min-width: 0; margin: 0; }
.lwiki-nav-current { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 4px 6px; font-size: 14px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.lwiki-nav-sep { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); font-size: 14px; line-height: 20px; }
.lwiki-kb-shell { position: relative; display: flex; flex-direction: column; }
.lwiki-group { display: flex; align-items: center; gap: 6px; width: 100%; margin: 8px 0 4px; padding: 4px 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 18px; font-weight: 500; text-align: left; cursor: pointer; }
.lwiki-group:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-group .lwiki-status { margin-left: auto; }
.lwiki-caret { flex: 0 0 auto; transition: transform 120ms ease; }
.lwiki-caret[data-open='true'] { transform: rotate(90deg); }
.lwiki-md h2, .lwiki-md h3, .lwiki-md h4 { margin: 12px 0 6px; font-weight: 500; }
.lwiki-md h2 { font-size: 16px; line-height: 24px; }
.lwiki-md h3 { font-size: 14px; line-height: 22px; }
.lwiki-md h4 { font-size: 13px; line-height: 20px; }
.lwiki-md strong { font-weight: 500; }
.lwiki-md > :first-child { margin-top: 0; }
.lwiki-md p, .lwiki-md li { margin: 0 0 6px; }
.lwiki-md ul { margin: 0 0 8px; padding-left: 18px; }
.lwiki-md code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.lwiki-table-wrap { overflow: auto; margin: 0 0 12px; }
.lwiki-md table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; }
.lwiki-md th, .lwiki-md td { padding: 6px 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); text-align: left; vertical-align: top; white-space: nowrap; }
.lwiki-md th { font-weight: 500; color: var(--dsw-alias-label-secondary); }
.lwiki-job-mid { flex: 1 1 160px; display: flex; flex-wrap: nowrap; align-items: center; justify-content: center; gap: 8px; min-width: 0; }
.lwiki-job-label { flex: 0 1 auto; min-width: 0; max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.lwiki-job-mid .lwiki-bar { flex: 0 0 72px; }
.lwiki-bar[data-indeterminate='true'] > span { width: 40%; animation: lwiki-slide 1.1s ease-in-out infinite; }
@keyframes lwiki-slide { from { transform: translateX(-130%); } to { transform: translateX(280%); } }
@keyframes lwiki-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .lwiki-bar[data-indeterminate='true'] > span { animation: none; width: 100%; opacity: 0.45; }
  .lwiki-spin { animation: none; }
}
.lwiki-db-trigger { display: inline-flex; align-items: center; gap: 6px; height: 28px; margin-bottom: 12px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; cursor: pointer; }
.lwiki-db-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-db-trigger:disabled { cursor: not-allowed; opacity: 0.4; }
.lwiki-db-trigger:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-db-mask { position: fixed; inset: 0; z-index: 91; background: transparent; }
.lwiki-db-pop { position: fixed; z-index: 92; max-height: min(360px, 60vh); overflow: auto; padding: 6px 8px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv3); }
.lwiki-scope-head { display: flex; align-items: center; gap: 4px; }
.lwiki-scope-head .lwiki-group { width: auto; margin: 0; }
.lwiki-scope-head .lwiki-check { flex: 1; min-width: 0; }
.lwiki-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; flex: 0 0 auto; margin-bottom: 12px; }
.lwiki-toolbar .lwiki-input { max-width: 320px; }
.lwiki-toolbar .lwiki-filters { margin: 0; flex: 0 1 auto; }
.lwiki-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex: 0 0 auto; }
.lwiki-tabs { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 0; overflow: visible; }
.lwiki-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; min-height: 35px; margin: 0; padding: 10px 0 9px; border: 0; border-radius: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 13px; line-height: 16px; font-weight: 500; cursor: pointer; overflow: visible; }
.lwiki-tab:hover { background: transparent; color: var(--dsw-alias-label-primary); }
.lwiki-tab[aria-selected='true'] { background: transparent; color: var(--dsw-alias-state-business-primary); }
.lwiki-tab[aria-selected='true']::after { content: ''; position: absolute; right: 0; bottom: -1px; left: 0; height: 2px; border-radius: 2px; background: var(--dsw-alias-state-business-primary); }
.lwiki-tab-mark { position: absolute; top: 8px; right: -8px; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); box-shadow: 0 0 0 1.5px var(--dsw-alias-bg-base); pointer-events: none; }
.lwiki-tab-mark[data-tone='ok'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-tab-mark[data-tone='warn'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-tab-mark[data-tone='error'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-tab-badge { position: absolute; top: 2px; right: -12px; box-sizing: border-box; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-primary-foreground, #fff); font-size: 9px; line-height: 14px; font-weight: 500; text-align: center; white-space: nowrap; box-shadow: 0 0 0 1.5px var(--dsw-alias-bg-base); pointer-events: none; }
.lwiki-tab-spin { display: inline-flex; flex: 0 0 auto; align-items: center; color: var(--dsw-alias-state-business-primary); }
.lwiki-nav-accessory { display: inline-flex; align-items: center; justify-content: center; line-height: 0; color: var(--dsw-alias-state-business-primary); }
.lwiki-nav-count { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; font-size: 10px; line-height: 16px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary-foreground, #fff); background: var(--dsw-alias-state-success-primary); }
.lwiki-nav-count[data-tone='error'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-nav-count[data-tone='warn'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-nav-mark { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); box-shadow: 0 0 0 1.5px var(--dsw-alias-bg-base); }
.lwiki-nav-mark[data-tone='ok'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-nav-mark[data-tone='warn'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-nav-mark[data-tone='error'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-scope-label { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; flex: 1 1 auto; }
.lwiki-scope-label > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-scope-desc { flex: 0 1 auto; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-spin { flex: 0 0 auto; animation: lwiki-spin 0.8s linear infinite; }
.lwiki-tab:focus-visible, .lwiki-btn:focus-visible, .lwiki-row:focus-visible, .lwiki-kind:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-head, .lwiki-top, .lwiki-tabs, .lwiki-job { flex: 0 0 auto; }
.lwiki-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 12px 16px 48px; }
.lwiki-stage { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; }
.lwiki-stage-main { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; }
.lwiki-main { position: relative; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: 12px 16px 0; }
.lwiki-detail { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; background: var(--dsw-alias-bg-base); }
.lwiki-conv-head { flex: none; box-sizing: border-box; min-height: 76px; padding: 10px 28px 0 20px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-conv-title { display: flex; align-items: center; min-height: 30px; }
.lwiki-conv-crumbs { display: flex; align-items: center; gap: 4px; min-width: 0; }
.lwiki-conv-sep { color: var(--dsw-alias-label-caption); font-size: 14px; line-height: 20px; }
.lwiki-conv-crumb { max-width: 220px; overflow: hidden; padding: 4px 8px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 14px; line-height: 20px; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.lwiki-conv-current { max-width: 280px; overflow: hidden; padding: 4px 8px; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 20px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-conv-tabs { display: flex; gap: 32px; min-height: 35px; }
.lwiki-conv-tab { position: relative; min-height: 35px; padding: 10px 0 9px; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 16px; font-weight: 500; cursor: pointer; }
.lwiki-conv-tab[aria-selected='true'] { color: var(--dsw-alias-state-business-primary); }
.lwiki-conv-tab[aria-selected='true']::after { content: ''; position: absolute; right: 0; bottom: -1px; left: 0; height: 2px; border-radius: 2px; background: var(--dsw-alias-state-business-primary); }
.lwiki-conv-body { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.lwiki-conv-body > * { flex: 1 1 auto; min-height: 0; min-width: 0; }
/* 详情页直接挂 conversation.content，没有宿主 .root。缺了 active 阶段这两条，
   正文按 flex-basis:0 收缩，记录从输入框下面溢出来，输入框就卡在消息中间。
   口径对齐 ConversationRoot：正文跟着内容长高，输入框吸在滚动区底部。 */
.lwiki-conv-body [data-conversation-content] { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.lwiki-conv-body [data-conversation-content][data-content-phase='active'] [data-conversation-scroll] { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.lwiki-conv-body [data-conversation-content][data-content-phase='active'] [data-slot='conversation.session'] > * { flex: 1 0 auto; min-height: auto; }
.lwiki-conv-body [data-conversation-content][data-content-phase='active'] [data-composer-seat] { position: sticky; bottom: 0; z-index: 9; display: flex; flex: none; flex-direction: column; margin-top: auto; overflow-anchor: none; will-change: transform; background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent) 0px, var(--dsw-alias-bg-base) 36px); }
.lwiki-conv-body [data-conversation-scroll]:has([data-conversation-composer-overlay]) { position: relative; }
.lwiki-conv-body [data-conversation-scroll]:has([data-conversation-composer-overlay]) [data-slot='conversation.session'] > * { flex: 1 1 0; min-height: 0; overflow: hidden; }
.lwiki-conv-body [data-conversation-scroll]:has([data-conversation-composer-overlay]) [data-composer-seat] { position: absolute; right: var(--dsh-scrollbar-width, 0px); bottom: 0; left: 0; margin-top: 0; }
.lwiki-side { display: flex; flex: 0 0 420px; flex-direction: column; width: 420px; min-width: 0; min-height: 0; border-left: 0.5px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-bg-base); }
.lwiki-side-tab { display: flex; flex: none; align-items: center; gap: 8px; height: 38px; padding: 0 8px 0 12px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-side-title { flex: 1 1 auto; min-width: 0; overflow: hidden; font-size: 13px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-side-body { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.lwiki-side-body > * { flex: 1 1 auto; min-height: 0; min-width: 0; }
.lwiki-session-panel { position: absolute; top: 48px; right: 16px; z-index: 30; width: min(360px, calc(100% - 32px)); min-width: min(300px, 100%); max-height: calc(100% - 72px); overflow: auto; }
.lwiki-list-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; padding-bottom: 32px; }
.lwiki-list-scroll:has(.lwiki-browser) { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0; }
.lwiki-drawer-mask { position: fixed; inset: 0; z-index: 70; display: flex; justify-content: flex-end; background: var(--dsw-alias-bg-mask-1); }
.lwiki-drawer { display: flex; flex-direction: column; width: min(560px, 100%); height: 100%; background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv3); }
.lwiki-drawer-head, .lwiki-drawer-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: 0 0 auto; padding: 16px; }
.lwiki-drawer-head h2 { min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; line-height: 24px; font-weight: 500; }
.lwiki-drawer-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 16px 24px; }
.lwiki-drawer-body .lwiki-job { margin: 0 0 16px; }
.lwiki-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.lwiki-icon-btn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-icon-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-more { position: absolute; top: 10px; right: 10px; }
.lwiki-menu { position: absolute; z-index: 4; top: 42px; right: 10px; min-width: 148px; padding: 4px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv3); }
.lwiki-menu-item { display: flex; align-items: center; width: 100%; height: 32px; padding: 0 10px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; }
.lwiki-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-menu-item:disabled { cursor: not-allowed; opacity: 0.4; }
.lwiki-drawer-quiet .lwiki-drawer-head { justify-content: flex-end; }
.lwiki-drawer-quiet .lwiki-drawer-head h2 { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.lwiki-drawer-doc { width: min(760px, 100%); }
.lwiki-drawer .lwiki-pills { margin: 0 0 12px; }
.lwiki-docs > li.lwiki-doc { cursor: default; }
.lwiki-menu-danger { color: var(--dsw-alias-state-error-primary); }
@media (max-width: 720px) {
  [data-platform='darwin'] .lwiki-drawer-head { padding-top: calc(16px + var(--dsh-frame-top-clearance, 0px)); }
}
.lwiki-intro, .lwiki-empty, .lwiki-meta { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
.lwiki-error { margin: 0 0 12px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
.lwiki-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.lwiki-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.lwiki-kb { box-sizing: border-box; display: flex; flex: 1 1 auto; flex-direction: column; align-items: stretch; gap: 8px; width: 100%; height: 126px; min-height: 126px; padding: 14px 16px 12px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); color: inherit; font: inherit; text-align: left; cursor: pointer; }
button.lwiki-card { width: 100%; font: inherit; text-align: left; cursor: pointer; }
button.lwiki-card[aria-current='page'] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-kb:hover { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-kb:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-source-add { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; box-sizing: border-box; width: 100%; height: 112px; min-height: 112px; padding: 12px 16px; border: 0.5px dashed var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-xl); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 13px; line-height: 20px; cursor: pointer; }
.lwiki-source-add svg { width: 22px; height: 22px; }
.lwiki-source-add:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-source-add:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-grid > .lwiki-source-add { height: 126px; min-height: 126px; }
.lwiki-kn-bind-form { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.lwiki-kn-bind-grants { display: flex; flex-direction: column; gap: 8px; }
.lwiki-kb-title { font-size: 14px; line-height: 22px; font-weight: 500; }
.lwiki-back { height: auto; padding: 4px 6px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }
.lwiki-back:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-card { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
.lwiki-card-text { min-width: 0; }
.lwiki-card-title { font-size: 14px; line-height: 22px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-card-meta { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.lwiki-kinds { display: flex; gap: 8px; margin-bottom: 12px; }
.lwiki-kind { height: 28px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: 14px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; }
.lwiki-kind[aria-pressed='true'] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-kind:disabled { cursor: not-allowed; opacity: 0.45; }
.lwiki-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.lwiki-label { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.lwiki-input { box-sizing: border-box; width: 100%; height: 32px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; line-height: 22px; }
.lwiki-input:focus { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.lwiki-btn { box-sizing: border-box; display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.lwiki-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-btn:disabled { cursor: not-allowed; opacity: 0.4; }
.lwiki-btn-primary { height: 32px; padding: 0 12px; border: 0; border-radius: 16px; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-size: 13px; line-height: 20px; }
.lwiki-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.lwiki-list { list-style: none; margin: 0; padding: 0; }
.lwiki-row { display: flex; width: 100%; align-items: center; gap: 8px; min-width: 0; padding: 5px 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lwiki-row:hover, .lwiki-row[aria-current='page'] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-row-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-card > .lwiki-row { flex: 1; padding: 0; }
.lwiki-card > .lwiki-row .lwiki-card-text { display: flex; flex-direction: column; gap: 2px; }
.lwiki-status { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.lwiki-mask { position: fixed; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--dsw-alias-bg-mask-1); }
.lwiki-dialog { display: flex; flex-direction: column; width: min(560px, 100%); max-height: min(640px, 100%); border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv3); }
.lwiki-dialog-head, .lwiki-dialog-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px; }
.lwiki-dialog-head h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.lwiki-dialog-body { flex: 1 1 auto; min-height: 120px; overflow: auto; padding: 0 16px; }
.lwiki-dialog[aria-labelledby='lwiki-kn-create'] { height: min(600px,100%); width: min(790px,100%); }
.lwiki-dialog[aria-labelledby='lwiki-kn-create'] .lwiki-dialog-body { overflow: hidden; min-height: 0; padding: 0; border-block: .5px solid var(--dsw-alias-border-l3); }
.lwiki-config { height:100%; display:grid; grid-template-columns:148px minmax(0,1fr); grid-template-rows:minmax(0,1fr); }
.lwiki-config nav { display:flex; flex-direction:column; gap:4px; padding:12px; border-right:1px solid var(--dsw-alias-border-l3); overflow:auto }
.lwiki-config nav button { padding:9px; border-radius:var(--dsw-radius-md); text-align:left; }
.lwiki-config nav button[aria-pressed=true],.lwiki-event[aria-pressed=true] { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-state-business-primary); font-weight:500 }
.lwiki-config-content { display:flex; flex-direction:column; gap:14px; padding:18px; overflow:auto; min-height:0; }
.lwiki-config-content>* { flex:none }
.lwiki-config-content label { font-size:13px }
.lwiki-config-content .lwiki-input { display:block; box-sizing:border-box; width:100%; margin-top:6px }
.lwiki-config-content textarea.lwiki-input { min-height:90px; resize:vertical }
.lwiki-config-field { display:grid; grid-template-columns:minmax(0,1fr) minmax(78px,36%); gap:10px; align-items:center }
.lwiki-run-history summary { cursor:pointer; font-size:13px; margin-bottom:6px }
.lwiki-run-history .lwiki-filters { max-height:155px; overflow:auto }
.lwiki-execution { margin:14px 0; border:1px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-lg); container:execution / inline-size; overflow:hidden }
.lwiki-execution>.lwiki-toolbar { padding:10px; border-bottom:1px solid var(--dsw-alias-border-l3); margin:0 }
.lwiki-event-layout { display:grid; grid-template-columns:minmax(0,1fr) 238px }
.lwiki-event-tree { overflow:auto; max-height:460px; padding:8px; overscroll-behavior:contain }
.lwiki-event-tree ul { list-style:none; padding:0; margin:0 }
.lwiki-event-tree ul ul { margin-left:12px; padding-left:12px; border-left:1px solid var(--dsw-alias-border-l3) }
.lwiki-event-tree ul ul>li { position:relative }
.lwiki-event-tree ul ul>li:before { content:''; position:absolute; top:18px; left:-12px; width:12px; border-top:1px solid var(--dsw-alias-border-l3) }
.lwiki-event-row,.lwiki-event { display:flex; align-items:center; min-width:0 }
.lwiki-event { background:none; border:0; padding:8px 6px; flex:1; gap:7px; font:inherit; font-size:13px; text-align:left; color:inherit; cursor:pointer; border-radius:var(--dsw-radius-md) }
.lwiki-event:hover { background:var(--dsw-alias-interactive-bg-hover) }
.lwiki-event>span { flex:1; overflow-wrap:anywhere }
.lwiki-event small { font-size:11px; font-variant-numeric:tabular-nums; color:var(--dsw-alias-label-secondary) }
.lwiki-event[data-state=running] small:last-child { color:var(--dsw-alias-state-business-primary) }
.lwiki-event:is([data-state=failed],[data-state=refused],[data-state=repair],[data-state=rework]) small:last-child { color:var(--dsw-alias-state-warning-primary,currentColor); font-weight:600 }
.lwiki-event-detail { display:flex; flex-direction:column; gap:8px; font-size:13px; border-left:1px solid var(--dsw-alias-border-l3); padding:14px; overflow:auto; max-height:440px }
@container execution (max-width:615px) {
 .lwiki-event-layout { grid-template-columns:100% }
 .lwiki-event-tree { max-height:340px }
 .lwiki-event-detail { border-left:0; border-top:1px solid var(--dsw-alias-border-l3); max-height:185px }
}
@media(max-width:640px) {
 .lwiki-mask:has(.lwiki-config) { padding:10px }
 .lwiki-config { grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr) }
 .lwiki-config nav { flex-direction:row; border-right:0; padding:4px; border-bottom:1px solid var(--dsw-alias-border-l3) }
 .lwiki-config nav button { flex:1; padding:7px 3px; font-size:12px; text-align:center }
 .lwiki-config-content { padding:12px }
}
.lwiki-dialog-compact { height: auto; }
.lwiki-dialog-compact .lwiki-dialog-body { flex: 0 0 auto; min-height: 0; }
.lwiki-check { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 0; font-size: 13px; line-height: 20px; cursor: pointer; }
.lwiki-check input { margin: 0; }
.lwiki-tree { margin: 0 0 8px 22px; }
.lwiki-job { display: flex; align-items: center; gap: 12px; margin: 12px clamp(24px, 4vw, 48px) 0; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
.lwiki-bar { height: 4px; border-radius: 999px; background: var(--dsw-alias-border-l2); overflow: hidden; }
.lwiki-bar > span { display: block; height: 100%; background: var(--dsw-alias-label-primary); }
.lwiki-card-head { display: flex; align-items: center; gap: 10px; height: 22px; min-width: 0; padding-right: 24px; }
.lwiki-card-head > .lwiki-kb-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-kb-head { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; padding-right: 28px; }
.lwiki-kb-head .lwiki-kb-title { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-kb-head .lwiki-card-meta { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-kb-mark { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.lwiki-kb > .lwiki-pills { width: 100%; min-width: 0; margin-top: auto; }
.lwiki-kb > .lwiki-kb-task { width: 100%; min-width: 0; margin-top: auto; display: flex; flex-direction: column; gap: 5px; }
.lwiki-kb-foot { margin-top: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-badge-kb { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-label-secondary); }
.lwiki-badge-kb svg { width: 16px; height: 16px; }
.lwiki-kb-task-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lwiki-kb-task-text { min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 16px; }
.lwiki-kb > .lwiki-kb-task .lwiki-bar { width: 100%; flex: 0 0 auto; }
.lwiki-dir-nest { margin-left: 16px; }
.lwiki-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.lwiki-pill { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 11px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-pill[data-tone='error'] { color: var(--dsw-alias-state-error-primary); }
.lwiki-mode { display: flex; align-items: center; gap: 2px; }
.lwiki-icon-btn[aria-pressed='true'] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-browser { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 220px minmax(0, 1fr); }
.lwiki-browser-reader { grid-template-columns: minmax(220px, 280px) minmax(0, 1fr); }
.lwiki-dir, .lwiki-pane { min-height: 0; overflow: auto; }
.lwiki-dir { border-right: 0.5px solid var(--dsw-alias-border-l3); padding: 4px 8px 24px 0; }
.lwiki-pane { padding: 4px 0 24px 16px; }
.lwiki-dir-row, .lwiki-doc { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lwiki-dir-row { padding: 5px 8px; border-radius: var(--dsw-radius-sm); }
.lwiki-doc { padding: 8px 10px; border-radius: var(--dsw-radius-md); }
.lwiki-doc-table { min-width: 0; }
.lwiki-doc-head, .lwiki-doc-row { display: grid; grid-template-columns: minmax(0, 1fr) max-content 132px; gap: 12px; align-items: center; }
.lwiki-doc-row > .lwiki-pill { justify-self: start; width: fit-content; }
.lwiki-doc-head { padding: 4px 10px 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-doc-lead { display: flex; align-items: center; gap: 10px; min-width: 0; }
.lwiki-doc-icon { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: 0 0 auto; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-tertiary); }
.lwiki-status-line { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; white-space: nowrap; }
.lwiki-status-line[data-tone='ok'] { color: var(--dsw-alias-state-success-primary); }
.lwiki-status-line[data-tone='error'] { color: var(--dsw-alias-state-error-primary); }
.lwiki-status-line[data-tone='active'] { color: var(--dsw-alias-state-business-primary); }
.lwiki-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
.lwiki-dir-row:hover, .lwiki-dir-row[aria-current='page'], .lwiki-doc:hover, .lwiki-doc[aria-current='page'] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-dir-row:focus-visible, .lwiki-doc:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-docs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.lwiki-docs-tree { margin-left: 16px; }
.lwiki-doc-text { min-width: 0; flex: 1; display: flex; flex-direction: column; }
.lwiki-doc-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.lwiki-doc-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.lwiki-article { max-width: 760px; }
.lwiki-article-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.lwiki-article-side, .lwiki-drawer-tools { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.lwiki-article-main { min-width: 0; }
.lwiki-article-time { flex: 0 0 auto; padding-top: 6px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lwiki-article-title { margin: 0 0 10px; font-size: 22px; line-height: 30px; font-weight: 500; }
.lwiki-fail { margin: 0 0 16px; padding: 12px 14px; border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l3)); border-radius: var(--dsw-radius-lg); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1)); }
.lwiki-fail-title { margin: 0 0 10px; color: var(--dsw-alias-state-error-primary); font-size: 13px; line-height: 20px; font-weight: 500; }
.lwiki-fail-label { margin: 0 0 6px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-fail-steps { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.lwiki-fail-step { display: flex; align-items: center; gap: 8px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.lwiki-fail-step[data-state='done'] { color: var(--dsw-alias-state-success-primary); }
.lwiki-fail-step[data-state='failed'] { color: var(--dsw-alias-state-error-primary); font-weight: 500; }
.lwiki-fail-step[data-state='pending'] { color: var(--dsw-alias-label-tertiary); }
.lwiki-fail-mark { flex: 0 0 auto; width: 16px; text-align: center; font-size: 12px; line-height: 18px; }
.lwiki-fail-reason { margin: 0 0 8px; padding: 10px 12px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 18px; white-space: pre-wrap; word-break: break-word; }
.lwiki-fail-hint { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-refs { display: flex; flex-direction: column; gap: 8px; margin-top: 16px; padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-ref { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 12px; align-items: start; font-size: 13px; line-height: 20px; }
.lwiki-ref-label { color: var(--dsw-alias-label-tertiary); }
.lwiki-ref-links { display: flex; flex-wrap: wrap; gap: 8px 12px; }
.lwiki-trace-dialog { height: min(720px, calc(100% - 48px)); }
.lwiki-trace-dialog .lwiki-dialog-head { justify-content: flex-end; }
.lwiki-trace-dialog .lwiki-dialog-head h2 { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.lwiki-trace-dialog .lwiki-dialog-body { display: flex; flex-direction: column; min-height: 0; padding-top: 0; }
.lwiki-trace { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; margin: 0; }
.lwiki-trace-head { flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; padding: 4px 4px 12px; }
.lwiki-trace-commits { display: flex; flex-direction: column; gap: 4px; max-height: 168px; overflow: auto; }
.lwiki-trace-commit { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 8px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.lwiki-trace-commit[aria-pressed="true"] { background: var(--dsw-alias-toolbar-control-active, rgba(0, 0, 0, 0.06)); }
.lwiki-trace-commit-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.lwiki-trace-commit-meta { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.lwiki-trace-changes { display: flex; flex-direction: column; gap: 4px; }
.lwiki-trace-change { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 12px; }
.lwiki-trace-change[data-current="true"] .lwiki-trace-change-title { font-weight: 600; }
.lwiki-trace-change-action { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); }
.lwiki-trace-overline { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; font-weight: 500; letter-spacing: 0.06em; }
.lwiki-trace-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lwiki-trace-doc { min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; line-height: 24px; font-weight: 500; }
.lwiki-trace-chip { flex: 0 0 auto; height: 22px; padding: 0 8px; border-radius: 11px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 22px; }
.lwiki-trace-chip[data-tone='ok'] { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); color: var(--dsw-alias-state-success-primary); }
.lwiki-trace-chip[data-tone='warn'] { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent); color: var(--dsw-alias-state-warn-primary); }
.lwiki-trace-chip[data-tone='error'] { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent); color: var(--dsw-alias-state-error-primary); }
.lwiki-trace-stats { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.lwiki-trace-stat { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; }
.lwiki-trace-stat-label { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-trace-stat-value { color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 20px; font-weight: 500; font-variant-numeric: tabular-nums; }
.lwiki-trace-ruler, .lwiki-trace-row { display: grid; grid-template-columns: minmax(132px, 34%) 64px minmax(0, 1fr); align-items: center; column-gap: 8px; }
.lwiki-trace-ruler { flex: 0 0 auto; height: 28px; padding: 0 4px; border-bottom: 0.5px dashed var(--dsw-alias-border-l3); }
.lwiki-trace-ruler-track, .lwiki-trace-track { position: relative; height: 100%; min-width: 0; }
.lwiki-trace-tick { position: absolute; bottom: 0; display: flex; flex-direction: column; align-items: center; transform: translateX(-50%); color: var(--dsw-alias-label-tertiary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; line-height: 14px; }
.lwiki-trace-tick[data-edge='first'] { transform: none; align-items: flex-start; }
.lwiki-trace-tick[data-edge='last'] { transform: translateX(-100%); align-items: flex-end; }
.lwiki-trace-tick-line { width: 1px; height: 5px; background: var(--dsw-alias-border-l2, var(--dsw-alias-border-l3)); }
.lwiki-trace-scroll { flex: 1 1 auto; min-height: 120px; overflow: auto; }
.lwiki-trace-row { width: 100%; height: 34px; padding: 0 4px; border: 0; border-radius: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; }
.lwiki-trace-row:hover, .lwiki-trace-row[aria-current='true'] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-trace-row:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -2px; }
.lwiki-trace-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.lwiki-trace-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-trace-dur { color: var(--dsw-alias-label-tertiary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; text-align: right; }
.lwiki-trace-track { height: 10px; }
.lwiki-trace-bar { position: absolute; top: 1px; height: 8px; min-width: 2px; border-radius: 2px; background: var(--dsw-alias-label-tertiary); }
.lwiki-trace-bar[data-status='done'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-trace-bar[data-status='failed'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-trace-bar[data-status='skipped'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-trace-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.lwiki-trace-dot[data-status='done'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-trace-dot[data-status='failed'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-trace-dot[data-status='skipped'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-trace-detail-wrap { flex: 0 0 auto; min-height: 0; max-height: 42%; overflow: auto; border-top: 0.5px solid var(--dsw-alias-border-l3); padding-top: 10px; }
.lwiki-trace-detail-head { display: flex; align-items: center; gap: 8px; min-width: 0; margin-bottom: 8px; }
.lwiki-trace-detail-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 22px; font-weight: 500; }
.lwiki-trace-tabs { display: flex; gap: 4px; margin: 0 0 8px; }
.lwiki-trace-tab { height: 24px; padding: 0 8px; border: 0; border-radius: 12px; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.lwiki-trace-tab[aria-selected='true'] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-trace-tab:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-trace-kv { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; padding: 3px 0; font-size: 13px; line-height: 20px; }
.lwiki-trace-kv-key { color: var(--dsw-alias-label-tertiary); }
.lwiki-trace-kv-val { min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.lwiki-trace-detail { margin: 0; padding: 10px 12px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 18px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; }
.lwiki-pill-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.lwiki-settings { display: flex; width: min(920px, 100%); height: min(640px, 100%); overflow: hidden; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv3); }
.lwiki-settings-nav { flex: 0 0 200px; display: flex; flex-direction: column; gap: 2px; min-height: 0; overflow: auto; padding: 16px 12px; border-right: 0.5px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-bg-base); }
.lwiki-settings-brand { margin: 0 8px 12px; font-size: 14px; line-height: 22px; font-weight: 500; }
.lwiki-settings-group { margin: 12px 8px 4px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-settings-item { display: flex; align-items: center; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; }
.lwiki-settings-item:hover, .lwiki-settings-item[aria-current='page'] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-settings-item:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-settings-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.lwiki-settings-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 16px 0; }
.lwiki-settings-head h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.lwiki-settings-sub { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
.lwiki-settings-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 16px; }
.lwiki-settings-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-top: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-settings-form { display: flex; flex-direction: column; gap: 12px; max-width: 420px; }
.lwiki-ds { display: flex; flex-direction: column; align-items: stretch; gap: 6px; box-sizing: border-box; width: 100%; height: 126px; min-height: 126px; padding: 14px 40px 12px 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); color: inherit; font: inherit; text-align: left; cursor: pointer; overflow: hidden; }
.lwiki-ds:hover { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-ds:disabled { cursor: not-allowed; opacity: 0.45; }
.lwiki-ds:disabled:hover { background: var(--dsw-alias-settings-card-fill); }
.lwiki-ds[aria-pressed='true'], .lwiki-ds[aria-current='page'] { border-color: var(--dsw-alias-state-success-primary); }
.lwiki-ds:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-badge-wrap { position: relative; display: inline-flex; flex: 0 0 auto; width: 32px; height: 32px; }
.lwiki-badge-dot { position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--dsw-alias-settings-card-fill); background: var(--dsw-alias-state-warn-primary); }
.lwiki-badge-dot[data-tone='ok'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-badge-dot[data-tone='error'] { background: var(--dsw-alias-state-error-primary); }
.lwiki-badge-dot[data-tone='unknown'] { background: var(--dsw-alias-state-warn-primary); }
.lwiki-badge { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: var(--dsw-radius-md); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); color: var(--dsw-alias-state-success-primary); font-size: 14px; line-height: 20px; font-weight: 500; }
.lwiki-ds .lwiki-kb-title { min-width: 0; }
.lwiki-kb > .lwiki-card-head { height: 22px; flex: 0 0 auto; }
.lwiki-kb > .lwiki-ds-line { height: 20px; flex: 0 0 auto; }
.lwiki-ds-line { display: flex; flex-wrap: nowrap; align-items: center; gap: 10px; height: 20px; min-width: 0; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; }
.lwiki-ds-type { flex: 0 0 auto; }
.lwiki-ds-status { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: 0 1 auto; overflow: hidden; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.lwiki-ds-status[data-tone='ok'] { color: var(--dsw-alias-state-success-primary); }
.lwiki-ds-status[data-tone='warn'] { color: var(--dsw-alias-state-warn-primary); }
.lwiki-ds-status[data-tone='error'] { color: var(--dsw-alias-state-error-primary); }
.lwiki-ds-status[data-tone='active'] { color: var(--dsw-alias-state-business-primary); }
.lwiki-ds-roll { display: flex; align-items: center; height: 18px; min-width: 0; overflow: hidden; }
.lwiki-ds-roll-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-ds-foot { display: flex; flex-direction: column; justify-content: center; gap: 2px; width: 100%; min-width: 0; height: 20px; }
.lwiki-ds-detail { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 16px; }
.lwiki-ds-progress { display: flex; flex-direction: column; justify-content: center; gap: 2px; width: 100%; min-width: 0; }
.lwiki-ds-progress-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; height: 16px; }
.lwiki-ds-progress-row .lwiki-bar { flex: 1 1 auto; min-width: 0; }
.lwiki-ds-cancel { flex: 0 0 auto; width: 16px; height: 16px; }
.lwiki-ds-cancel svg { width: 12px; height: 12px; }
.lwiki-ds-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.85; flex: 0 0 auto; }.lwiki-ds-status > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lwiki-ds-status:not([data-tone]) .lwiki-ds-dot { color: var(--dsw-alias-label-tertiary); }
.lwiki-type-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.lwiki-type { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-height: 96px; padding: 14px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-bg-layer-1); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lwiki-type[aria-pressed='true'] { border-color: var(--dsw-alias-state-success-primary); }
.lwiki-type:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-steps { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 16px; }
.lwiki-step { display: inline-flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
button.lwiki-step { border: 0; margin: 0; padding: 0; background: transparent; font: inherit; cursor: pointer; }
button.lwiki-step:disabled { cursor: default; opacity: 1; color: var(--dsw-alias-label-tertiary); }
button.lwiki-step:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.lwiki-actions .lwiki-intro, .lwiki-actions .lwiki-error, .lwiki-actions .lwiki-db-trigger { margin: 0; }
.lwiki-step[data-state='current'] { color: var(--dsw-alias-label-primary); }
.lwiki-step-index { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: var(--dsw-alias-interactive-bg-hover); font-size: 12px; line-height: 18px; }
.lwiki-step[data-state='current'] .lwiki-step-index { background: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-label-primary-foreground); }
.lwiki-step[data-state='done'] { color: var(--dsw-alias-state-success-primary); }
.lwiki-wizard-mask { z-index: 90; }
.lwiki-base-trigger { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 220px; height: 28px; padding: 0 4px 0 8px; border: none; border-radius: var(--dsw-radius-sm); outline: none; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer; }
.lwiki-base-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-base-trigger:focus-visible { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
.lwiki-base-trigger:disabled { color: var(--dsw-alias-label-dimmed); cursor: default; }
.lwiki-base-trigger-icon { display: inline-flex; flex: 0 0 auto; }
.lwiki-base-trigger-icon svg { width: 14px; height: 14px; }
.lwiki-base-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lwiki-base-chevron { display: inline-flex; flex: 0 0 auto; color: var(--dsw-alias-label-caption); transition: transform 120ms ease; }
.lwiki-base-chevron[data-open='true'] { transform: rotate(180deg); }
.lwiki-base-wrap { position: relative; display: inline-flex; min-width: 0; }
.lwiki-base-menu { position: absolute; bottom: calc(100% + 4px); left: 0; z-index: 30; display: flex; flex-direction: column; min-width: 180px; max-width: 260px; max-height: 280px; overflow-y: auto; padding: 4px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-shadow-md, 0 8px 24px rgba(0, 0, 0, 0.16)); }
.lwiki-base-option { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 8px; border: none; border-radius: var(--dsw-radius-sm); outline: none; background: transparent; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; }
.lwiki-base-option:hover { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-base-option[aria-selected='true'] { color: var(--dsw-alias-state-business-primary); font-weight: 500; }
.lwiki-base-option:focus-visible { box-shadow: inset 0 0 0 2px var(--dsw-alias-state-business-primary); }
.lwiki-base-option-label { display: flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; }
.lwiki-base-badge { flex: none; color: var(--dsw-alias-label-tertiary); font-size: 8px; line-height: 10px; font-weight: 500; letter-spacing: 0.2px; }
@container (max-width: 460px) { .lwiki-base-trigger .lwiki-base-name { display: none; } }
.lwiki-wizard { width: min(840px, 100%); }
.lwiki-wikilink { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
@media (max-width: 720px) { .lwiki-browser, .lwiki-browser-reader { grid-template-columns: 1fr; } .lwiki-dir { border-right: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); } .lwiki-settings { flex-direction: column; } .lwiki-settings-nav { flex-basis: auto; border-right: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); } .lwiki-doc-head, .lwiki-doc-row { grid-template-columns: minmax(0, 1fr) max-content 96px; } }
.lwiki-kn-select { width: auto; min-width: 140px; max-width: 240px; }
.lwiki-kn-stage { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.lwiki-kn-stage .lwiki-browser { flex: 1 1 auto; min-height: 280px; }
.lwiki-kn-overview { display: flex; flex-direction: column; gap: 8px; margin: 0 0 12px; }
.lwiki-kn-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(108px, 1fr)); gap: 8px; }
.lwiki-kn-stat { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: inherit; font: inherit; font-size: 12px; line-height: 18px; text-align: left; }
button.lwiki-kn-stat { cursor: pointer; }
.lwiki-kn-stat b { font-size: 20px; line-height: 26px; font-weight: 500; font-variant-numeric: tabular-nums; }
.lwiki-kn-notes { display: flex; flex-direction: column; gap: 2px; }
.lwiki-kn-claim { padding: 12px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-kn-claim:last-child { border-bottom: 0; }
.lwiki-kn-claim p { margin: 6px 0; }
.lwiki-kn-lead { margin: 0 0 12px; padding: 12px 14px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-kn-h { margin: 16px 0 6px; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.lwiki-kn-edge { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; margin: 4px 0; }
.lwiki-kn-source { display: flex; flex-direction: column; gap: 8px; }
.lwiki-kn-bind { margin: 16px 0; padding: 14px 0 0; border-top: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-kn-preview { margin: 0 0 12px; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); }
.lwiki-kn-check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; line-height: 20px; }
.lwiki-kn-tables { display: flex; flex-wrap: wrap; gap: 8px 12px; margin: 8px 0 12px; }
.lwiki-kn-field { display: grid; grid-template-columns: minmax(0, 1fr) max-content minmax(0, 1.4fr); gap: 10px; width: 100%; padding: 8px 0; border: 0; border-top: 0.5px solid var(--dsw-alias-border-l3); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lwiki-kn-receipt { margin: 0 0 12px; padding: 0 0 12px; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.lwiki-kn-pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow: auto; font-size: 12px; }
.lwiki-kn-num { width: 86px; }
.lwiki-kn-past, .lwiki-kn-infer { margin-top: 16px; }
.lwiki-top .lwiki-title-row { flex-wrap: wrap; row-gap: 4px; }
.lwiki-top .lwiki-nav { max-width: 100%; }
.lwiki-top .lwiki-nav .lwiki-back { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.lwiki-top .lwiki-title-actions { flex-wrap: wrap; max-width: 100%; }
.lwiki-kn-stage { overflow: auto; }
.lwiki-kn-main { container: knowledge / inline-size; }
.lwiki-kn-main > .lwiki-scroll { padding: 4px 0 24px; }
.lwiki-kn-main .lwiki-grid { grid-template-columns: repeat(auto-fill,minmax(min(100%,242px),1fr)); }
.lwiki-kn-empty { display: flex; flex: 1; min-height: 0; flex-direction: column; text-align: center; align-items: center; gap: 8px; overflow: auto; padding: 16px 0; }
.lwiki-kn-empty > :first-child { margin-top: auto; }
.lwiki-kn-empty > :last-child { margin-bottom: auto; }
.lwiki-kn-empty > svg { flex: none; width: 32px; height: 32px; margin-bottom: 5px; color: var(--dsw-alias-label-tertiary); }
.lwiki-kn-empty h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.lwiki-kn-empty .lwiki-meta { margin: 0 0 8px; }
.lwiki-quality { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr)); gap:12px; margin:6px 0 14px; }
.lwiki-quality > div { display:flex; flex-direction:column; gap:3px; padding:12px; background:var(--dsw-alias-interactive-bg-hover); border-radius:var(--dsw-radius-md); }
.lwk-home,.lwk-intro,.lwk-related { font-size:14px; line-height:1.8; overflow-wrap:anywhere; }
.lwk-home h3,.lwk-related h3 { font-size:15px; font-weight:600; margin:22px 0 6px; }
.lwk-caption,.lwk-home small { color:var(--dsw-alias-label-secondary); font-size:12px; }
.lwk-context { display:flex; gap:4px 14px; flex-wrap:wrap; }
.lwk-context button { text-align:left; padding:0; color:var(--dsw-alias-label-primary); border:0; background:none; font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
.lwk-context button:hover { color:var(--dsw-alias-state-business-primary); }
.lwiki-kn-reader .lwiki-kn-lead { padding:0; margin:12px 0 16px; background:none; }
.lwiki-kn-reader .lwiki-kn-lead .lwiki-md,.lwiki-kn-reader .lwiki-kn-claim p:first-child { line-height:1.85; font-size:14px; }
.lwiki-kn-reader .lwiki-kn-lead summary,.lwk-home summary { font-size:12px; color:var(--dsw-alias-label-secondary); cursor:pointer; }
.lwiki-kn-reader .lwiki-kn-lead .lwiki-md p { margin:4px 0; }
.lwk-topic { display:block; width:100%; padding:10px 0; border:0; border-bottom:1px solid var(--dsw-alias-border-l3); text-align:left; background:none; color:var(--dsw-alias-state-business-primary); font:inherit; cursor:pointer; }
.lwk-topic small { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; line-height:1.7; margin-top:3px; }
.lwk-topic:hover span { text-decoration:underline; }
.lwk-related,.lwk-links { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 12px; margin:6px 0 12px; }
.lwk-related h3 { width:100%; }
.lwk-head { display:flex; align-items:center; gap:1px; }
.lwk-head .lwiki-kn-leaf { min-width:0; padding:6px 3px; }
.lwk-head .lwiki-kn-leaf svg { display:none; }
.lwk-head .lwiki-kn-leaf:only-child { padding-left:24px; }
.lwk-module > .lwk-head .lwiki-kn-leaf { font-weight:600; color:var(--dsw-alias-label-primary); }
.lwk-fold { border:none; cursor:pointer; background:none; font:18px/22px sans-serif; width:20px; flex:none; color:var(--dsw-alias-label-tertiary); padding:0; border-radius:4px; }
.lwk-fold[aria-expanded=true] { transform:rotate(90deg); }
.lwk-fold:hover { background:var(--dsw-alias-interactive-bg-hover); }
.lwk-children { margin-left:10px; border-left:1px solid var(--dsw-alias-border-l3); padding-left:3px; }
.lwk-chapter .lwk-children .lwiki-kn-leaf { font-size:12px; padding:4px 9px; }
.lwk-breadcrumbs { display:flex; flex-wrap:wrap; gap:5px; align-items:center; margin:0 0 6px; }
.lwk-breadcrumbs button { color:var(--dsw-alias-label-secondary); padding:0; background:none; border:none; cursor:pointer; font:inherit; font-size:12px; overflow-wrap:anywhere; text-align:left; }
.lwk-breadcrumbs button:hover { color:var(--dsw-alias-state-business-primary); }
.lwk-breadcrumbs button:not(:last-child)::after { content:' /'; color:var(--dsw-alias-label-tertiary); padding-left:4px; }
.lwk-chapter-join summary { cursor:pointer; margin:8px 0; }
.lwk-chapter-join .lwk-join { font-size:14px; line-height:1.75; overflow-wrap:anywhere; color:var(--dsw-alias-label-primary); }
.lwk-index { margin-top:12px; border-top:1px solid var(--dsw-alias-border-l3); padding-top:8px; }
.lwk-home .lwk-section-head { margin:18px 0 6px; }
.lwk-home .lwk-section-head .lwiki-wikilink { color:inherit; font:inherit; }
.lwk-section .lwk-context { margin:10px 0 2px; }
.lwk-section .lwk-context .lwiki-wikilink { font-size:14px; font-weight:500; }
.lwk-links,.lwk-more,.lwk-linked { font-size:13px; color:var(--dsw-alias-label-secondary); }
.lwk-more,.lwk-linked { border-top:1px solid var(--dsw-alias-border-l3); padding-top:12px; margin-top:18px; }
.lwk-links details { max-width:100%; cursor:pointer; }
.lwk-links details button { margin:0 12px 3px 0; }
.lwiki-kn-reader .lwiki-wikilink { color:var(--dsw-alias-state-business-primary); text-decoration:none; padding:0; text-align:left; max-width:100%; overflow-wrap:anywhere; white-space:normal; }
.lwiki-kn-reader .lwiki-wikilink:hover,.lwk-context button:hover { text-decoration:underline; text-underline-offset:3px; }
.lwk-map { padding:10px 0; border-top:1px solid var(--dsw-alias-border-l3); }
.lwk-map .lwk-links button { font:12px/1.7 ui-monospace,monospace; }
.lwk-row { width:100%; display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:12px; align-items:baseline; padding:9px 0; border:none; border-top:1px solid var(--dsw-alias-border-l3); background:none; text-align:left; color:var(--dsw-alias-state-business-primary); font:inherit; cursor:pointer; }
.lwk-row small { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.lwk-row:hover,.lwk-topic:hover { background:var(--dsw-alias-interactive-bg-hover); }
.lwk-home .lwiki-input { width:100%; margin-top:12px; }
.lwk-home details > summary { padding:4px 0; }
.lwk-home code { font:12px/1.6 ui-monospace,monospace; }
.lwk-passage { position:relative; }
.lwk-passage .lwk-trace { position:absolute; top:2px; left:-21px; width:20px; height:22px; color:var(--dsw-alias-label-tertiary); opacity:0; }
.lwk-passage:hover .lwk-trace,.lwk-trace:focus-visible { opacity:1; }
.lwk-source-tool { display:inline-flex; align-items:center; gap:5px; font:inherit; font-size:13px; color:var(--dsw-alias-label-secondary); cursor:pointer; border:none; border-radius:5px; background:transparent; padding:5px 8px; }
.lwk-source-tool:hover,.lwk-record:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-state-business-primary); }
.lwk-history,.lwk-record { font-size:14px; line-height:1.65; overflow-wrap:anywhere; }
.lwk-history blockquote { padding:4px 12px; margin:10px 0; border-left:2px solid var(--dsw-alias-state-business-primary); color:var(--dsw-alias-label-secondary); }
.lwk-record { display:block; font-family:inherit; width:100%; text-align:left; cursor:pointer; border:none; border-bottom:1px solid var(--dsw-alias-border-l3); padding:12px 0; background:transparent; color:inherit; }
.lwk-record small { display:block; font-size:12px; color:var(--dsw-alias-label-secondary); margin-bottom:4px; }
.lwiki-drawer[aria-labelledby="lwiki-kn-drawer"] { width:min(460px,100%); background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base)); border-left:1px solid var(--dsw-alias-border-l3); box-sizing:border-box; }
.lwk-tabs { display:flex; flex-wrap:wrap; gap:4px 18px; border-bottom:1px solid var(--dsw-alias-border-l3); margin:12px 0; }
.lwk-tabs button { border:none; padding:6px 0; border-bottom:2px solid transparent; background:transparent; font:inherit; font-size:13px; cursor:pointer; color:var(--dsw-alias-label-secondary); }
.lwk-tabs button[aria-pressed=true],.lwk-tabs button:hover { color:var(--dsw-alias-state-business-primary); border-color:currentColor; }
.lwk-home .lwk-col,.lwk-dist-row { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1.3fr); gap:10px; padding:10px 4px; font-size:13px; overflow-wrap:anywhere; align-items:baseline; }
.lwk-home .lwk-cap { color:var(--dsw-alias-label-secondary); font-size:12px; }
.lwk-row > span:not(:first-child) { color:var(--dsw-alias-label-primary); }
.lwk-col .lwk-tag { color:var(--dsw-alias-label-secondary); font-size:11px; }
.lwk-dist-row,.lwk-join { border-bottom:1px solid var(--dsw-alias-border-l3); }
.lwk-dist-row small { display:block; }
.lwk-dist { margin:10px 0; font-variant-numeric:tabular-nums; }
.lwk-bar { height:4px; border-radius:3px; background:var(--dsw-alias-interactive-bg-hover); overflow:hidden; }
.lwk-bar i { display:block; height:100%; background:var(--dsw-alias-state-business-primary); opacity:.7; }
.lwk-join { padding:16px 0; }
.lwk-pair { display:grid; gap:12px; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); margin:6px 0; align-items:baseline; }
.lwk-end > button { font-weight:600!important; }
.lwk-end div { font:12px/1.8 ui-monospace,monospace; }
.lwk-observation { margin-top:10px; font-size:13px; }
.lwk-warning { border-left:2px solid #d89727; padding:2px 10px; margin:8px 0; color:var(--dsw-alias-label-primary); }
@container knowledge (max-width:720px) {
  .lwk-passage .lwk-trace { display:none; }
  .lwk-tabs { gap:3px 12px; }
  .lwk-pair { gap:6px; }
}
.lwk-home > details { margin-top:16px; }
.lwiki-kn-stage .lwiki-kn-reader { position: relative; grid-template-columns: clamp(184px,26%,265px) minmax(0,1fr); min-height: 200px; }
.lwiki-kn-reader .lwiki-dir { border: 0; border-right: 1px solid var(--dsw-alias-border-l3); padding: 0 10px 18px 0; }
.lwiki-kn-reader[data-dir=closed] { grid-template-columns: minmax(0,1fr); }
.lwiki-kn-reader[data-dir=closed] .lwiki-dir, .lwiki-kn-reader .lwiki-kn-small, .lwiki-kn-scrim { display: none; }
.lwiki-kn-paper { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.lwiki-kn-tools, .lwiki-kn-search { display: flex; align-items: center; gap: 4px; margin-bottom: 8px; }
.lwiki-kn-search .lwiki-input { width: 100%; min-width: 0; }
.lwiki-kn-tools { flex-wrap: wrap; padding-left: 12px; }
.lwiki-kn-tools .lwiki-chip { min-width: 0; font-size: 12px; }
.lwiki-kn-reader .lwiki-pane { flex: 1; padding: 6px clamp(4px,3%,34px) 28px; }
.lwiki-kn-reader .lwiki-article { margin: 0 auto; overflow-wrap: anywhere; }
.lwiki-kn-reader .lwiki-article-title { margin: 0 0 10px; font-size: 20px; line-height: 28px; font-weight: 600; }
.lwiki-kn-leaf,.lwiki-kn-group summary { box-sizing: border-box; width: 100%; padding: 7px 8px; text-align: left; cursor: pointer; font: inherit; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-secondary); border: none; border-radius: var(--dsw-radius-sm); background: transparent; }
.lwiki-kn-leaf { display: flex; align-items: center; gap: 7px; }
.lwiki-kn-leaf svg { flex: none; width: 15px; height: 15px; }
.lwiki-kn-leaf span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.lwiki-kn-leaf:hover,.lwiki-kn-group summary:hover,.lwiki-kn-leaf[aria-current] { background: var(--dsw-alias-interactive-bg-hover); }
.lwiki-kn-leaf[aria-current] { color: var(--dsw-alias-state-business-primary); font-weight: 500; }
.lwiki-kn-group summary { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.lwiki-kn-group .lwiki-nav-count { float: right; }
.lwiki-kn-group .lwiki-kn-leaf { padding-left: 18px; }
.lwiki-kn-reader .lwiki-dir > label { padding: 12px 4px; }
.lwiki-kn-main .lwiki-kb-shell > .lwiki-ds-cancel { position: absolute; right: 8px; top: 8px; }
@container knowledge (max-width: 640px) {
  .lwiki-kn-stage .lwiki-kn-reader { grid-template-columns: minmax(0,1fr); }
  .lwiki-kn-reader .lwiki-kn-wide, .lwiki-kn-reader .lwiki-dir { display: none; }
  .lwiki-kn-reader .lwiki-kn-small { display: inline-flex; }
  .lwiki-kn-reader[data-dir=open] .lwiki-dir { display: block; position: absolute; inset: 0 auto 0 0; width: min(82%,288px); padding: 6px 8px 16px 0; z-index: 3; background: var(--dsw-alias-bg-base); }
  .lwiki-kn-scrim { display: block; position: absolute; inset: 0; z-index: 2; background: rgba(0,0,0,.14); border: none; }
  .lwiki-kn-tools { padding-left: 0; }
  .lwiki-kn-reader .lwiki-pane { padding-inline: 0; }
}

.lwiki-kn-bind summary { cursor: pointer; }
.lwiki-kn-tasks .lwiki-kn-bind { margin: 4px 0 12px; padding-top: 10px; }
.lwiki-kn-tasks .lwiki-toolbar { gap: 6px 10px; }
.lwiki-kn-tasks .lwiki-meta { margin: 3px 0; }
.lwiki-kn-tasks .lwiki-kn-check { display: flex; justify-content: space-between; width: 100%; }
.lwiki-kn-tasks .lwiki-kn-num { flex: 0 0 106px; }
.lwiki-kn-tasks { background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base)); }
/* 触发按钮：对齐 SessionPanelToggle 的 28px 高、透明底、hover 变底色。 */
.lwiki-activity { position: relative; display: inline-flex; flex: 0 0 auto; }
.lwiki-activity-btn { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 3px 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; cursor: pointer; }
@media (hover: hover) { .lwiki-activity-btn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.lwiki-activity-btn[data-open] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.lwiki-activity-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.lwiki-activity-icon { display: inline-flex; flex-direction: column; gap: 2px; width: 14px; }
.lwiki-activity-line { display: block; width: 100%; height: 1.5px; border-radius: 1px; background: currentColor; }
.lwiki-activity-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.lwiki-activity-dot[data-tone='active'] { background: var(--dsw-alias-state-business-primary); animation: lwiki-pulse 1.4s ease-in-out infinite; }
.lwiki-activity-dot[data-tone='idle'] { background: var(--dsw-alias-state-success-primary); }
.lwiki-activity-count { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
/* 浮层：参照 SessionPanel 的卡片描边/圆角/阴影级别。 */
.lwiki-activity-pop { position: relative; box-sizing: border-box; width: 100%; max-height: none; overflow: visible; padding: 4px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-panel, 0 8px 28px rgba(0, 0, 0, 0.14)); }
.lwiki-activity-arrow { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-right: 4px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 16px; line-height: 1; cursor: pointer; }
@media (hover: hover) { .lwiki-activity-arrow:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.lwiki-activity-group { padding: 4px 0; }
.lwiki-activity-group + .lwiki-activity-group { border-top: 0.5px solid var(--dsw-alias-border-l3); }
/* 组标题：原生用 title/secondary 的 12px、每周单位 18px 行高。 */
.lwiki-activity-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 6px 9px 4px; }
.lwiki-activity-group-title { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.lwiki-activity-group-count { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
/* 行：min-height 40px、padding 4px 6px 4px 9px、gap 7px —— 取自 .row */
.lwiki-activity-row { position: relative; display: flex; align-items: center; gap: 2px; padding-right: 2px; box-sizing: border-box; width: 100%; min-height: 36px; padding: 4px 6px 4px 9px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; }
@media (hover: hover) { .lwiki-activity-row:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.lwiki-activity-row:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -1px; }
.lwiki-activity-row-static { cursor: default; }
@media (hover: hover) { .lwiki-activity-row-static:hover { background: transparent; } }
.lwiki-activity-row-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.lwiki-activity-row-dot[data-running='true'] { background: var(--dsw-alias-state-business-primary); animation: lwiki-pulse 1.4s ease-in-out infinite; }
.lwiki-activity-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; }
.lwiki-activity-row-meta { flex: none; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.lwiki-activity-chevron { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 17px; color: var(--dsw-alias-label-tertiary); font-size: 14px; line-height: 1; }
.lwiki-activity-cancel { width: 22px; height: 22px; flex: none; }
.lwiki-activity-bar { margin: 0 9px 6px; width: auto; height: 3px; }
.lwiki-activity-empty { margin: 0; padding: 10px 9px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.lwiki-activity-more { display: block; width: 100%; margin-top: 2px; padding: 6px 9px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 18px; text-align: left; cursor: pointer; }
@media (hover: hover) { .lwiki-activity-more:hover { background: var(--dsw-interactive-bg-hover, var(--dsw-alias-interactive-bg-hover)); color: var(--dsw-alias-label-primary); } }
.lwiki-activity-row-main { display: flex; flex: 1 1 auto; align-items: center; gap: 7px; min-width: 0; padding: 4px 0 4px 9px; padding-left: calc(9px + (var(--lwiki-depth, 0) * 14px)); border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
/* 悬停详情卡：对标 HoverCard compact。portal 到 body，锚点贴在行外侧，面板 overflow 裁不到。 */
.lwiki-lead-card { position: fixed; z-index: 100; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; width: 244px; padding: 12px 16px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-hovercard-bg, var(--dsw-alias-bg-inverse, #2b2b2b)); color: var(--dsw-alias-hovercard-label-primary, var(--dsw-alias-label-on-color, #fff)); box-shadow: var(--dsw-shadow-lv3, 0 8px 24px rgba(0, 0, 0, 0.28)); pointer-events: none; }
.lwiki-lead-card[data-anchor='true'] { position-anchor: --lwiki-lead; position-area: inline-end span-block-end; inset: 0 8px 8px; position-visibility: anchors-visible; position-try-fallbacks: flip-inline, --lwiki-hover-low, --lwiki-hover-low flip-inline, --lwiki-hover-below, --lwiki-hover-above, --lwiki-hover-held; }
@position-try --lwiki-hover-low { position-area: inline-end span-all; align-self: end; }
@position-try --lwiki-hover-below { position-area: block-end span-inline-end; inset: 8px 8px 8px 0; }
@position-try --lwiki-hover-above { position-area: block-start span-inline-end; inset: 8px 8px 8px 0; }
@position-try --lwiki-hover-held { position-area: span-all; justify-self: end; align-self: end; }
.lwiki-lead-card-title { font-size: 13px; line-height: 18px; font-weight: 500; }
.lwiki-lead-card-owner { display: flex; gap: 6px; font-size: 12px; line-height: 16px; opacity: 0.75; }
.lwiki-lead-card-key { flex: 0 0 auto; }
.lwiki-lead-card-status { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 16px; }
.lwiki-lead-card-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.lwiki-lead-card-dot[data-running='true'] { background: var(--dsw-alias-state-business-primary); animation: lwiki-pulse 1.4s ease-in-out infinite; }
.lwiki-lead-card-facts { display: flex; gap: 12px; font-size: 11px; line-height: 16px; opacity: 0.7; font-variant-numeric: tabular-nums; }

`,
      },
    },
  }),
})
