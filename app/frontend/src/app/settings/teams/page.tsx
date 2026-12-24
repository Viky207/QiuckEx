"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  teamsApi,
  getTeamsRequesterId,
  TeamsApiError,
  type AssignableTeamRole,
  type TeamInfo,
  type TeamMember,
  type TeamRole,
} from "@/hooks/teamsApi";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InviteLink {
import { getQuickexApiBase } from "@/lib/api";
import { fetchWithAuth } from "@/lib/api";

interface TeamMember {
  id: string;
  team_id: string;
  invite_url: string;
  role: TeamRole;
  expires_at: string;
  created_at: string;
}

const GENERIC_ERROR = "Something went wrong while updating the team. Please try again.";

function errorMessage(err: unknown): string {
  if (err instanceof TeamsApiError) return err.message;
  return GENERIC_ERROR;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "Never";
  }
}

function roleLabel(role: TeamRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function roleBadgeClass(role: TeamRole): string {
  switch (role) {
    case "owner":   return "bg-indigo-500/10 text-indigo-400 border-indigo-500/20";
    case "admin":   return "bg-purple-500/10 text-purple-400 border-purple-500/20";
    case "member":  return "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
    default:        return "bg-slate-500/10 text-slate-400 border-slate-500/20";
  }
}


function formatTimeAgo(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  } catch {
    return "—";
  }
}

const ROLE_COLORS: Record<TeamRole, string> = {
  owner: "text-indigo-400",
  admin: "text-purple-400",
  member: "text-emerald-400",
  viewer: "text-slate-400",
};

const ROLES_ASSIGNABLE: TeamRole[] = ["admin", "member", "viewer"];


const ROLE_COLORS: Record<TeamRole, string> = {
  owner: "text-indigo-400",
  admin: "text-purple-400",
  member: "text-emerald-400",
  viewer: "text-slate-400",
};

const ROLES_ASSIGNABLE: AssignableTeamRole[] = ["admin", "member", "viewer"];

function toAssignableRole(role: TeamRole): AssignableTeamRole | null {
  return role === "owner" ? null : role;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

  joined_at: string;
  last_active_at: string | null;
  status: "active" | "pending";
  joinedAt: string;
  lastActiveAt: string | null;
}

type TeamResponse = { members: TeamMember[]; currentRole: "admin" | "member" | "read_only" };
type TeamRole = TeamMember["role"];

