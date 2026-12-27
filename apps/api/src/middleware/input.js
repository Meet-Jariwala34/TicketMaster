import { Problem } from '@ticketing/identity';

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const error = new Problem(400, 'INVALID_INPUT');
  error.fields = result.error.issues.map(issue => ({
    field: issue.path.join('.') || 'body',
    reason: issue.code === 'custom' ? issue.message : issue.code
  }));
  throw error;
}
