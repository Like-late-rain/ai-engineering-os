import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from './icons.js';

type Status = 'checking' | 'online' | 'offline';
type NodeId = 'web' | 'api' | 'team' | 'execution' | 'verify';
type Node = {
  readonly id: NodeId;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
  readonly planned: boolean;
};
type Camera = { readonly zoom: number; readonly x: number; readonly y: number };

const nodes: readonly Node[] = [
  {
    id: 'web',
    title: 'Web 工作台',
    subtitle: '你的操作入口',
    detail: '当前页面已在浏览器加载。你可以查看连接、缩放画布和检查节点说明。',
    planned: false,
  },
  {
    id: 'api',
    title: '本地 API',
    subtitle: '连接研发能力的中心',
    detail: '工作台通过 /api/health 检查本地服务。在线状态只代表健康连接，不代表任务执行已启用。',
    planned: false,
  },
  {
    id: 'team',
    title: 'AI 团队',
    subtitle: '负责人 / 开发员工',
    detail: '真实 Agent 团队尚未接入，不会调用模型。可在“模拟研发”查看固定 Mock 流程。',
    planned: true,
  },
  {
    id: 'execution',
    title: '执行空间',
    subtitle: '隔离工作区 / 受控工具',
    detail: '规划能力，尚未实现。当前不会导入项目、创建 worktree、修改仓库或执行工具。',
    planned: true,
  },
  {
    id: 'verify',
    title: '验证交付',
    subtitle: '测试证据 / 负责人报告',
    detail:
      '真实命令验证和正式负责人报告尚未接入。可在“模拟研发”查看明确标记的模拟检查与模拟报告。',
    planned: true,
  },
];

const minimumZoom = 0.35;
const maximumZoom = 1.6;
const clampZoom = (value: number) => Math.max(minimumZoom, Math.min(maximumZoom, value));

function layout(width: number) {
  const compact = width < 600;
  return {
    compact,
    width: compact ? 360 : 1000,
    height: compact ? 660 : 650,
    positions: compact
      ? {
          web: [180, 120],
          api: [180, 310],
          team: [65, 545],
          execution: [180, 545],
          verify: [295, 545],
        }
      : {
          web: [180, 330],
          api: [480, 330],
          team: [810, 145],
          execution: [810, 330],
          verify: [810, 515],
        },
  };
}

function fitCamera(width: number, height: number): Camera {
  const world = layout(width);
  return {
    zoom: clampZoom(
      Math.min(
        (width - 24) / (world.width - (world.compact ? 0 : 80)),
        (height - 70) / world.height,
        1,
      ),
    ),
    x: 0,
    y: -10,
  };
}

