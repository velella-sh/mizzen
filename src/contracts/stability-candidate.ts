/**
 * The Stability Candidate in Real Operations contract (#2288, #2289, #2290, #2291): the diagnostics and positions
 * `mizzen verify <dir> --soak <report>` reports while it checks a built site against a version 1 soak report.
 *
 * A candidate is stable only when the candidate build on a real site matches its own manifest and the soak report's
 * continuous-build scenarios reproduced the same reference output. Shape problems keep the soak report's `soak.*`
 * codes; the findings this check adds are positioned and deterministic, so a failure names the code and the source
 * location to fix.
 */
import type { SourcePos } from "./source.ts";

/** The stable codes the candidate cross-check adds to the soak report's own shape diagnostics. */
export type StabilityCandidateCode =
  | "stability-candidate.json"
  | "stability-candidate.folder"
  | "stability-candidate.manifest"
  | "stability-candidate.file"
  | "stability-candidate.hash"
  | "stability-candidate.scenario"
  | "stability-candidate.scenario-digest"
  | "stability-candidate.digest";

/** One reason a built folder and its soak report failed the candidate check, with the source location. */
export interface StabilityCandidateFinding {
  readonly code: StabilityCandidateCode;
  readonly message: string;
  readonly pos: SourcePos;
}

/** One reason a soak report text is not the shape this contract reads, positioned by JSON Pointer and line/column. */
export interface StabilityCandidateProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
  readonly pos: SourcePos;
}
