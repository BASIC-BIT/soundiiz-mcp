import { CallError } from '../core/client.js';
import { toolError } from '../utils/toolResponses.js';

export function asToolError(err: unknown) {
  if (err instanceof CallError) {
    return toolError(err.message, err.payload ?? { error: err.message });
  }
  return toolError((err as Error).message);
}
