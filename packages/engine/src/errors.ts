/** Base class for graphs that cannot be compiled or published. */
export class GraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnknownNodeError extends GraphError {}
export class DuplicateNodeError extends GraphError {}
export class GraphCycleError extends GraphError {}

export interface NodeConfigIssue {
  nodeId: string;
  message: string;
}

/** One or more nodes have an unknown type or a config their type rejects. */
export class InvalidNodeConfigError extends GraphError {
  readonly issues: readonly NodeConfigIssue[];

  constructor(issues: readonly NodeConfigIssue[]) {
    super(issues.map(({ nodeId, message }) => `node "${nodeId}": ${message}`).join("\n"));
    this.issues = issues;
  }
}

/** A node was completed twice in one run, which would release its dependents twice. */
export class NodeAlreadyCompletedError extends Error {
  override name = "NodeAlreadyCompletedError";
}

export class UnknownNodeTypeError extends Error {
  override name = "UnknownNodeTypeError";
}

export class DuplicateNodeTypeError extends Error {
  override name = "DuplicateNodeTypeError";
}

/** Thrown by executors when another attempt would fail the same way. */
export class NonRetryableError extends Error {
  override name = "NonRetryableError";
}

export class NodeTimeoutError extends Error {
  override name = "NodeTimeoutError";
}

export class InvalidRouteError extends Error {
  override name = "InvalidRouteError";
}