export function ConnectionCanvas({ status }: { readonly status: Status }) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointer: number;
    clientX: number;
    clientY: number;
    x: number;
    y: number;
  } | null>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const [size, setSize] = useState({ width: 1000, height: 700 });
  const [camera, setCamera] = useState<Camera>({ zoom: 0.85, x: 0, y: -10 });
  const [selected, setSelected] = useState<NodeId | null>(null);
  const [showPlanned, setShowPlanned] = useState(true);
  const [showMove, setShowMove] = useState(false);
  const [dragging, setDragging] = useState(false);
  const world = layout(size.width);
  const selectedNode = nodes.find((node) => node.id === selected);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      setSize({ width: rect.width, height: rect.height });
      setCamera(fitCamera(rect.width, rect.height));
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const move = (x: number, y: number) =>
    setCamera((current) => ({ ...current, x: current.x + x, y: current.y + y }));
  const zoom = (change: number) =>
    setCamera((current) => ({ ...current, zoom: clampZoom(current.zoom + change) }));
  const center = () => setCamera(fitCamera(size.width, size.height));
  const closeDetails = () => {
    setSelected(null);
    selectedButton.current?.focus();
  };

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      closeDetails();
      setShowMove(false);
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => move(-40, 0),
      ArrowRight: () => move(40, 0),
      ArrowUp: () => move(0, -40),
      ArrowDown: () => move(0, 40),
      '+': () => zoom(0.1),
      '=': () => zoom(0.1),
      '-': () => zoom(-0.1),
      '0': center,
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (
      event.button !== 0 ||
      (event.target instanceof Element && event.target.closest('button, input, aside, label'))
    )
      return;
    drag.current = {
      pointer: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      x: camera.x,
      y: camera.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.focus();
    setDragging(true);
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    setCamera((current) => ({
      ...current,
      x: start.x + event.clientX - start.clientX,
      y: start.y + event.clientY - start.clientY,
    }));
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
  }

  return (
    <section className="canvas-area" aria-label="连接画布工作区">
      <div className="canvas-caption">
        <span className="canvas-dot" />
        <span>能力拓扑</span>
        <span className="caption-divider" />
        <span>当前为连接验证阶段</span>
      </div>
      <label className="planned-toggle">
        <input
          type="checkbox"
          checked={showPlanned}
          onChange={(event) => {
            setShowPlanned(event.target.checked);
            if (!event.target.checked && selectedNode?.planned) setSelected(null);
          }}
        />
        <span>显示后续能力</span>
      </label>
      <div
        ref={viewport}
        className={`canvas-viewport ${dragging ? 'is-dragging' : ''}`}
        role="region"
        aria-label="研发连接画布"
        aria-describedby="canvas-instructions"
        tabIndex={0}
        onKeyDown={keyDown}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onLostPointerCapture={pointerEnd}
      >
        <div
          className={`canvas-world ${world.compact ? 'compact-world' : ''}`}
          style={{
            width: world.width,
            height: world.height,
            transform: `translate(-50%, -50%) translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
          }}
        >
          <svg
            className={`canvas-edges ${status}`}
            viewBox={`0 0 ${world.width} ${world.height}`}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="connection-gradient">
                <stop offset="0" stopColor="#79a8ff" />
                <stop offset="1" stopColor="#52e3d3" />
              </linearGradient>
              <radialGradient id="hub-light">
                <stop offset="0" stopColor="#32ccdf" stopOpacity="0.17" />
                <stop offset="0.65" stopColor="#2389ba" stopOpacity="0.06" />
                <stop offset="1" stopColor="#2389ba" stopOpacity="0" />
              </radialGradient>
            </defs>
            <g
              className="hub-field"
              transform={`translate(${world.positions.api[0]}, ${world.positions.api[1]})`}
            >
              <circle className="hub-halo" r={world.compact ? 168 : 194} fill="url(#hub-light)" />
              <circle className="hub-orbit" r={world.compact ? 155 : 168} />
              <ellipse
                className="hub-latitude"
                rx={world.compact ? 166 : 188}
                ry={world.compact ? 132 : 112}
              />
              <path
                className="hub-marks"
                d={
                  world.compact
                    ? 'M-170 0h9M161 0h9M0-170v9M0 161v9'
                    : 'M-194 0h12M182 0h12M0-180v12M0 168v12'
                }
              />
            </g>
            {showPlanned && (
              <>
                <rect
                  className="planned-zone"
                  x={world.compact ? 4 : 670}
                  y={world.compact ? 452 : 55}
                  width={world.compact ? 352 : 285}
                  height={world.compact ? 170 : 545}
                  rx="26"
                />
                <text
                  className="zone-label"
                  x={world.compact ? 180 : 812}
                  y={world.compact ? 482 : 75}
                  textAnchor="middle"
                >
                  后续能力 · 尚未接入
                </text>
              </>
            )}
            <path
              className="connection-underlay"
              d={world.compact ? 'M180 172V244' : 'M287 330H361'}
            />
            <path className="verified-edge" d={world.compact ? 'M180 172V244' : 'M287 330H361'} />
            <text
              className="edge-label"
              x={world.compact ? 212 : 325}
              y={world.compact ? 213 : 307}
              textAnchor={world.compact ? 'start' : 'middle'}
            >
              {status === 'online' ? '已验证' : status === 'offline' ? '已断开' : '检查中'}
            </text>
            {showPlanned &&
              (world.compact ? (
                <>
                  <path
                    className="planned-edge"
                    d="M180 382V418Q180 432 165 432H85Q65 432 65 452V497"
                  />
                  <path className="planned-edge" d="M180 382V497" />
                  <path
                    className="planned-edge"
                    d="M180 382V418Q180 432 195 432H275Q295 432 295 452V497"
                  />
                </>
              ) : (
                <>
                  <path
                    className="planned-edge"
                    d="M599 330H631Q649 330 649 312V165Q649 145 670 145H696"
                  />
                  <path className="planned-edge" d="M599 330H696" />
                  <path
                    className="planned-edge"
                    d="M599 330H631Q649 330 649 348V495Q649 515 670 515H696"
                  />
                </>
              ))}
          </svg>
          {nodes
            .filter((node) => showPlanned || !node.planned)
            .map((node) => {
              const position = world.positions[node.id];
              const tag = node.planned
                ? '未启用'
                : node.id === 'web'
                  ? '已加载'
                  : status === 'online'
                    ? '在线'
                    : status === 'offline'
                      ? '离线'
                      : '检查中';
              return (
                <button
                  key={node.id}
                  type="button"
                  className={`canvas-node node-${node.id} ${node.planned ? 'planned-node' : ''} ${node.id === 'api' ? status : ''} ${selected === node.id ? 'is-selected' : ''}`}
                  style={{ left: position[0], top: position[1] }}
                  aria-label={`${node.title}，${tag}，查看详情`}
                  aria-expanded={selected === node.id}
                  aria-controls={selected === node.id ? 'node-details' : undefined}
                  onClick={(event) => {
                    selectedButton.current = event.currentTarget;
                    setSelected(node.id);
                  }}
                >
                  <span className="node-port port-left" />
                  <span className="node-port port-right" />
                  <span className="node-heading">
                    <span className="node-icon">
                      <Icon
                        name={
                          node.id === 'web' ? 'browser' : node.id === 'api' ? 'server' : node.id
                        }
                        size={25}
                      />
                    </span>
                    <span className={`node-badge ${node.planned ? 'planned-badge' : ''}`}>
                      {node.planned && <Icon name="lock" size={10} />}
                      {tag}
                    </span>
                  </span>
                  <span className="node-title">{node.title}</span>
                  <span className="node-subtitle">{node.subtitle}</span>
                  {node.id === 'api' && (
                    <span className="api-node-foot">
                      <span className={`status-dot ${status}`} />
                      健康检查 /health
                    </span>
                  )}
                </button>
              );
            })}
        </div>
        {selectedNode && (
          <aside className="node-inspector" id="node-details" aria-label="节点详情">
            <div className="inspector-header">
              <span>节点详情</span>
              <button className="icon-button" aria-label="关闭节点详情" onClick={closeDetails}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <span className={`inspector-symbol ${selectedNode.planned ? 'is-planned' : ''}`}>
              <Icon
                name={
                  selectedNode.id === 'web'
                    ? 'browser'
                    : selectedNode.id === 'api'
                      ? 'server'
                      : selectedNode.id
                }
                size={26}
              />
            </span>
            <h2>{selectedNode.title}</h2>
            <span className="inspector-state">
              {selectedNode.planned
                ? '规划能力 · 未启用'
                : selectedNode.id === 'web'
                  ? '当前页面已加载'
                  : status === 'online'
                    ? '健康连接已验证'
                    : status === 'offline'
                      ? '当前连接已断开'
                      : '正在检查连接'}
            </span>
            <p>{selectedNode.detail}</p>
            {selectedNode.planned && (
              <div className="inspector-note">
                <Icon name="lock" size={16} />
                仅展示能力规划，没有启动入口。
              </div>
            )}
          </aside>
        )}
      </div>
      <div className="canvas-tools" role="group" aria-label="画布视图控制">
        <button
          className="icon-button"
          aria-label="缩小画布"
          disabled={camera.zoom <= minimumZoom}
          onClick={() => zoom(-0.1)}
        >
          <Icon name="minus" size={18} />
        </button>
        <output className="zoom-readout" aria-label="画布缩放">
          {Math.round(camera.zoom * 100)}%
        </output>
        <button
          className="icon-button"
          aria-label="放大画布"
          disabled={camera.zoom >= maximumZoom}
          onClick={() => zoom(0.1)}
        >
          <Icon name="plus" size={18} />
        </button>
        <span className="tool-divider" />
        <button className="icon-button" aria-label="居中画布" onClick={center}>
          <Icon name="center" size={19} />
        </button>
        <button
          className={`icon-button ${showMove ? 'tool-active' : ''}`}
          aria-label="显示平移控制"
          aria-expanded={showMove}
          onClick={() => setShowMove((value) => !value)}
        >
          <Icon name="move" size={19} />
        </button>
        {showMove && (
          <div className="pan-controls" role="group" aria-label="平移方向">
            <button
              className="icon-button pan-up"
              aria-label="向上移动画布"
              onClick={() => move(0, -40)}
            >
              <Icon name="arrow" size={18} />
            </button>
            <button
              className="icon-button pan-left"
              aria-label="向左移动画布"
              onClick={() => move(-40, 0)}
            >
              <Icon name="arrow" size={18} />
            </button>
            <button
              className="icon-button pan-right"
              aria-label="向右移动画布"
              onClick={() => move(40, 0)}
            >
              <Icon name="arrow" size={18} />
            </button>
            <button
              className="icon-button pan-down"
              aria-label="向下移动画布"
              onClick={() => move(0, 40)}
            >
              <Icon name="arrow" size={18} />
            </button>
          </div>
        )}
      </div>
      <div className="canvas-legend">
        <span>
          <i className={`legend-line ${status}`} />
          真实连接
        </span>
        <span>
          <i className="legend-line planned-line" />
          规划连接
        </span>
      </div>
      <p id="canvas-instructions" className="sr-only">
        拖动空白处或使用方向键移动。加减号缩放，0
        居中。也可使用画布视图控制中的按钮完成相同操作。点击节点查看说明。
      </p>
      <output className="sr-only" aria-label="画布位置">
        水平 {Math.round(camera.x)}，垂直 {Math.round(camera.y)}
      </output>
    </section>
  );
}
