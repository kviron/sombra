import assert from 'node:assert/strict';
import test from 'node:test';
import {notificationRoute, validNotificationTarget} from './notification-target.ts';

test('a sticker notification opens only an active personal pack of the signed-in user', () => {
 const target = {account: 'user-1', stickerPack: 'pack-1'};
 const sticker = {packId: 'pack-1', owner: 'user-1'};
 const state = {me: {id: 'user-1'}, features: {stickerAgent: true}, stickers: [sticker]};
 assert.equal(validNotificationTarget(target), true);
 assert.deepEqual(notificationRoute(state, target), {stickerPack: 'pack-1'});
 assert.equal(notificationRoute(state, {...target, account: 'user-2'}), null);
 assert.equal(notificationRoute({...state, stickers: [{...sticker, archived: true}]}, target), null);
 assert.equal(notificationRoute({...state, stickers: [{...sticker, owner: 'user-2'}]}, target), null);
 assert.equal(validNotificationTarget({...target, channel: 'channel-1'}), false);
 assert.equal(validNotificationTarget({...target, stickerPack: '../settings'}), false);
});
