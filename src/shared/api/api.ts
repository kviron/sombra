import {authenticate, logout, request} from './transport';
import type {AttachmentTransfer} from '@/shared/lib/attachment-transfer';

type Payload = Record<string, unknown>;
type Method = <T = unknown>(payload?: Payload) => Promise<T>;

const method =
 (op: string): Method =>
 <T = unknown>(payload: Payload = {}) =>
  request<T>(op, payload);

/**
 * Все запросы приложения одним объектом: группы по владельцу данных, методы по операции.
 * Напрямую этот объект вызывают только сервисы сущностей и фич — не компоненты.
 */
export const api = {
 state: {load: method('state')},
 serverAdminUsers: {
  list: method('admin_list_users'),
  details: method('admin_user_details'),
  update: method('admin_update_user'),
  setBlocked: method('admin_set_user_blocked'),
  revokeSession: method('admin_revoke_user_session'),
  requestPasswordReset: method('admin_request_password_reset')
 },
 auth: {
  me: method('me'),
  login: (payload: Payload = {}) => authenticate('login', payload),
  mailStatus: method('mail_auth_status'),
  requestCode: method('mail_request_code'),
  loginWithCode: (payload: Payload = {}) => authenticate('mail_code_login', payload),
  requestPasswordReset: method('mail_request_reset'),
  register: (payload: Payload = {}) => authenticate('register', payload),
  logout: () => logout(),
  logoutAll: method('logout_all'),
  changePassword: method('change_password'),
  changeEmail: method('change_email')
 },
 serverMail: {
  settings: method('admin_mail_settings'),
  save: method('admin_save_mail_settings'),
  test: method('admin_send_test_mail')
 },
 user: {
  updateProfile: method('update_profile'),
  setBirthday: method('set_profile_birthday'),
  setCover: method('set_profile_cover'),
  setDecoration: method('set_profile_decoration'),
  sessions: method('sessions'),
  revokeSession: method('revoke_session'),
  setTyping: method('set_typing')
 },
 message: {
  send: method('message'),
  update: method('update_message'),
  remove: method('delete_message'),
  forward: method('forward_message'),
  react: method('reaction'),
  readers: method('message_readers'),
  markRead: method('mark_messages_read'),
  page: method('messages_page'),
  uploadAttachment: method('upload_message_attachment'),
  attachment: <T = unknown>(payload: Payload = {}, transfer?: AttachmentTransfer) =>
   request<T>('attachment_file', payload, transfer)
 },
 conversation: {
  createDialog: method('create_dialog'),
  update: method('update_dialog'),
  invite: method('invite_dialog_members'),
  setPreferences: method('set_dialog_preferences'),
  searchMembers: method('search_conversation_members')
 },
 group: {
  create: method('create_group'),
  update: method('update_group'),
  background: method('group_background'),
  setBackground: method('set_group_background'),
  join: method('join_group'),
  leave: method('leave_group'),
  invite: method('invite_group_member'),
  rotateInvite: method('rotate_group_invite'),
  createChannel: method('create_channel'),
  updateChannel: method('update_channel'),
  deleteChannel: method('delete_channel'),
  setMemberInvites: method('set_group_member_invites'),
  setMemberRole: method('set_group_member_role'),
  kickMember: method('kick_group_member'),
  saveRole: method('save_group_role'),
  deleteRole: method('delete_group_role')
 },
 friend: {
  request: method('friend_request'),
  accept: method('friend_accept'),
  remove: method('friend_remove')
 },
 wallpaper: {searchWorkshop: method('steam_workshop_search')},
 gif: {search: method('gif_search'), resolve: method('gif_resolve')},
 serverSettings: {
  integrations: method('admin_integrations'),
  metrics: method('admin_server_metrics'),
  hermesQueue: method('admin_hermes_queue'),
  hermesAction: method('admin_hermes_action'),
  saveIntegration: method('admin_save_integration'),
  checkIntegration: method('admin_check_integration')
 },
 sticker: {
  image: method('sticker_image'),
  thumbnail: method('sticker_thumbnail'),
  listPublicPacks: method('list_public_sticker_packs'),
  installPublicPack: method('install_public_sticker_pack'),
  importPack: method('import_sticker_pack'),
  createDraft: method('create_sticker_draft'),
  getDraft: method('get_sticker_draft'),
  applyDraft: method('apply_sticker_draft'),
  removeInstalledPack: method('remove_installed_sticker_pack'),
  removeSticker: method('remove_sticker'),
  renamePack: method('rename_sticker_pack'),
  saveItem: method('save_sticker_item'),
  removeItems: method('remove_sticker_items'),
  transferItems: method('transfer_sticker_items'),
  sharePack: method('share_sticker_pack'),
  removePack: method('remove_sticker_pack'),
  setPackCover: method('set_sticker_pack_cover'),
  setPackPublic: method('set_sticker_pack_public')
 },
 stickerAgent: {
  chats: method('sticker_agent_chats'),
  state: method('sticker_agent_state'),
  start: method('sticker_agent_start'),
  approve: method('sticker_agent_approve'),
  confirm: method('sticker_agent_confirm_one'),
  discard: method('sticker_agent_discard_one'),
  edit: method('sticker_agent_edit_one'),
  cancel: method('sticker_agent_cancel'),
  seen: method('sticker_agent_seen')
 },
 bot: {
  stickers: method('get_bot_stickers'),
  updateStickers: method('manage_bot_stickers'),
  settings: method('get_bot_settings'),
  updateSettings: method('update_bot_settings'),
  modelSettings: method('bot_get_model_settings'),
  updateModelSettings: method('bot_update_settings'),
  toolUsers: method('get_bot_tool_users'),
  setToolUsers: method('set_bot_tool_users'),
  create: method('create_bot'),
  remove: method('delete_bot'),
  removeFromGroup: method('remove_bot_from_group'),
  sombraGroupAccess: method('sombra_group_access'),
  sombraChannelMode: method('sombra_channel_mode'),
  sombraAllChannelsMode: method('sombra_all_channels_mode'),
  rotateToken: method('bot_rotate_token')
 },
 voice: {
  join: method('voice_join'),
  poll: method('voice_poll'),
  leave: method('voice_leave'),
  signal: method('voice_signal'),
  assistantStart: method('voice_assistant_start'),
  assistantStop: method('voice_assistant_stop'),
  assistantListen: method('voice_assistant_listen'),
  assistantVideoReady: method('voice_assistant_video_ready'),
  assistantInput: method('voice_assistant_input')
 },
 voiceDiagnostics: {
  join: method('voice_diag_join'),
  submit: method('voice_diag_submit'),
  cancel: method('voice_diag_cancel'),
  roomConfig: method('voice_room_diag_config'),
  roomHistory: method('voice_room_diag_history'),
  roomAnalyze: method('voice_room_diag_analyze'),
  roomSharing: method('voice_room_diag_sharing'),
  roomSubmit: method('voice_room_diag_submit')
 },
 call: {
  start: method('dialog_call_start'),
  cancel: method('dialog_call_cancel'),
  decline: method('dialog_call_decline')
 },
 music: {
  state: method('music_state'),
  file: method('music_file'),
  command: method('music_command'),
  streamChunk: method('music_stream_chunk')
 },
 profileEffect: {
  upload: method('upload_profile_effect'),
  file: method('profile_effect_file'),
  list: method('list_profile_effects'),
  create: method('create_profile_effect'),
  apply: method('apply_profile_effect'),
  createDraft: method('create_profile_effect_draft'),
  getDraft: method('get_profile_effect_draft'),
  publish: method('publish_profile_effect'),
  unpublish: method('unpublish_profile_effect')
 },
 file: {
  avatar: method('avatar_file'),
  cover: method('profile_cover')
 },
 notifications: {setPreferences: method('set_notification_preferences')},
 aiAgent: {setPreferences: method('set_ai_agent_preferences')}
};

export type Api = typeof api;
