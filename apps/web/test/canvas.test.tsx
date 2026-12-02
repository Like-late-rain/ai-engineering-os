// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectionCanvas } from '../src/ConnectionCanvas.js';

afterEach(cleanup);

describe('visual connection canvas', () => {
  it('explains planned nodes without offering a task or agent start action', () => {
    render(<ConnectionCanvas status="online" />);
    const team = screen.getByRole('button', { name: 'AI 团队，未启用，查看详情' });
    fireEvent.click(team);
    const details = screen.getByRole('complementary', { name: '节点详情' });
    expect(within(details).getByText('规划能力 · 未启用')).toBeTruthy();
    expect(within(details).getByText(/真实 Agent 团队尚未接入/)).toBeTruthy();
    expect(within(details).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(details).getByRole('button', { name: '关闭节点详情' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(team);
  });

  it('hides the planned capabilities and their open explanation', () => {
    render(<ConnectionCanvas status="online" />);
    fireEvent.click(screen.getByRole('button', { name: /执行空间，未启用/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: '显示后续能力' }));
    expect(screen.queryByRole('button', { name: /执行空间/ })).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('button', { name: /本地 API，在线/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: '显示后续能力' }));
    expect(screen.getByRole('button', { name: /执行空间，未启用/ })).toBeTruthy();
  });

  it('supports zoom, button and keyboard pan, and returning to the fitted view', () => {
    render(<ConnectionCanvas status="online" />);
    fireEvent.click(screen.getByRole('button', { name: '居中画布' }));
    const fittedZoom = screen.getByLabelText('画布缩放').textContent;
    const fittedPosition = screen.getByLabelText('画布位置').textContent;
    fireEvent.click(screen.getByRole('button', { name: '放大画布' }));
    expect(screen.getByLabelText('画布缩放').textContent).not.toBe(fittedZoom);
    fireEvent.click(screen.getByRole('button', { name: '显示平移控制' }));
    fireEvent.click(screen.getByRole('button', { name: '向右移动画布' }));
    expect(screen.getByLabelText('画布位置').textContent).not.toBe(fittedPosition);
    fireEvent.keyDown(screen.getByRole('region', { name: '研发连接画布' }), { key: 'ArrowLeft' });
    expect(screen.getByLabelText('画布位置').textContent).toBe(fittedPosition);
    fireEvent.click(screen.getByRole('button', { name: '居中画布' }));
    expect(screen.getByLabelText('画布缩放').textContent).toBe(fittedZoom);
    expect(screen.getByLabelText('画布位置').textContent).toBe(fittedPosition);
  });

  it('labels the real API offline while keeping future nodes unavailable', () => {
    render(<ConnectionCanvas status="offline" />);
    expect(screen.getByRole('button', { name: '本地 API，离线，查看详情' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'AI 团队，未启用，查看详情' })).toBeTruthy();
  });

  it('preserves browser zoom shortcuts while the canvas has focus', () => {
    render(<ConnectionCanvas status="online" />);
    const previous = screen.getByLabelText('画布缩放').textContent;
    const canvas = screen.getByRole('region', { name: '研发连接画布' });
    fireEvent.keyDown(canvas, { key: '+', ctrlKey: true });
    fireEvent.keyDown(canvas, { key: '-', metaKey: true });
    expect(screen.getByLabelText('画布缩放').textContent).toBe(previous);
  });
});
