import {api} from '@/shared/api';
import type {
 AdminUserDetails,
 AdminUserMutation,
 AdminUserPage,
 AdminUserPatch
} from '@/shared/types/server-admin-users';

export const serverAdminUsersService = {
 list: (query: string, offset: number) => api.serverAdminUsers.list<AdminUserPage>({query, offset}),
 details: (user_id: string) => api.serverAdminUsers.details<AdminUserDetails>({user_id}),
 update: (user_id: string, profile: AdminUserPatch) =>
  api.serverAdminUsers.update<AdminUserMutation>({user_id, profile}),
 setBlocked: (user_id: string, blocked: boolean) =>
  api.serverAdminUsers.setBlocked<AdminUserMutation>({user_id, blocked}),
 revokeSession: (user_id: string, session_id: string) =>
  api.serverAdminUsers.revokeSession<AdminUserMutation>({user_id, session_id}),
 requestPasswordReset: (user_id: string) => api.serverAdminUsers.requestPasswordReset<{ok: true}>({user_id})
};
