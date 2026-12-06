import { useCallback } from 'react'
import { ApiError, apiRequest } from '../../lib/api/client'
import { useAuth } from '../auth/useAuth'
import { useResource } from '../workspace/useResource'
import type { ModelSchema } from './contracts'

export function useModelSchema() {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    const schema = await apiRequest<ModelSchema>('/api/v1/models/schema', { token, signal })
    if (!Array.isArray(schema.apc_features) || !schema.apc_features.length ||
        !schema.apc_features.every(name => typeof name === 'string') ||
        !Array.isArray(schema.fields?.equipment?.known_categories)) {
      throw new ApiError(200, 'invalid_response', 'The backend returned an invalid model schema.')
    }
    return schema
  }), [authorized])
  return useResource(load)
}
