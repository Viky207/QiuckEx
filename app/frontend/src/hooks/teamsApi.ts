import { getQuickexApiBase } from "@/lib/api";
import { resolveAuthenticatedPublicKey } from "@/lib/publicKey";

export type TeamRole = "owner" | "admin" | "member" | "viewer";

/** Roles that can be assigned directly (ownership must go through transfer). */
export type AssignableTeamRole = Exclude<TeamRole, "owner">;

export interface TeamInfo {
  id: string;
  name: string;
  owner_id: string;
  member_count: number;
  created_at: string;
}

export interface TeamMember {
  id: string;
  user_id: string;
  email: string;
  name: string | null;
  role: TeamRole;
  joined_at: string;
  last_active_at: string | null;
  status: "active" | "pending";
}

export type TeamsApiErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "conflict"
  | "not_found"
  | "invalid"
  | "network"
  | "unknown";

const STABLE_MESSAGES: Record<TeamsApiErrorCode, string> = {
  unauthenticated: "Connect your wallet to manage this team.",
  forbidden: "You don't have permission to do that on this team.",
  conflict: "That change conflicts with the current team state. Refresh and try again.",
  not_found: "This team or member no longer exists. Refresh and try again.",
  invalid: "Some of the details are invalid. Check the form and try again.",
  network: "Could not reach QuickEx. Check your connection and try again.",
  unknown: "Something went wrong while updating the team. Please try again.",
};

export class TeamsApiError extends Error {
  constructor(
    readonly code: TeamsApiErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? STABLE_MESSAGES[code]);
    this.name = "TeamsApiError";
  }
}

/** Identity used by the backend RBAC layer (sent as `X-User-Id`). */
export function getTeamsRequesterId(): string | null {
  return resolveAuthenticatedPublicKey();
}

function codeForStatus(status: number): TeamsApiErrorCode {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "invalid";
  return "unknown";
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const requesterId = getTeamsRequesterId();
  if (!requesterId) {
    throw new TeamsApiError("unauthenticated", 401);
  }

  let res: Response;
  try {
    res = await fetch(`${getQuickexApiBase()}/teams${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-User-Id": requesterId,
        ...init.headers,
      },
    });
  } catch {
    throw new TeamsApiError("network", 0);
  }

  if (!res.ok) {
    // Only surface server text for non-privileged errors; 403/409 always use
    // stable copy so the UI stays predictable.
    const code = codeForStatus(res.status);
    let serverMessage: string | undefined;
    if (code === "invalid" || code === "not_found") {
      const body = (await res.json().catch(() => ({}))) as { message?: unknown };
      if (typeof body.message === "string") serverMessage = body.message;
    }
    throw new TeamsApiError(code, res.status, serverMessage);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const teamsApi = {
  getTeam(teamId: string): Promise<TeamInfo> {
    return request<TeamInfo>(`/${encodeURIComponent(teamId)}`);
  },

  listMembers(teamId: string): Promise<TeamMember[]> {
    return request<TeamMember[]>(`/${encodeURIComponent(teamId)}/members`);
  },

  createTeam(name: string): Promise<TeamInfo> {
    return request<TeamInfo>("", { method: "POST", body: JSON.stringify({ name }) });
  },

  inviteMember(
    teamId: string,
    input: { email: string; role: AssignableTeamRole; name?: string },
  ): Promise<TeamMember> {
    return request<TeamMember>(`/${encodeURIComponent(teamId)}/members`, {
      method: "POST",
      body: JSON.stringify({ ...input, name: input.name || undefined }),
    });
  },

  updateMemberRole(
    teamId: string,
    memberId: string,
    role: AssignableTeamRole,
  ): Promise<TeamMember> {
    return request<TeamMember>(
      `/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}/role`,
      { method: "PUT", body: JSON.stringify({ role }) },
    );
  },

  /** Revoke another member's access. Admins and owners only. */
  removeMember(teamId: string, memberId: string): Promise<void> {
    return request<void>(
      `/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}`,
      { method: "DELETE" },
    );
  },

  /** Leave a team by removing your own membership record. */
  leaveTeam(teamId: string, ownMemberId: string): Promise<void> {
    return request<void>(
      `/${encodeURIComponent(teamId)}/members/${encodeURIComponent(ownMemberId)}`,
      { method: "DELETE" },
    );
  },

  /** Generate a 7-day invite link for a role. Admins and owners only. */
  createInviteLink(
    teamId: string,
    role: AssignableTeamRole,
  ): Promise<{ id: string; team_id: string; invite_url: string; role: TeamRole; expires_at: string; created_at: string }> {
    return request(`/${encodeURIComponent(teamId)}/invite-link`, {
      method: "POST",
      body: JSON.stringify({ role }),
    });
  },

  deleteTeam(teamId: string): Promise<void> {
    return request<void>(`/${encodeURIComponent(teamId)}`, { method: "DELETE" });
  },
};
