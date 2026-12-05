/**
 * Reads one pinned GraphQL SDL schema into a deterministic snapshot of types, root operations, fields, enum values,
 * deprecations, type links, and exact 1-based source positions.
 */
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import type { SourcePos } from "../contracts/source.ts";
import { byCodePoint } from "../surface/contract.ts";

const BUILTIN_SCALARS = new Set(["ID", "String", "Int", "Float", "Boolean"]);
const TYPE_KEYWORDS = new Set(["type", "interface", "union", "enum", "input", "scalar"]);
const UNSUPPORTED_KEYWORDS = new Set(["directive", "extend"]);

type TokenKind = "name" | "string" | "number" | "punct";

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly pos: SourcePos;
}

class GraphqlSyntaxError extends Error {
  readonly pos: SourcePos;
  constructor(message: string, pos: SourcePos) {
    super(message);
    this.pos = pos;
  }
}

export interface GraphqlLink {
  readonly label: string;
  readonly target?: string;
}

export interface GraphqlItem {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly signature: string;
  readonly parent?: string;
  readonly docs: string;
  readonly deprecationReason?: string;
  readonly deprecated: boolean;
  readonly links: readonly GraphqlLink[];
  readonly source: SourcePos;
}

export interface GraphqlSnapshot {
  readonly items: readonly GraphqlItem[];
}

export interface ReadGraphqlResult {
  readonly snapshot?: GraphqlSnapshot;
  readonly diagnostics: readonly Diagnostic[];
}

interface ParsedField {
  readonly name: string;
  readonly argsText: string;
  readonly typeText: string;
  readonly typeRefs: readonly { name: string; pos: SourcePos }[];
  readonly docs: string;
  readonly deprecated: boolean;
  readonly deprecationReason?: string;
  readonly pos: SourcePos;
}

interface ParsedEnumValue {
  readonly name: string;
  readonly docs: string;
  readonly deprecated: boolean;
  readonly deprecationReason?: string;
  readonly pos: SourcePos;
}

interface ParsedType {
  readonly kind: "type" | "interface" | "union" | "enum" | "input" | "scalar";
  readonly name: string;
  readonly docs: string;
  readonly interfaces: readonly { name: string; pos: SourcePos }[];
  readonly unionMembers: readonly { name: string; pos: SourcePos }[];
  readonly fields: readonly ParsedField[];
  readonly enumValues: readonly ParsedEnumValue[];
  readonly pos: SourcePos;
}

function fileStart(file: string): SourcePos {
  return { file, line: 1, column: 1, endLine: 1, endColumn: 1 };
}