async function teamRequest<T>(path: string, apiKey: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithAuth(`${getQuickexApiBase()}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.message ?? `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export default function TeamSettings() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [userRole, setUserRole] = useState<"admin" | "member" | "read_only">("read_only");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Requester identity comes from the connected wallet; the backend enforces
  // RBAC from the same identity (sent as X-User-Id).
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // Invite modal state
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("member");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Invite link state
  const [inviteLink, setInviteLink] = useState<InviteLink | null>(null);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [inviteLinkRole, setInviteLinkRole] = useState<TeamRole>("member");
  const [linkCopied, setLinkCopied] = useState(false);

  // Create team modal state
  const [showCreateTeam, setShowCreateTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [creatingTeam, setCreatingTeam] = useState(false);

  // Permissions are derived only from the backend membership record for the
  // connected wallet. Anyone not listed (or not connected) is treated as a viewer.
  const currentMember = members.find((m) => m.user_id === currentUserId);
  const currentRole: TeamRole = currentMember?.role ?? "viewer";
  const isOwner = currentRole === "owner";
  const isAdmin = currentRole === "admin" || isOwner;
  const isSelf = (member: TeamMember) => member.user_id === currentUserId;

  // ---------------------------------------------------------------------------
  // Data loading
  // ---------------------------------------------------------------------------

  const refreshMembers = useCallback(async (teamId: string) => {
    const list = await teamsApi.listMembers(teamId);
    setMembers(list);
  }, []);

  const loadTeamData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCurrentUserId(getTeamsRequesterId());
    try {
      const storedTeamId =
        typeof window !== "undefined"
          ? window.localStorage.getItem("quickex.teamId")
          : null;

      if (!storedTeamId) {
        setTeam(null);
        setMembers([]);
        return;
      }

      const [teamData, membersData] = await Promise.all([
        teamsApi.getTeam(storedTeamId),
        teamsApi.listMembers(storedTeamId),
      ]);
      setTeam(teamData);
      setMembers(membersData);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("viewer");

  const loadMembers = useCallback(async () => {
    const key = window.sessionStorage.getItem("quickex.apiKey") ?? "";
    setApiKey(key);
    if (!key) {
      setError("Connect an organization-scoped API key to manage team members.");
      setLoading(false);
      return;
    }
    try {
      const data = await teamRequest<TeamResponse>("/teams", key);
      setMembers(data.members);
      setUserRole(data.currentRole);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadMembers(); }, [loadMembers]);

  // ---------------------------------------------------------------------------
  // Actions (every mutation is persisted by the backend, then the list is
  // re-read so the UI reflects server state rather than local guesses)
  // ---------------------------------------------------------------------------

  const handleCreateTeam = async () => {
    if (!newTeamName.trim()) return;
    setCreatingTeam(true);
    setError(null);
    try {
      const created = await teamsApi.createTeam(newTeamName.trim());
      window.localStorage.setItem("quickex.teamId", created.id);
      setShowCreateTeam(false);
      setNewTeamName("");
      await loadTeamData();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleInviteMember = async () => {
    const role = toAssignableRole(inviteRole);
    if (!team || !inviteEmail.trim() || !role) return;
    setInviting(true);
    setInviteError(null);
    try {
      await teamsApi.inviteMember(team.id, {
        email: inviteEmail.trim(),
        name: inviteName.trim() || undefined,
        role,
      });
      await refreshMembers(team.id);
      setShowInvite(false);
      setInviteEmail("");
      setInviteName("");
      setInviteRole("member");
    } catch (err) {
      setInviteError(errorMessage(err));
    } finally {
      setInviting(false);
  const handleRoleChange = async (memberId: string, newRole: TeamRole) => {
    const previous = members;
    setMembers(members.map((member) => member.id === memberId ? { ...member, role: newRole } : member));
    try {
      const updated = await teamRequest<TeamMember>(`/teams/${memberId}/role`, apiKey, { method: "PATCH", body: JSON.stringify({ role: newRole }) });
      setMembers((current) => current.map((member) => member.id === memberId ? updated : member));
    } catch (err) {
      setMembers(previous);
      setError((err as Error).message);
    }
  };

  const removeMember = async (memberId: string) => {
    const previous = members;
    setMembers(members.filter((member) => member.id !== memberId));
    try {
      await teamRequest(`/teams/${memberId}`, apiKey, { method: "DELETE" });
    } catch (err) {
      setMembers(previous);
      setError((err as Error).message);
    }
  };

  const inviteMember = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const member = await teamRequest<TeamMember>("/teams/invite", apiKey, { method: "POST", body: JSON.stringify({ name: inviteName, email: inviteEmail, role: inviteRole }) });
      setMembers((current) => [...current, member]);
      setInviteName(""); setInviteEmail(""); setInviteRole("viewer"); setInviteOpen(false); setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  /** Admins may change roles of members who are neither themselves nor admins/owners. */
  const canChangeRoleOf = (member: TeamMember): boolean => {
    if (!isAdmin || isSelf(member) || member.role === "owner") return false;
    if (!isOwner && member.role === "admin") return false;
    return true;
  };

  const handleRoleChange = async (member: TeamMember, newRole: TeamRole) => {
    const role = toAssignableRole(newRole);
    if (!team || !role || !canChangeRoleOf(member)) return;
    setError(null);
    try {
      await teamsApi.updateMemberRole(team.id, member.id, role);
      await refreshMembers(team.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleRemoveMember = async (member: TeamMember) => {
    if (!team || !isOwner || isSelf(member) || member.role === "owner") return;
    const warning =
      member.role === "admin"
        ? `${member.email} is an admin. Removing them revokes their admin access immediately. Remove anyway?`
        : `Remove ${member.email} from the team? They will lose access immediately.`;
    if (!window.confirm(warning)) return;
    setError(null);
    try {
      await teamsApi.removeMember(team.id, member.id);
      await refreshMembers(team.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleGenerateInviteLink = async () => {
    const role = toAssignableRole(inviteLinkRole);
    if (!team || !role) return;
    setGeneratingLink(true);
    setError(null);
    try {
      const link = await teamsApi.createInviteLink(team.id, role);
      setInviteLink(link);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleCopyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink.invite_url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Clipboard unavailable; the URL stays visible for manual copy.
    }
  };

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  const RoleBadge = ({ role }: { role: TeamRole }) => (
    <span
      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border border-current/20 ${ROLE_COLORS[role]}`}
    >
      {role}
    </span>
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="relative min-h-screen text-foreground">
      {/* Background glow */}
      <div className="fixed top-[-20%] left-[-30%] w-[60%] h-[60%] bg-indigo-500/10 blur-[120px] rounded-full" />

      {/* Sidebar */}
      <aside className="hidden md:flex w-72 h-screen fixed left-0 top-0 border-r border-border bg-card backdrop-blur-3xl flex-col z-20">
        <nav className="flex-1 px-4 py-30 space-y-2">
          <Link
            href="/dashboard"
            className="flex items-center gap-3 px-4 py-3 text-subtle hover:text-foreground hover:bg-surface rounded-2xl font-semibold transition"
          >
            <span>📊</span> Dashboard
          </Link>
          <Link
            href="/settings"
            className="flex items-center gap-3 px-4 py-3 text-subtle hover:text-foreground hover:bg-surface rounded-2xl font-semibold transition"
          >
            <span>⚙️</span> Profile Settings
          </Link>
          <Link
            href="/settings/teams"
            className="flex items-center gap-3 px-4 py-3 bg-surface border border-border rounded-2xl font-bold"
          >
            <span className="text-indigo-400">👥</span> Team Management
          </Link>
          <Link
            href="/settings/developer"
            className="flex items-center gap-3 px-4 py-3 text-subtle hover:text-foreground hover:bg-surface rounded-2xl font-semibold transition"
          >
            <span>🔑</span> Developer
          </Link>
        </nav>
      </aside>

      <main className="relative z-10 p-4 sm:p-6 md:p-12 md:ml-72">
        {/* Page header */}
        <header className="mb-10">
          <h1 className="text-3xl font-black tracking-tight mb-2">
            Team Management
          </h1>
          <p className="text-subtle font-medium">
            Manage members, roles, and workspace permissions.
          </p>
        </header>

        {/* Sub-nav */}
        <nav className="flex gap-3 mb-8">
          <Link
            href="/settings"
            className="px-4 py-2 rounded-xl border border-border-strong text-sm font-semibold hover:bg-surface transition"
          >
            General
          </Link>
          <Link
            href="/settings/teams"
            className="px-4 py-2 rounded-xl border border-border-strong bg-surface-strong text-sm font-semibold"
          >
            Team
          </Link>
          <Link
            href="/settings/developer"
            className="px-4 py-2 rounded-xl border border-border-strong text-sm font-semibold hover:bg-surface transition"
          >
            Developer
          </Link>
        </nav>

        <div className="rounded-3xl bg-card border border-border overflow-hidden">
          <div className="p-6 border-b border-border flex justify-between items-center">
            <h2 className="text-xl font-bold">Workspace Members</h2>
            <button
              onClick={() => setInviteOpen(true)}
              disabled={userRole !== "admin"}
              className={`px-4 py-2 bg-indigo-500 text-white text-sm font-bold rounded-xl transition ${userRole !== "admin" ? "opacity-50 cursor-not-allowed" : "hover:scale-105"}`}
            >
              ✕
            </button>
          </div>
        )}

        {/* No team yet */}
        {!loading && !team && (
          <div className="rounded-3xl bg-card border border-border p-12 text-center">
            <div className="text-5xl mb-4">👥</div>
            <h2 className="text-xl font-bold mb-2">No Team Yet</h2>
            <p className="text-subtle text-sm mb-6">
              Create a team workspace to collaborate with others.
            </p>
            <button
              onClick={() => setShowCreateTeam(true)}
              className="px-6 py-3 bg-indigo-500 text-white text-sm font-bold rounded-xl hover:bg-indigo-400 transition"
            >
              + Create Team
            </button>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="rounded-3xl bg-card border border-border p-12 text-center">
            <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-subtle text-sm">Loading team data…</p>
          </div>
        )}

        {/* Team content */}
        {!loading && team && (
          <>
            {/* Team info header */}
            <div className="mb-6 p-6 rounded-2xl bg-card border border-border flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-xl font-black text-indigo-400">
                  {team.name[0]?.toUpperCase()}
                </div>
                <div>
                  <h2 className="text-lg font-black">{team.name}</h2>
                  <p className="text-xs text-subtle">
                    {team.member_count} member{team.member_count !== 1 ? "s" : ""} · Created{" "}
                    {formatDate(team.created_at)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <RoleBadge role={currentRole} />
              </div>
            </div>

            {/* Members table */}
            <div className="rounded-3xl bg-card border border-border overflow-hidden mb-8">
              <div className="p-6 border-b border-border flex justify-between items-center flex-wrap gap-3">
                <h2 className="text-xl font-bold">Workspace Members</h2>
                {isAdmin && (
                  <button
                    onClick={() => setShowInvite(true)}
                    className="px-4 py-2 bg-indigo-500 text-white text-sm font-bold rounded-xl hover:bg-indigo-400 transition"
                  >
                    + Invite Member
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-subtle text-xs font-bold uppercase tracking-wider border-b border-border">
                      <th className="px-6 py-4">Member</th>
                      <th className="px-6 py-4">Role</th>
                      <th className="px-6 py-4">Joined</th>
                      <th className="px-6 py-4">Last Active</th>
                      <th className="px-6 py-4">Status</th>
                      {isOwner && (
                        <th className="px-6 py-4 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {members.map((member) => {
                      const isSelf = member.user_id === currentUserId;
                      const isOwnerMember = member.role === "owner";
                      const canChangeRole = canChangeRoleOf(member);
                      const canRemove = isOwner && !isSelf && !isOwnerMember;

                      return (
                        <tr
                          key={member.id}
                          className="hover:bg-white/[0.02] transition"
                        >
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 bg-surface-strong rounded-full flex items-center justify-center font-bold text-indigo-400 shrink-0">
                                {(member.name ?? member.email)[0]?.toUpperCase()}
                              </div>
                              <div>
                                <p className="font-bold">
                                  {member.name ?? "—"}
                                  {isSelf && (
                                    <span className="ml-2 text-[10px] text-indigo-400 font-black">
                                      (you)
                                    </span>
                                  )}
                                </p>
                                <p className="text-xs text-subtle">{member.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            {canChangeRole ? (
                              <select
                                value={member.role}
                                onChange={(e) =>
                                  handleRoleChange(member, e.target.value as TeamRole)
                                }
                                className="bg-card border border-border-strong rounded-lg px-2 py-1 text-sm outline-none focus:border-indigo-500 transition"
                              >
                                {ROLES_ASSIGNABLE.map((r) => (
                                  <option key={r} value={r}>
                                    {r.charAt(0).toUpperCase() + r.slice(1)}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <RoleBadge role={member.role} />
                            )}
                          </td>
                          <td className="px-6 py-4 text-sm text-subtle">
                            {formatDate(member.joined_at)}
                          </td>
                          <td className="px-6 py-4 text-sm text-subtle">
                            {formatTimeAgo(member.last_active_at)}
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={`px-2 py-1 rounded-md text-[10px] font-black uppercase tracking-widest ${
                                member.status === "active"
                                  ? "bg-emerald-500/10 text-emerald-400"
                                  : "bg-amber-500/10 text-amber-400"
                              }`}
                            >
                              {member.status}
                            </span>
                          </td>
                          {isOwner && (
                            <td className="px-6 py-4 text-right">
                              <button
                                onClick={() => handleRemoveMember(member)}
                                disabled={!canRemove}
                                className="p-2 text-subtle hover:text-red-400 transition disabled:opacity-20 disabled:cursor-not-allowed"
                                title={canRemove ? "Remove member" : undefined}
                                aria-label={`Remove ${member.email}`}
                              >
                                🗑️
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {members.length === 0 && (
                      <tr>
                        <td
                          colSpan={isOwner ? 6 : 5}
                          className="px-6 py-12 text-center text-subtle text-sm"
                        >
                          No members yet. Invite someone to get started.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Invite link section */}
            {isAdmin && (
              <div className="rounded-3xl bg-card border border-border p-6 mb-8">
                <h3 className="text-lg font-bold mb-1">Invite Link</h3>
                <p className="text-sm text-subtle mb-4">
                  Generate a shareable link valid for 7 days. Anyone with the link joins with
                  the selected role.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={inviteLinkRole}
                    onChange={(e) => setInviteLinkRole(e.target.value as TeamRole)}
                    className="bg-card border border-border-strong rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 transition"
                  >
                    {ROLES_ASSIGNABLE.map((r) => (
                      <option key={r} value={r}>
                        {r.charAt(0).toUpperCase() + r.slice(1)}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={handleGenerateInviteLink}
                    disabled={generatingLink}
                    className="px-4 py-2 bg-indigo-500 text-white text-sm font-bold rounded-xl hover:bg-indigo-400 transition disabled:opacity-50"
                  >
                    {generatingLink ? "Generating…" : "Generate Link"}
                  </button>
                </div>
                {inviteLink && (
                  <div className="mt-4 p-4 rounded-2xl bg-surface border border-border flex flex-col sm:flex-row items-start sm:items-center gap-3">
                    <code className="text-xs text-indigo-300 break-all flex-1">
                      {inviteLink.invite_url}
                    </code>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-subtle">
                        Expires {formatDate(inviteLink.expires_at)}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-subtle text-xs font-bold uppercase tracking-wider">
                  <th className="px-6 py-4">Member</th>
                  <th className="px-6 py-4">Role</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading && <tr><td className="px-6 py-8 text-subtle" colSpan={4}>Loading team members…</td></tr>}
                {!loading && error && <tr><td className="px-6 py-8 text-red-400" colSpan={4}>{error}</td></tr>}
                {!loading && !error && members.length === 0 && <tr><td className="px-6 py-8 text-subtle" colSpan={4}>No team members yet.</td></tr>}
                {!loading && members.map((member) => (
                  <tr key={member.id} className="group hover:bg-card/[0.02] transition">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-surface-strong rounded-full flex items-center justify-center font-bold text-indigo-400">
                          {member.name[0]}
                        </div>
                        <div>
                          <p className="font-bold">{member.name}</p>
                          <p className="text-xs text-subtle">{member.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <select 
                        value={member.role}
                        disabled={userRole !== "admin"}
                        onChange={(e) => handleRoleChange(member.id, e.target.value as "admin" | "operator" | "viewer")}
                        className="bg-card border border-border-strong rounded-lg px-2 py-1 text-sm outline-none focus:border-indigo-500 transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <option value="admin">Admin</option>
                        <option value="operator">Operator</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-1 rounded-md text-[10px] font-black uppercase tracking-widest ${
                        member.status === "active" ? "bg-success-soft text-emerald-500" : "bg-warning-soft text-amber-500"
                      }`}>
                        {member.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button 
                        onClick={() => removeMember(member.id)}
                        disabled={userRole !== "admin"}
                        className="p-2 text-subtle hover:text-red-500 transition disabled:opacity-0"
                      >
                        {linkCopied ? "✓ Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

        {inviteOpen && (
          <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-4">
            <form onSubmit={inviteMember} className="w-full max-w-md rounded-2xl bg-card border border-border p-6 space-y-4">
              <h2 className="text-xl font-bold">Invite team member</h2>
              <input required value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="Full name" className="w-full rounded-lg border border-border-strong bg-surface p-3" />
              <input required type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Email address" className="w-full rounded-lg border border-border-strong bg-surface p-3" />
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)} className="w-full rounded-lg border border-border-strong bg-surface p-3">
                <option value="viewer">Viewer</option><option value="operator">Operator</option><option value="admin">Admin</option>
              </select>
              <div className="flex justify-end gap-3"><button type="button" onClick={() => setInviteOpen(false)} className="px-4 py-2">Cancel</button><button type="submit" className="px-4 py-2 rounded-xl bg-indigo-500 text-white font-bold">Send invite</button></div>
            </form>
          </div>
        )}

        {/* Role Descriptions */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-surface border border-border">
            <p className="text-indigo-400 font-black text-xs uppercase mb-2">Admin</p>
            <p className="text-sm text-subtle">Full access to all settings, team management, and financial operations.</p>
          </div>
          <div className="p-6 rounded-2xl bg-surface border border-border">
            <p className="text-purple-400 font-black text-xs uppercase mb-2">Operator</p>
            <p className="text-sm text-subtle">Can manage links and view analytics, but cannot manage team or workspace settings.</p>
          </div>
          <div className="p-6 rounded-2xl bg-surface border border-border">
            <p className="text-subtle font-black text-xs uppercase mb-2">Viewer</p>
            <p className="text-sm text-subtle">Read-only access to dashboard and analytics. Cannot perform any actions.</p>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Create team modal                                                    */}
      {/* ------------------------------------------------------------------- */}
      {showCreateTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-card border border-border rounded-3xl p-8 shadow-2xl">
            <h3 className="text-xl font-black mb-1">Create Team</h3>
            <p className="text-subtle text-sm mb-6">
              Start a new workspace for your team.
            </p>
            <div>
              <label className="block text-xs font-bold text-subtle mb-1 uppercase tracking-wider">
                Team Name *
              </label>
              <input
                type="text"
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                placeholder="Engineering"
                maxLength={64}
                className="w-full bg-surface border border-border-strong rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500 transition"
              />
            </div>
            <div className="mt-6 flex gap-3">
              <button
                onClick={() => {
                  setShowCreateTeam(false);
                  setNewTeamName("");
                }}
                className="flex-1 px-4 py-3 border border-border-strong rounded-xl text-sm font-bold hover:bg-surface transition"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateTeam}
                disabled={creatingTeam || !newTeamName.trim()}
                className="flex-1 px-4 py-3 bg-indigo-500 text-white rounded-xl text-sm font-bold hover:bg-indigo-400 transition disabled:opacity-50"
              >
                {creatingTeam ? "Creating…" : "Create Team"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
