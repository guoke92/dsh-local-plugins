/**
 * 数据库原料的编译器。页面来自 db.table 证据，不调用模型。
 */
import { compileDbDocument, evidenceForPublication } from '@local/contracts'
import { registerCompiler } from './compilers.js'

registerCompiler('db', {
  supports(material) {
    return material?.evidence?.kind === 'db.table'
  },
  compile(material, ctx) {
    // 页面按仍然有效的断言渲染。被否决的关系、列和字典不再出页。
    // 画像变化（行数、空值率、基数）会改变正文，所以一律走文档编译发 update。
    const evidence = evidenceForPublication(material)
    return compileDbDocument({ ...material, evidence }, ctx)
  },
})
