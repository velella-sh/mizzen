/**
 * The Lazy Data Processing contract: what one collection's records cost in memory, as a versioned
 * `DataIteratorReport` that `mizzen data transform --json` prints beside the preview.
 *
 * A collection's records are read once and then processed one at a time: a transformation step maps a record, a
 * filter drops one, and an aggregation keeps only its accumulators instead of every record a group read. The report
 * makes that seam observable: for every collection it names how the source was read, how many records were read and
 * kept, how many records stay held, and for every operator whether it streams a record at a time or must buffer.
 *
 * The runtime lives in `../data/iterators.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `DATA_ITERATOR_VERSION` in `version.ts`.
 */

/** How a collection's source bytes were read. */
export type DataIteratorRead = "whole" | "lines" | "rows";

/** The kind of a step that processed a collection's records. */
export type DataIteratorOperatorKind = "transform" | "filter" | "select" | "remove" | "dedupe" | "join" | "aggregate";

/** Whether an operator hands a record on as it arrives, or holds records until it can emit. */
export type DataIteratorMode = "streaming" | "blocking";

/** One step through a collection's records, and what it held. */
export interface DataIteratorOperator {
  /** Stable name: `transform:<rule>` for a rule, or the operator's own name such as `join` or `aggregate`. */
  readonly name: string;
  /** What the step is: one of the transformation operators, a join, or an aggregation. */
  readonly kind: DataIteratorOperatorKind;
  /** `streaming` when the step emits a record as it reads it; `blocking` when it must read ahead. */
  readonly mode: DataIteratorMode;
  /** Records the step holds at once while it works; `1` for a streaming step. */
  readonly buffered: number;
}

/** One collection as the pipeline processed it. */
export interface DataIteratorCollection {
  /** Collection name, as the config key writes it. */
  readonly name: string;
  /** The source as the config writes it: a path, an `https:` URL, an `npm:` address, or a database file. */
  readonly source: string;
  /** How the source's bytes were read: the whole file at once, line by line, or row by row. */
  readonly read: DataIteratorRead;
  /** Records the source gave, and records the collection keeps after validation. */
  readonly records: { readonly read: number; readonly kept: number };
  /** Records the finished collection holds; a build keeps its records because pages read them repeatedly. */
  readonly held: { readonly records: number };
  /** True when the collection's records are held as an array, which a build needs to read them more than once. */
  readonly materialized: boolean;
  /** Every step that touched the records, in the order it ran. */
  readonly operators: readonly DataIteratorOperator[];
}

/** The report: every collection, in config order, with the cost of processing it. */
export interface DataIteratorReport {
  /** The collections, one entry per collection the config declares, in config order. */
  readonly collections: readonly DataIteratorCollection[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer. */
export interface DataIteratorProblem {
  /** JSON Pointer to the offending value, such as `/collections/0/operators/1/mode`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `data-iterator.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface DataIteratorParseResult {
  readonly report?: DataIteratorReport;
  readonly problems: readonly DataIteratorProblem[];
}
