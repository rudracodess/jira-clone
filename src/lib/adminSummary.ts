import { apiRequest } from '@/lib/api';
import type { OrganizationSummary } from '@/types';

let cachedSummary: { value: OrganizationSummary; expiresAt: number } | null = null;
let pendingRequest: { generation: number; promise: Promise<OrganizationSummary> } | null = null;
let generation = 0;
const CACHE_DURATION_MS = 15_000;

export function getAdminSummary(accessToken: string): Promise<OrganizationSummary> {
  if (cachedSummary && cachedSummary.expiresAt > Date.now()) {
    return Promise.resolve(cachedSummary.value);
  }
  if (pendingRequest?.generation === generation) return pendingRequest.promise;

  const requestGeneration = generation;
  const promise = apiRequest<{ dashboard: OrganizationSummary }>(
    '/api/admin/dashboard',
    { token: accessToken }
  )
    .then(({ dashboard }) => {
      if (generation === requestGeneration) {
        cachedSummary = { value: dashboard, expiresAt: Date.now() + CACHE_DURATION_MS };
      }
      return dashboard;
    })
    .finally(() => {
      if (pendingRequest?.promise === promise) pendingRequest = null;
    });
  pendingRequest = { generation: requestGeneration, promise };

  return promise;
}

export function invalidateAdminSummary(): void {
  generation += 1;
  cachedSummary = null;
  pendingRequest = null;
}
