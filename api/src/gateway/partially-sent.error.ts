import { HttpException } from '@nestjs/common'

// A send that failed after some of its messages were already on their way.
// A retry would send those again, so an idempotent request keeps this answer
// instead of freeing its key.
export class PartiallySentError extends HttpException {}
