import React from 'react';
import { ConsoleApp, FeishuIcon } from './App.jsx';
import {
  AvatarSessionDock,
  AvatarSessionHeaderAction,
  createAvatarSessionStore,
} from './AvatarSessionControls.jsx';

export function createPlugin() {
  return {
    inject: ['slots', 'connection', 'uiWorkspace'],
    apply(ctx) {
      const connection = ctx.connection;
      if (!connection || typeof connection.rpc?.call !== 'function') {
        console.error('[feishu-im] client connection service is missing; skipping UI registration');
        return;
      }

      const avatarSessionStore = createAvatarSessionStore(connection);
      const registerEffect = (fn, label) => {
        if (typeof ctx.effect === 'function') {
          ctx.effect(fn, label);
        } else {
          fn();
        }
      };

      registerEffect(
        () => () => avatarSessionStore.dispose(),
        'feishu-im: avatar session store',
      );

      // D5: Instant refresh on `/avatar` slash command execution and connection reconnect.
      if (typeof ctx.on === 'function') {
        registerEffect(
          () => ctx.on('command/executed', (sessionId, name) => {
            avatarSessionStore.notifyCommandExecuted(sessionId, name);
          }, { global: true }),
          'feishu-im: avatar command sync',
        );
        registerEffect(
          () => ctx.on('connection/reset', () => {
            avatarSessionStore.onConnectionReset();
          }, { global: true }),
          'feishu-im: avatar connection reset sync',
        );
      }

      const openSession = (sessionId) => ctx.uiWorkspace?.openSession?.(sessionId);
      const onAvatarChanged = () => avatarSessionStore.invalidateAll();
      const subscribeAvatarEvents = (listener) => avatarSessionStore.subscribeEvents(listener);

      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: 'feishu-im' },
        () => (
          <ConsoleApp
            connection={connection}
            openSession={openSession}
            onAvatarChanged={onAvatarChanged}
            subscribeAvatarEvents={subscribeAvatarEvents}
          />
        ),
      ));

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: 'feishu-im',
          order: 24,
          label: () => '飞书 IM',
        },
        FeishuIcon,
      ));

      // DSH conversation window: banner above composer when current Avatar session is suspended
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register(
        {
          name: 'conversation.input.dock',
          id: 'feishu-im-avatar-suspend',
          order: 20,
        },
        (props) => (
          <AvatarSessionDock
            store={avatarSessionStore}
            sessionId={props?.sessionId}
            useSession={props?.useSession}
          />
        ),
      ));

      // DSH conversation window: header pill for toggling pause/resume on Avatar sessions
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
        {
          name: 'conversation.session.header.utilities',
          id: 'feishu-im-avatar-state',
          order: 15,
        },
        (props) => (
          <AvatarSessionHeaderAction
            store={avatarSessionStore}
            sessionId={props?.sessionId}
            useSession={props?.useSession}
          />
        ),
      ));
    },
  };
}