/** Tokenizes GraphQL SDL with 1-based line and column spans. */
function tokenize(text: string, file: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  let column = 1;

  const advance = (count = 1): void => {
    for (let step = 0; step < count; step += 1) {
      if (text[index] === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      index += 1;
    }
  };

  while (index < text.length) {
    const ch = text[index]!;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "," || ch === "\ufeff") {
      advance();
      continue;
    }
    if (ch === "#") {
      while (index < text.length && text[index] !== "\n") advance();
      continue;
    }
    const startLine = line;
    const startCol = column;

    if (text.startsWith('"""', index)) {
      advance(3);
      let raw = "";
      let closed = false;
      while (index < text.length) {
        if (text.startsWith('\\"""', index)) {
          raw += '"""';
          advance(4);
          continue;
        }
        if (text.startsWith('"""', index)) {
          advance(3);
          closed = true;
          break;
        }
        raw += text[index]!;
        advance();
      }
      if (!closed) {
        throw new GraphqlSyntaxError("Unterminated block string.", { file, line: startLine, column: startCol, endLine: line, endColumn: column });
      }
      tokens.push({ kind: "string", value: raw.trim(), pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    if (ch === '"') {
      advance();
      let raw = "";
      let closed = false;
      while (index < text.length) {
        const cur = text[index]!;
        if (cur === "\n" || cur === "\r") break;
        if (cur === "\\") {
          advance();
          if (index < text.length) {
            raw += text[index]!;
            advance();
          }
          continue;
        }
        if (cur === '"') {
          advance();
          closed = true;
          break;
        }
        raw += cur;
        advance();
      }
      if (!closed) {
        throw new GraphqlSyntaxError("Unterminated string literal.", { file, line: startLine, column: startCol, endLine: line, endColumn: column });
      }
      tokens.push({ kind: "string", value: raw, pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    if (text.startsWith("...", index)) {
      advance(3);
      tokens.push({ kind: "punct", value: "...", pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    if ("!$&():=@[]{}|".includes(ch)) {
      advance();
      tokens.push({ kind: "punct", value: ch, pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    if (/[A-Za-z_]/u.test(ch)) {
      let name = "";
      while (index < text.length && /[A-Za-z0-9_]/u.test(text[index]!)) {
        name += text[index]!;
        advance();
      }
      tokens.push({ kind: "name", value: name, pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    if (ch === "-" || /[0-9]/u.test(ch)) {
      let num = ch;
      advance();
      while (index < text.length && /[0-9.eE+-]/u.test(text[index]!)) {
        num += text[index]!;
        advance();
      }
      if (!/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/u.test(num)) {
        throw new GraphqlSyntaxError(`Invalid number literal "${num}".`, { file, line: startLine, column: startCol, endLine: line, endColumn: column });
      }
      tokens.push({ kind: "number", value: num, pos: { file, line: startLine, column: startCol, endLine: line, endColumn: column } });
      continue;
    }

    throw new GraphqlSyntaxError(`Unexpected character "${ch}".`, { file, line: startLine, column: startCol, endLine: line, endColumn: column });
  }
  return tokens;
}

/** Parses tokenized GraphQL SDL into types, schema roots, and positioned diagnostics. */
function parseSdl(tokens: readonly Token[], file: string): {
  roots: Record<"query" | "mutation" | "subscription", { name: string; pos?: SourcePos }>;
  types: readonly ParsedType[];
  diagnostics: readonly Diagnostic[];
} {
  let cursor = 0;
  const diagnostics: Diagnostic[] = [];
  const types: ParsedType[] = [];
  const seenTypes = new Set<string>();
  const roots: Record<"query" | "mutation" | "subscription", { name: string; pos?: SourcePos }> = {
    query: { name: "Query" },
    mutation: { name: "Mutation" },
    subscription: { name: "Subscription" },
  };
  let hasSchemaDef = false;

  const peek = (offset = 0): Token | undefined => tokens[cursor + offset];
  const eofPos = (): SourcePos => tokens[tokens.length - 1]?.pos ?? fileStart(file);

  const expect = (kind: TokenKind, value?: string): Token => {
    const token = peek();
    if (token === undefined) {
      throw new GraphqlSyntaxError(`Unexpected end of input${value === undefined ? "" : `; expected "${value}"`}.`, eofPos());
    }
    if (token.kind !== kind || (value !== undefined && token.value !== value)) {
      throw new GraphqlSyntaxError(`Unexpected "${token.value}"${value === undefined ? "" : `; expected "${value}"`}.`, token.pos);
    }
    cursor += 1;
    return token;
  };

  const matchPunct = (value: string): boolean => {
    const token = peek();
    if (token?.kind === "punct" && token.value === value) {
      cursor += 1;
      return true;
    }
    return false;
  };

  const skipValue = (): string => {
    const token = peek();
    if (token === undefined) throw new GraphqlSyntaxError("Unexpected end of input in default value.", eofPos());
    if (token.kind === "punct" && (token.value === "[" || token.value === "{")) {
      const open = token.value;
      const close = open === "[" ? "]" : "}";
      cursor += 1;
      const parts: string[] = [];
      while (!matchPunct(close)) {
        if (peek() === undefined) throw new GraphqlSyntaxError(`Expected "${close}".`, eofPos());
        if (open === "{") {
          const key = expect("name").value;
          expect("punct", ":");
          parts.push(`${key}: ${skipValue()}`);
        } else {
          parts.push(skipValue());
        }
      }
      return `${open}${parts.join(", ")}${close}`;
    }
    if (token.kind === "string") {
      cursor += 1;
      return JSON.stringify(token.value);
    }
    if (token.kind === "name" || token.kind === "number") {
      cursor += 1;
      return token.value;
    }
    throw new GraphqlSyntaxError(`Unexpected token "${token.value}" in value.`, token.pos);
  };

  const parseDirectives = (): { deprecated: boolean; deprecationReason?: string } => {
    let deprecated = false;
    let deprecationReason: string | undefined;
    while (matchPunct("@")) {
      const name = expect("name").value;
      let reason: string | undefined;
      if (matchPunct("(")) {
        while (!matchPunct(")")) {
          const argName = expect("name").value;
          expect("punct", ":");
          const argVal = peek();
          const rendered = skipValue();
          if (name === "deprecated" && argName === "reason" && argVal?.kind === "string") {
            reason = argVal.value;
          } else if (name === "deprecated" && argName === "reason") {
            reason = rendered;
          }
        }
      }
      if (name === "deprecated") {
        deprecated = true;
        if (reason !== undefined) deprecationReason = reason;
      }
    }
    return deprecationReason === undefined ? { deprecated } : { deprecated, deprecationReason };
  };

  const parseTypeRef = (): { text: string; refs: { name: string; pos: SourcePos }[] } => {
    const refs: { name: string; pos: SourcePos }[] = [];
    const parseInner = (): string => {
      if (matchPunct("[")) {
        const inner = parseInner();
        expect("punct", "]");
        return `[${inner}]${matchPunct("!") ? "!" : ""}`;
      }
      const name = expect("name");
      refs.push({ name: name.value, pos: name.pos });
      return `${name.value}${matchPunct("!") ? "!" : ""}`;
    };
    return { text: parseInner(), refs };
  };

  const parseOptionalDescription = (): string => {
    const token = peek();
    if (token?.kind === "string") {
      cursor += 1;
      return token.value;
    }
    return "";
  };

  const parseFields = (withArgs: boolean): ParsedField[] => {
    const fields: ParsedField[] = [];
    const seen = new Set<string>();
    if (!matchPunct("{")) return fields;
    while (!matchPunct("}")) {
      if (peek() === undefined) throw new GraphqlSyntaxError('Expected "}".', eofPos());
      const docs = parseOptionalDescription();
      const name = expect("name");
      if (seen.has(name.value)) {
        diagnostics.push({ id: "graphql.duplicate", severity: "error", message: `Duplicate field "${name.value}".`, pos: name.pos });
      }
      seen.add(name.value);
      const typeRefs: { name: string; pos: SourcePos }[] = [];
      let argsText = "";
      if (withArgs && matchPunct("(")) {
        const args: string[] = [];
        while (!matchPunct(")")) {
          parseOptionalDescription();
          const argName = expect("name").value;
          expect("punct", ":");
          const argType = parseTypeRef();
          typeRefs.push(...argType.refs);
          const def = matchPunct("=") ? ` = ${skipValue()}` : "";
          parseDirectives();
          args.push(`${argName}: ${argType.text}${def}`);
        }
        if (args.length > 0) argsText = `(${args.join(", ")})`;
      }
      expect("punct", ":");
      const retType = parseTypeRef();
      typeRefs.push(...retType.refs);
      if (!withArgs && matchPunct("=")) skipValue();
      const dir = parseDirectives();
      fields.push({
        name: name.value,
        argsText,
        typeText: retType.text,
        typeRefs,
        docs,
        deprecated: dir.deprecated,
        ...(dir.deprecationReason === undefined ? {} : { deprecationReason: dir.deprecationReason }),
        pos: name.pos,
      });
    }
    return fields;
  };

  const skipUnsupported = (keyword: Token): void => {
    diagnostics.push({ id: "graphql.unsupported", severity: "warning", message: `Unsupported GraphQL SDL construct "${keyword.value}" was skipped.`, pos: keyword.pos });
    if (keyword.value === "extend" && peek() !== undefined) cursor += 1;
    let braceDepth = 0;
    let parenDepth = 0;
    while (cursor < tokens.length) {
      const token = peek()!;
      if (token.kind === "punct" && token.value === "(") parenDepth += 1;
      else if (token.kind === "punct" && token.value === ")" && parenDepth > 0) parenDepth -= 1;
      else if (token.kind === "punct" && token.value === "{") braceDepth += 1;
      else if (token.kind === "punct" && token.value === "}") {
        if (braceDepth > 0) braceDepth -= 1;
        if (braceDepth === 0 && parenDepth === 0) {
          cursor += 1;
          break;
        }
      } else if (
        braceDepth === 0 &&
        parenDepth === 0 &&
        token.kind === "name" &&
        (token.value === "schema" || TYPE_KEYWORDS.has(token.value) || UNSUPPORTED_KEYWORDS.has(token.value))
      ) {
        break;
      } else if (
        braceDepth === 0 &&
        parenDepth === 0 &&
        token.kind === "string" &&
        peek(1)?.kind === "name" &&
        (peek(1)!.value === "schema" || TYPE_KEYWORDS.has(peek(1)!.value) || UNSUPPORTED_KEYWORDS.has(peek(1)!.value))
      ) {
        break;
      }
      cursor += 1;
    }
  };

  while (cursor < tokens.length) {
    const docs = parseOptionalDescription();
    const keyword = peek();
    if (keyword === undefined) break;
    if (keyword.kind !== "name") {
      throw new GraphqlSyntaxError(`Expected a GraphQL definition keyword, found "${keyword.value}".`, keyword.pos);
    }
    cursor += 1;

    if (UNSUPPORTED_KEYWORDS.has(keyword.value)) {
      skipUnsupported(keyword);
      continue;
    }

    if (keyword.value === "schema") {
      if (hasSchemaDef) {
        diagnostics.push({ id: "graphql.duplicate", severity: "error", message: "Duplicate schema definition.", pos: keyword.pos });
      }
      hasSchemaDef = true;
      parseDirectives();
      expect("punct", "{");
      while (!matchPunct("}")) {
        if (peek() === undefined) throw new GraphqlSyntaxError('Expected "}".', eofPos());
        const op = expect("name");
        if (op.value !== "query" && op.value !== "mutation" && op.value !== "subscription") {
          throw new GraphqlSyntaxError(`Unknown schema root operation "${op.value}".`, op.pos);
        }
        expect("punct", ":");
        const target = expect("name");
        roots[op.value] = { name: target.value, pos: target.pos };
      }
      continue;
    }

    if (!TYPE_KEYWORDS.has(keyword.value)) {
      throw new GraphqlSyntaxError(`Unexpected top-level keyword "${keyword.value}".`, keyword.pos);
    }

    const kind = keyword.value as ParsedType["kind"];
    const name = expect("name");
    if (seenTypes.has(name.value)) {
      diagnostics.push({ id: "graphql.duplicate", severity: "error", message: `Duplicate type "${name.value}".`, pos: name.pos });
    }
    seenTypes.add(name.value);

    const interfaces: { name: string; pos: SourcePos }[] = [];
    if ((kind === "type" || kind === "interface") && peek()?.kind === "name" && peek()?.value === "implements") {
      cursor += 1;
      matchPunct("&");
      do {
        const iface = expect("name");
        interfaces.push({ name: iface.value, pos: iface.pos });
      } while (matchPunct("&"));
    }

    parseDirectives();

    if (kind === "scalar") {
      types.push({ kind, name: name.value, docs, interfaces: [], unionMembers: [], fields: [], enumValues: [], pos: name.pos });
      continue;
    }

    if (kind === "union") {
      const unionMembers: { name: string; pos: SourcePos }[] = [];
      if (matchPunct("=")) {
        matchPunct("|");
        do {
          const member = expect("name");
          unionMembers.push({ name: member.value, pos: member.pos });
        } while (matchPunct("|"));
      }
      types.push({ kind, name: name.value, docs, interfaces: [], unionMembers, fields: [], enumValues: [], pos: name.pos });
      continue;
    }

    if (kind === "enum") {
      const enumValues: ParsedEnumValue[] = [];
      const seenValues = new Set<string>();
      if (matchPunct("{")) {
        while (!matchPunct("}")) {
          if (peek() === undefined) throw new GraphqlSyntaxError('Expected "}".', eofPos());
          const valDocs = parseOptionalDescription();
          const valName = expect("name");
          if (seenValues.has(valName.value)) {
            diagnostics.push({ id: "graphql.duplicate", severity: "error", message: `Duplicate enum value "${name.value}.${valName.value}".`, pos: valName.pos });
          }
          seenValues.add(valName.value);
          const dir = parseDirectives();
          enumValues.push({
            name: valName.value,
            docs: valDocs,
            deprecated: dir.deprecated,
            ...(dir.deprecationReason === undefined ? {} : { deprecationReason: dir.deprecationReason }),
            pos: valName.pos,
          });
        }
      }
      types.push({ kind, name: name.value, docs, interfaces: [], unionMembers: [], fields: [], enumValues, pos: name.pos });
      continue;
    }

    const fields = parseFields(kind !== "input");
    types.push({ kind, name: name.value, docs, interfaces, unionMembers: [], fields, enumValues: [], pos: name.pos });
  }

  return { roots, types, diagnostics };
}

/** Reads a pinned GraphQL SDL file inside `root` into a deterministic `GraphqlSnapshot`. */
export async function readGraphql(root: string, file: string): Promise<ReadGraphqlResult> {
  let text: string;
  try {
    if (isAbsolute(file)) throw new Error("absolute path");
    const [site, path] = await Promise.all([realpath(root), realpath(resolve(root, file))]);
    const under = relative(site, path);
    if (under === ".." || under.startsWith(`..${sep}`) || isAbsolute(under)) throw new Error("outside site");
    text = await readFile(path, "utf8");
  } catch {
    return { diagnostics: [{ id: "graphql.input", severity: "error", message: `Cannot read GraphQL schema "${file}" inside the site.`, pos: fileStart(file) }] };
  }

  let tokens: Token[];
  try {
    tokens = tokenize(text, file);
  } catch (error) {
    const syntax = error instanceof GraphqlSyntaxError;
    return { diagnostics: [{ id: "graphql.syntax", severity: "error", message: syntax ? error.message : "Cannot parse GraphQL schema.", pos: syntax ? error.pos : fileStart(file) }] };
  }
  if (tokens.length === 0) {
    return { diagnostics: [{ id: "graphql.input", severity: "error", message: `GraphQL schema "${file}" is empty.`, pos: fileStart(file) }] };
  }

  let parsed: ReturnType<typeof parseSdl>;
  try {
    parsed = parseSdl(tokens, file);
  } catch (error) {
    const syntax = error instanceof GraphqlSyntaxError;
    return { diagnostics: [{ id: "graphql.syntax", severity: "error", message: syntax ? error.message : "Cannot parse GraphQL schema.", pos: syntax ? error.pos : fileStart(file) }] };
  }

  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const byName = new Map<string, ParsedType>();
  for (const type of parsed.types) {
    if (!byName.has(type.name)) byName.set(type.name, type);
  }

  const rootKindByType = new Map<string, "query" | "mutation" | "subscription">();
  for (const op of ["query", "mutation", "subscription"] as const) {
    const entry = parsed.roots[op];
    const target = byName.get(entry.name);
    if (entry.pos !== undefined && (target === undefined || target.kind !== "type")) {
      diagnostics.push({ id: "graphql.schema", severity: "error", message: `Schema ${op} root "${entry.name}" must name a defined object type.`, pos: entry.pos });
    } else if (target?.kind === "type") {
      rootKindByType.set(entry.name, op);
    }
  }

  if (diagnostics.some((entry) => entry.severity === "error")) {
    return { diagnostics };
  }

  const typeId = (name: string): string | undefined => {
    const target = byName.get(name);
    return target === undefined ? undefined : `symbol:graphql:${target.kind}:${target.name}`;
  };

  const resolveRefs = (refs: readonly { name: string; pos: SourcePos }[]): GraphqlLink[] => {
    const seen = new Set<string>();
    const links: GraphqlLink[] = [];
    for (const ref of refs) {
      if (BUILTIN_SCALARS.has(ref.name) || seen.has(ref.name)) continue;
      seen.add(ref.name);
      const target = typeId(ref.name);
      if (target === undefined) {
        diagnostics.push({ id: "graphql.link", severity: "warning", message: `Unresolved GraphQL type "${ref.name}".`, pos: ref.pos });
      }
      links.push(target === undefined ? { label: ref.name } : { label: ref.name, target });
    }
    return links;
  };

  const items: GraphqlItem[] = [];
  for (const type of parsed.types) {
    const parentId = `symbol:graphql:${type.kind}:${type.name}`;
    const rootOp = rootKindByType.get(type.name);
    const headerLinks = resolveRefs([...type.interfaces, ...type.unionMembers]);
    const memberLinks: GraphqlLink[] = [];

    for (const field of type.fields) {
      const id = rootOp === undefined ? `symbol:graphql:field:${type.name}.${field.name}` : `symbol:graphql:${rootOp}:${field.name}`;
      const displayName = `${type.name}.${field.name}`;
      const dep = field.deprecated ? (field.deprecationReason === undefined ? " @deprecated" : ` @deprecated(reason: ${JSON.stringify(field.deprecationReason)})`) : "";
      const sigPrefix = rootOp === undefined ? displayName : `${rootOp} ${field.name}`;
      const links = resolveRefs(field.typeRefs);
      memberLinks.push({ label: field.name, target: id });
      items.push({
        id,
        name: displayName,
        kind: rootOp ?? "field",
        signature: `${sigPrefix}${field.argsText}: ${field.typeText}${dep}`,
        parent: parentId,
        docs: field.docs,
        ...(field.deprecationReason === undefined ? {} : { deprecationReason: field.deprecationReason }),
        deprecated: field.deprecated,
        links,
        source: field.pos,
      });
    }

    for (const value of type.enumValues) {
      const id = `symbol:graphql:enum-value:${type.name}.${value.name}`;
      const displayName = `${type.name}.${value.name}`;
      const dep = value.deprecated ? (value.deprecationReason === undefined ? " @deprecated" : ` @deprecated(reason: ${JSON.stringify(value.deprecationReason)})`) : "";
      memberLinks.push({ label: value.name, target: id });
      items.push({
        id,
        name: displayName,
        kind: "enum-value",
        signature: `${displayName}${dep}`,
        parent: parentId,
        docs: value.docs,
        ...(value.deprecationReason === undefined ? {} : { deprecationReason: value.deprecationReason }),
        deprecated: value.deprecated,
        links: [],
        source: value.pos,
      });
    }

    const implementsText = type.interfaces.length === 0 ? "" : ` implements ${type.interfaces.map(({ name }) => name).join(" & ")}`;
    const unionText = type.unionMembers.length === 0 ? "" : ` = ${type.unionMembers.map(({ name }) => name).join(" | ")}`;
    items.push({
      id: parentId,
      name: type.name,
      kind: type.kind,
      signature: `${type.kind} ${type.name}${implementsText}${unionText}`,
      docs: type.docs,
      deprecated: false,
      links: [...headerLinks, ...memberLinks],
      source: type.pos,
    });
  }

  items.sort((a, b) => byCodePoint(a.id, b.id));
  return { snapshot: { items }, diagnostics };
}
