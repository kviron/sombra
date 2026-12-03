export type DesktopAccount = {
 id: string;
 name: string;
 username?: string;
 avatar?: string;
 email?: string;
 expired: boolean;
};

export type DesktopAccounts = {accounts: DesktopAccount[]; activeId?: string | null};
