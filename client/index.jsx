import React from 'react';
import { ConsoleApp, FeishuIcon } from './App.jsx';

export function createPlugin() {
  return {
    inject: ['slots', 'connection', 'uiWorkspace'],
    apply(ctx) {
      const connection = ctx.connection;
      if (!connection || typeof connection.rpc?.call !== 'function') {
        console.error('[feishu-im] client connection service is missing; skipping UI registration');
        return;
      }

      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: 'feishu-im' },
        () => (
          <ConsoleApp
            connection={connection}
            openSession={(sessionId) => ctx.uiWorkspace?.openSession?.(sessionId)}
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
    },
  };
}
