/**
 * The `@velella/mizzen/producer` entry (#2084): the stable producer, evidence, and permissions surface an external
 * generator imports from a clean project, with no deep import into `dist/`. Every function is the engine's own module,
 * re-exported here, so this entry adds no second contract, no hidden producer state, and no rule of its own. The
 * versions it reports are the same integer constants the contracts entry publishes.
 */
export {
  canonicalChangeEnvelope,
  parseChangeEnvelope,
  produceChangeEnvelope,
  produceKnowledgeBundle,
  writeKnowledgeBundle,
} from "../producer/index.ts";
export {
  knowledgeBundleText,
  readPortableKnowledgeBundle,
  verifyPortableKnowledgeBundle,
} from "../knowledge/bundle.ts";
export { readEvidenceReport } from "../evidence/interop.ts";
export { readEvidenceVocabulary } from "../evidence/vocabulary.ts";
export { claimCoverageHtml, claimCoverageJson, createClaimCoverage } from "../evidence/coverage.ts";
export {
  createUnknownEvidenceMap,
  reconcileUnknownEvidenceMaps,
  unknownEvidenceHtml,
  unknownEvidenceJson,
} from "../evidence/unknown-map.ts";
export {
  ACCESS_POLICY_VERSION,
  ACCESS_STAGES,
  accessPolicyFingerprint,
  canonicalPolicyDecisionReport,
  decideAccess,
  defaultAccessPolicy,
  denialOf,
  parseAccessPolicy,
  parseAccessPolicyText,
  portableDecisionOf,
  replayPolicyDecisions,
} from "../permissions/index.ts";
export type { AccessDecision, AccessPolicy, AccessPolicyParseResult, AccessRequest } from "../contracts/permissions.ts";
export type {
  ProducerBundleInput,
  ProducerBundleResult,
  ProducerChangeInput,
  ProducerChangeResult,
} from "../contracts/producer.ts";
export type { EvidenceReport, EvidenceReportInput } from "../contracts/evidence-report.ts";
export type { EvidenceVocabularyInput, EvidenceVocabularyReport } from "../contracts/evidence.ts";
export {
  EVIDENCE_REPORT_INTEROP_VERSION,
  EVIDENCE_VOCABULARY_VERSION,
  POLICY_DECISION_VERSION,
  PRODUCER_SDK_VERSION,
} from "../contracts/version.ts";
