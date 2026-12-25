/**
 * 证据改写后重算原料正文和断言。
 */
import { buildDbAssertions, renderDbTable } from '@local/contracts'

/**
 * @param {object} material
 * @param {object} evidence
 */
export function restampMaterial(material, evidence) {
  const built = buildDbAssertions(evidence)
  return {
    sourceType: 'db',
    sourceRef: material.sourceRef,
    datasourceId: material.datasourceId,
    content: renderDbTable(evidence),
    evidence,
    emphasis: built.emphasis,
    assertions: built.assertions,
    structureHash: built.structureHash,
    profileHash: built.profileHash,
  }
}
