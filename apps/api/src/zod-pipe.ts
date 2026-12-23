import { type PipeTransform, UnprocessableEntityException } from "@nestjs/common";
import { z } from "zod";

/** Parses a request value with a Zod schema, answering 422 when it does not match. */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  readonly #schema: z.ZodType<T>;

  constructor(schema: z.ZodType<T>) {
    this.#schema = schema;
  }

  transform(value: unknown): T {
    const result = this.#schema.safeParse(value);
    if (!result.success) throw new UnprocessableEntityException(z.prettifyError(result.error));
    return result.data;
  }
}

export const idPipe = new ZodPipe(z.uuid());
