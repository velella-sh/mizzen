/**
 * The `@velella/mizzen/consumer` entry (#2084): the stable read-only consumer, evidence, and permissions surface an
 * external consumer imports from a clean project, with no deep import into `dist/`. Every function is the engine's own
 * module, re-exported here, so this entry adds no second contract and no hidden state. It writes nothing: reading,
 * verifying, and diffing a Portable Knowledge Bundle, reading offline evidence, and deciding access are all pure.
 */
export {
  diffKnowledgeSnapshots,
  publicDeclarationOf,
  publicSpan,
  readKnowledgeSnapshot,
  verifyKnowledgeSnapshot,
  REDACTED_CITATION,
  REDACTED_RATIONALE,
} from "../knowledge/public.ts";
export { readPortableKnowledgeBundle, verifyPortableKnowledgeBundle } from "../knowledge/bundle.ts";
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
  decideAccess,
  defaultAccessPolicy,
  denialOf,
  parseAccessPolicy,
  parseAccessPolicyText,
  portableDecisionOf,
} from "../permissions/index.ts";
export type { AccessDecision, AccessPolicy, AccessPolicyParseResult, AccessRequest } from "../contracts/permissions.ts";
export type {
  KnowledgeSnapshotDiff,
  KnowledgeSnapshotReadResult,
  PortableKnowledgeBundle,
} from "../contracts/knowledge.ts";
export type { EvidenceReport, EvidenceReportInput } from "../contracts/evidence-report.ts";
export type { EvidenceVocabularyInput, EvidenceVocabularyReport } from "../contracts/evidence.ts";
export {
  CONSUMER_SDK_VERSION,
  EVIDENCE_REPORT_INTEROP_VERSION,
  EVIDENCE_VOCABULARY_VERSION,
  POLICY_DECISION_VERSION,
} from "../contracts/version.ts";
