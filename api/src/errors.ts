/** A safe, client-facing error. Never carries storage locations or internal identifiers. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message)
  }
}
export const badRequest = (code: string, message: string) => new ApiError(400, code, message)
export const unauthenticated = () => new ApiError(401, 'unauthenticated', 'Sign in to continue.')
export const forbidden = (message = 'You cannot do this here.') => new ApiError(403, 'forbidden', message)
/** 404 is used for both missing and inaccessible resources, so existence never leaks. */
export const notFound = () => new ApiError(404, 'not_found', 'This item is not available.')
export const conflict = (code: string, message: string) => new ApiError(409, code, message)
