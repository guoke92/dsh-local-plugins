/**
 * @local/wiki：纯函数层与宿主服务的公共出口。
 */
export { createSerialQueue } from './queue.js'
export { mergeItems, parseItems } from './items.js'
export { applyDecision, promoteDraft, revertTo, DEFAULT_THRESHOLDS } from './apply.js'
export { createWikiStore, createMemoryTable } from './store.js'
export { computeLinks, deadLinks, graphOverview, graphExpand } from './links.js'
export { runDecisionBatch } from './pipeline.js'
export { createWikiService } from './service.js'
export { wikiDomainSpec } from './domain.js'
export { codeMaterial, docMaterial } from './ingest.js'
export { buildMaterialBrief, readMaterialContent } from './extract-rounds.js'
export { applyCompileJudgement, putCoverageGap } from './corroborate-rounds.js'
export {
  commitExtractDelta, sealExtractBundle, sealNoModelExtract, projectTechnical, applyJudgements,
} from './pipeline-ops.js'
export {
  buildExtractScaffoldDelta, buildScaffoldedExtractBundle, shouldSkipExtractScaffold,
} from './extract-scaffold.js'
export {
  PRESET_COLLECT, PRESET_COMPILE, COLLECT_LEAD_TOOL_ALLOW, COMPILE_LEAD_TOOL_ALLOW,
  buildCollectPrompt, buildCompilePrompt, isActivePipelineLead, isPipelineLeadSession,
  pipelineLeadRequestAction, pipelineLeadStopsOnRequestError,
  settleLeadOutcome,
} from './pipeline-lead.js'
