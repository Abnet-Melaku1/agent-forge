import { GraphError, InvalidNodeConfigError } from "@agentforge/engine";
import type { ErrorResponse } from "@agentforge/schemas";
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import type { Response } from "express";

/** Gives every error the shape `{ detail }`. Unexpected errors are logged, never sent out. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  readonly #logger = new Logger(ErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const { status, body } = this.#describe(error);
    host.switchToHttp().getResponse<Response>().status(status).json(body);
  }

  #describe(error: unknown): { status: number; body: ErrorResponse } {
    if (error instanceof InvalidNodeConfigError) {
      const issues = error.issues.map(({ nodeId, message }) => ({ node_id: nodeId, message }));
      return { status: 422, body: { detail: error.message, issues } };
    }
    if (error instanceof GraphError) return { status: 422, body: { detail: error.message } };
    if (error instanceof HttpException) {
      return { status: error.getStatus(), body: { detail: error.message } };
    }
    // Body parser errors, such as a payload that is too large.
    if (error instanceof Error && "status" in error && "expose" in error && error.expose === true) {
      return { status: Number(error.status), body: { detail: error.message } };
    }
    this.#logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { status: 500, body: { detail: "internal server error" } };
  }
}
