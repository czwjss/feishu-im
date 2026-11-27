import React from 'react';

export function botStateLabel(state) {
  switch (state) {
    case 'connected': return '在线';
    case 'connecting': return '连接中';
    case 'reconnecting': return '重连中';
    case 'disconnected': return '已断开';
    case 'error': return '异常';
    case 'unconfigured':
    default:
      return '未配置';
  }
}

/**
 * Compact hover/focus tooltip (`?` badge or wrapping any child) to keep UI free of static text walls.
 */
export function Tip({ text, align = 'center', pos = 'bottom', children }) {
  if (!text) return children ?? null;
  return (
    <span className="fim-tip" data-align={align} data-pos={pos}>
      {children ?? (
        <button type="button" className="fim-tip-icon" aria-label={text} tabIndex={0}>
          ?
        </button>
      )}
      <span className="fim-tip-pop" role="tooltip">{text}</span>
    </span>
  );
}

export function StatusChip({ tone = 'idle', tip, align = 'center', pos = 'bottom', children }) {
  const chip = (
    <span className="fim-chip" data-tone={tone}>
      <span className="fim-dot" />
      {children}
    </span>
  );
  return tip ? <Tip text={tip} align={align} pos={pos}>{chip}</Tip> : chip;
}
