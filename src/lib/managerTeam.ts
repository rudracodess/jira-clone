import { apiRequest } from '@/lib/api';
import type { OrganizationMember } from '@/types';

export interface ManagerTeamAssignment {
  id: string;
  manager_id: string;
  member_id: string;
  created_at: string;
  member: OrganizationMember;
}

let cachedTeam: { value: ManagerTeamAssignment[]; expiresAt: number } | null = null;
let pendingRequest: { generation: number; promise: Promise<ManagerTeamAssignment[]> } | null = null;
let generation = 0;
const CACHE_DURATION_MS = 15_000;

export function getManagerTeam(accessToken: string): Promise<ManagerTeamAssignment[]> {
  if (cachedTeam && cachedTeam.expiresAt > Date.now()) {
    return Promise.resolve(cachedTeam.value);
  }
  if (pendingRequest?.generation === generation) return pendingRequest.promise;

  const requestGeneration = generation;
  const promise = apiRequest<{ team: ManagerTeamAssignment[] }>('/api/manager/team', { token: accessToken })
    .then(({ team }) => {
      if (generation === requestGeneration) {
        cachedTeam = { value: team, expiresAt: Date.now() + CACHE_DURATION_MS };
      }
      return team;
    })
    .finally(() => {
      if (pendingRequest?.promise === promise) pendingRequest = null;
    });
  pendingRequest = { generation: requestGeneration, promise };
  return promise;
}

export function invalidateManagerTeam(): void {
  generation += 1;
  cachedTeam = null;
  pendingRequest = null;
}
