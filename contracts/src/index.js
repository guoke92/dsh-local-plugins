/**
 * @local/contracts：数据分析体系跨插件的数据结构与校验（schemaVersion 1）。
 *
 * 纯函数，无 IO，无存储、无业务决策。datasource、wiki、analyst、memory 只通过这里共享形状。本包不是插件。
 * 每个 validateXxx 返回 { ok, errors }。
 */
export { SCHEMA_VERSION } from './common.js'
export * from './enums.js'
export { validateSlug, validateBodyLinks, parseWikiLinks, isSlug, SLUG_RE, MAX_SLUG_LENGTH } from './slug.js'
export {
  MATERIAL_ID_RE, MAX_CONTENT_CHARS, validateMaterialInput, validateRawMaterial,
  validateMaterialTransition, contentHashOf, materialIdempotencyKey, findCredentialKeys,
} from './materials.js'
export { ITEMS_HEADER, MAX_ITEM_VALUE_CHARS, isItemKey, validateItemPatch } from './items.js'
export {
  MAX_RATIONALE_CHARS, MAX_BODY_CHARS, validateBody, validateRecallBody, validateDecision, validateReviewInfo, routeDecision,
} from './decisions.js'
export {
  PAGE_STATUS, validateWikiPage, validatePageRevision, validateDeleteProposal, validateReviewProposal,
} from './pages.js'
export {
  MEMORY_CONTENT_MAX_CHARS, MEMORY_TOPIC_MAX_CHARS, MEMORY_DEFAULT_MAX_ITEMS, validateMemoryItem,
  normalizeTopicKey, validateMemoryTombstone, validateSupersede, validateActiveCount,
} from './memory.js'
export { defaultPolicy, validatePolicy, validatePolicyScope, mergePolicy } from './policy.js'
export {
  DB_EVIDENCE_KIND, DB_FACT_CONFIDENCE, dbSlugPart, primaryCommentPhrase, associationObjectId,
  validateDbTableEvidence, dbDocumentGaps,
  renderDbTable, renderDictionary, renderRelation, relationBasis, relationReviewBrief, compileDbDocument, pageSlugs,
  dictionaryLabels,
  isEvidenceDocument, measurementQuote, measurementBasis, overlapStats,
} from './db-document.js'
export {
  ASSERTION_STANCES, DB_EMPHASIS, stableStringify, hashStable, validateAssertion, validateAssertions,
  isAssertionActive, retractAssertions, buildDbAssertions,
} from './assertions.js'
export {
  assertionsOf, validateAssertionKinds, CODE_ASSERTION_KINDS, DOC_ASSERTION_KINDS, DB_ASSERTION_KINDS,
} from './derive-assertions.js'
export {
  RETRIEVAL_FACETS, OBJECT_KINDS, validateRetrievalHit, scoreRetrievalHit, resolveRetrievalHits,
} from './retrieval.js'
export { retrievalCaliber } from './caliber.js'
export { projectDbMaterial } from './project-db.js'
export { projectDepositMaterial, isDepositMaterial } from './project-deposit.js'
export {
  CODE_EVIDENCE_KIND, validateCodeModuleEvidence, buildCodeAssertions, projectCodeMaterial, renderCodeModule,
} from './project-code.js'
export {
  DOC_EVIDENCE_KIND, DOC_SUBTYPES, validateDocArtifactEvidence, buildDocAssertions, projectDocMaterial, renderDocArtifact,
} from './project-doc.js'
export { LOG_TYPES, formatLogEntry, parseLogEntry } from './log.js'
export {
  GAP_KINDS, GAP_SEVERITIES, validateCompletenessGap, validateCompletenessVerdict,
  hasErrorGaps, isVerdictComplete, isVerdictAbstain, isEvidenceAbstain,
} from './completeness.js'
export { evidenceForPublication } from './publication.js'
export {
  EXTRACT_SUPPORT, EXTRACT_NODE_KINDS, EXTRACT_NODE_SPEC, EXTRACT_LINK_SPEC, EXTRACT_ANCHOR_SPEC,
  extractNodeJsonSchema, extractLinkJsonSchema, jsonSchemaOf,
  validateEvidenceAnchor, validateExtractNode,
  validateExtractLink, validateExtractBundle, extractHashOf, mergeExtractDelta, countExtractAdditions,
} from './extract-bundle.js'
export {
  JUDGEMENT_ACTIONS, CALIBERS, validateCompileJudgement, validateCompileJudgements,
  validateCompileRoundOutput, businessCandidateKey, groundingId,
} from './compile-judgement.js'
export {
  DEFAULT_COLLECT_MAX_ROUNDS, DEFAULT_COMPILE_MAX_ROUNDS, decideRoundStop,
} from './round-loop.js'
export * from './knowledge.js'
