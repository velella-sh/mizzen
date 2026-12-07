/**
 * Verify a receipt chain against the trace that recorded the same run (#2090): the chain names the change, its checks,
 * the approval, and the publish proposal; the trace records the edit, verify, approval, and publish events in order. A
 * consumer that replays the trace and checks the chain together proves the two documents describe one run, instead of
 * trusting a chain that was assembled somewhere else.
 *
 * The two documents have different snapshot id spaces — a trace pins a task snapshot of content, data, config, and
 * tooling hashes, and a change envelope pins a snapshot over file hashes — so this check never equates them. It links
 * on what the two genuinely share: every chain check (which a verified chain always records as `passed`) must have a
 * trace verify event with the same capability that ended `ok`, the chain's approval must have an `ok` trace approval
 * event, the chain's publish paths must be files the trace edited, and each of the four phases must appear. A missing
 * phase, a check with no event, or a path the trace never edited is a problem with a stable code and the position a
 * reader can act on.
 *
 * Reading and comparing are local and deterministic: no clock, network, environment, or file read.
 */
import type { ReceiptChain, ReceiptChainProblem } from "../contracts/receipt-chain.ts";
import type { TraceDocument } from "../contracts/trace.ts";
import { parseTrace } from "../trace/parse.ts";

/** One reason a chain does not describe the trace it was paired with. */
export interface ReceiptChainTraceProblem {
  /** JSON Pointer into the chain, prefixed with `/trace` for the trace, such as `/checks/0` or `/trace/events/2`. */
  readonly path: string;
  /** Stable identifier, such as `receipt-chain.trace-check`. */
  readonly code: string;
  /** What is wrong and what to record instead, in one sentence. */
  readonly message: string;
}

/** What verifying one chain against one trace found. */
export interface ReceiptChainTraceVerification {
  /** True only when the chain verifies and every phase, check, approval, and publish path matches the trace. */
  readonly ok: boolean;
  /** The verified chain id, or `""` when the chain did not verify. */
  readonly chain: string;
  /** The trace id the chain was paired with, or `""` when the trace did not parse. */
  readonly trace: string;
  /** Every problem, with a pointer and a stable code. */
  readonly problems: readonly ReceiptChainTraceProblem[];
}

/** A problem at one pointer. */
function at(path: string, code: string, message: string): ReceiptChainTraceProblem {
  return { path, code, message };
}

/** Sorts by code point, never by locale. */
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The chains that verify the change, checks, approval, and publish proposal against the trace. */
export function verifyReceiptChainAgainstTrace(
  chainValue: unknown,
  chainProblems: readonly ReceiptChainProblem[],
  traceValue: unknown,
): ReceiptChainTraceVerification {
  const parsed = parseTrace(traceValue);
  if (parsed.trace === undefined) {
    return {
      ok: false,
      chain: "",
      trace: "",
      problems: parsed.problems.map((problem) => at(`/trace${problem.path}`, "receipt-chain.trace", `${problem.code}: ${problem.message}`)),
    };
  }
  const trace: TraceDocument = parsed.trace;
  if (chainProblems.length > 0 || chainValue === undefined) {
    return {
      ok: false,
      chain: "",
      trace: trace.id,
      problems: chainProblems.map((problem) => at(problem.path, problem.code, problem.message)),
    };
  }
  const chain = chainValue as ReceiptChain;
  const problems: ReceiptChainTraceProblem[] = [];

  const edits = trace.events.filter((event) => event.kind === "edit");
  const verifies = trace.events.filter((event) => event.kind === "verify");
  const approvals = trace.events.filter((event) => event.kind === "approval");
  const publishes = trace.events.filter((event) => event.kind === "tool" && event.capability.startsWith("publish"));

  if (edits.length === 0) problems.push(at("/trace/events", "receipt-chain.trace-phase", "The trace records no edit event, so the chain names a change the trace never made."));
  if (verifies.length === 0) problems.push(at("/trace/events", "receipt-chain.trace-phase", "The trace records no verify event, so the chain's checks were never run."));
  if (approvals.length === 0) problems.push(at("/trace/events", "receipt-chain.trace-phase", "The trace records no approval event, so the chain's approval was never given."));
  if (publishes.length === 0) problems.push(at("/trace/events", "receipt-chain.trace-phase", "The trace records no publish proposal event, so the chain's publish was never proposed."));

  // A verified chain carries only `passed` checks, so each must have a trace `verify` event that ended `ok`.
  chain.checks.forEach((check, index) => {
    const match = verifies.find((event) => event.capability === check.capability && event.status === "ok");
    if (match === undefined) {
      const path = verifies[index]?.sequence;
      problems.push(at(`/checks/${index}`, "receipt-chain.trace-check", `The trace records no verify event for \`${check.capability}\` with status "ok"${path === undefined ? "" : ` (nearest verify event is at sequence ${path})`}; record the check the chain claims.`));
    }
  });

  if (approvals.length > 0 && !approvals.some((event) => event.status === "ok")) {
    const sequence = approvals[0]!.sequence;
    problems.push(at("/trace/events", "receipt-chain.trace-approval", `The trace's approval at sequence ${sequence} is not "ok"; a chain that publishes needs a recorded approval.`));
  }

  const editedFiles = new Set(edits.flatMap((event) => (event.file === undefined ? [] : [event.file])));
  chain.publish.paths.forEach((path, index) => {
    if (!editedFiles.has(path)) {
      problems.push(at(`/publish/paths/${index}`, "receipt-chain.trace-publish", `The trace edited no file \`${path}\`; the publish proposal names a path the run never changed.`));
    }
  });

  const ordered = [...problems].sort((a, b) => byCode(a.path, b.path) || byCode(a.code, b.code));
  return { ok: ordered.length === 0, chain: chain.id, trace: trace.id, problems: ordered };
}
