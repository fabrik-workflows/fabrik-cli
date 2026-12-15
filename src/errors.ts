/** An expected failure: printed as one line on stderr, no stack trace. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly exitCode = 1,
  ) {
    super(message)
  }
}

/** Wrong flags or arguments. Exit code 2, like most Unix tools. */
export const usage = (message: string, hint?: string) => new CliError(message, hint, 2)
