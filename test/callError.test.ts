import { expect, it } from 'vitest';
import { CallError } from '../src/core/client.js';
import { asToolError } from '../src/tools/callError.js';

it.each([
  ['ordinary exception', new Error('offline'), 'offline'],
  [
    'missing payload',
    new CallError('not found', 404),
    JSON.stringify({ error: 'not found' }, null, 2),
  ],
  [
    'API payload',
    new CallError('conflict', 409, { status: 409 }),
    JSON.stringify({ status: 409 }, null, 2),
  ],
])('preserves the tool error format for %s', (_, error, text) => {
  expect(asToolError(error)).toEqual({ isError: true, content: [{ type: 'text', text }] });
});
