import type {SessionDto} from './user';

export type AdminUser = {
 id: string;
 name: string;
 email: string;
 bio: string;
 birthday: string | null;
 created_at: number;
 blocked: boolean;
 superadmin: boolean;
};

export type AdminUserPatch = Partial<Pick<AdminUser, 'name' | 'email' | 'bio' | 'birthday'>>;

export type AdminUserPage = {users: AdminUser[]; nextOffset: number | null; previousOffset: number | null};
export type AdminSession = Omit<SessionDto, 'current'>;
export type AdminUserDetails = {user: AdminUser; sessions: AdminSession[]};
export type AdminUserMutation = {ok: true; user: AdminUser};
