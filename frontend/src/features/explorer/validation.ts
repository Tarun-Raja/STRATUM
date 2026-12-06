import { ApiError } from '../../lib/api/client'

export function validationMessage(error: ApiError) {
  if (error.code !== 'validation_error' || !Array.isArray(error.details)) return error.message
  const fields = error.details.flatMap((issue: unknown) => {
    if (!issue || typeof issue !== 'object' || !('location' in issue) || !Array.isArray(issue.location)) return []
    return [issue.location.filter(part => typeof part === 'string' && !['body', 'query'].includes(part)).join('.')]
  }).filter(Boolean)
  return fields.length ? error.message + '. Check ' + [...new Set(fields)].join(', ') + '.' : error.message
}
