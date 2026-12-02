import { useState } from 'react';
import { ConnectionCanvas } from './ConnectionCanvas.js';
import { MockWorkbench } from './MockWorkbench.js';
import { Icon } from './icons.js';
import { useHealth } from './use-health.js';

const labels = {
  checking: { title: '正在检查连接', detail: '正在确认本地 API 是否可用。', tag: '检查中' },
  online: { title: 'API 已连接', detail: '本地服务响应正常，每 5 秒自动检查。', tag: '在线' },
  offline: {
    title: 'API 暂时不可用',
    detail: '请确认本地 API 已启动，再重新检查连接。',
    tag: '离线',
  },
};

export function App() {
  const [view, setView] = useState<'workflow' | 'connections'>('workflow');
  const { state, retry } = useHealth();
  const label = labels[state.kind];
  return (
    <div className="visual-workspace">
      <a className="skip-link" href="#main-content">
        跳到研发画布
      </a>
      <header className="app-header">
        <a className="app-brand" href="/" aria-label="AI Engineering OS 首页">
          <span className="brand-symbol">
            <Icon name="workspace" size={23} />
          </span>
          <span>
            AI Engineering <strong>OS</strong>
          </span>
        </a>
        <span className="header-separator" />
        <span className="workspace-context">
          本地工作区
          <span className="context-dot" />
        </span>
        <div className="header-actions">
          <span className="local-mode">
            <span className="local-mode-dot" />
            本地模式
          </span>
          <button className="check-button" onClick={retry} disabled={state.kind === 'checking'}>
            <Icon name="refresh" size={16} />
            {state.kind === 'checking' ? '正在检查…' : '重新检查连接'}
          </button>
        </div>
      </header>
      <main id="main-content" className="workspace-main">
        <div className="workspace-heading">
          <div className="heading-copy">
            <div className="workspace-eyebrow">
              <span className="eyebrow-line" />
              本地研发工作区
            </div>
            <h1>研发指挥空间</h1>
            <p>从一条模拟需求，观察开发、验证与评审。</p>
          </div>
          <div className="workspace-phase">
            <span>M0-05</span>
            <span>模拟研发闭环</span>
          </div>
        </div>
        <div className="workspace-views" aria-label="工作台视图">
          <button
            type="button"
            aria-pressed={view === 'workflow'}
            onClick={() => setView('workflow')}
          >
            模拟研发
          </button>
          <button
            type="button"
            aria-pressed={view === 'connections'}
            onClick={() => setView('connections')}
          >
            连接拓扑
          </button>
        </div>
        {view === 'workflow' ? (
          <MockWorkbench connected={state.kind === 'online'} />
        ) : (
          <ConnectionCanvas status={state.kind} />
        )}
        <footer className={`connection-dock ${state.kind}`} aria-busy={state.kind === 'checking'}>
          <div className="connection-summary" role="status" aria-live="polite" aria-atomic="true">
            <span className="summary-symbol">
              <Icon name="server" size={20} />
              <span className={`status-dot ${state.kind}`} />
            </span>
            <div>
              <h2>{label.title}</h2>
              <p>{label.detail}</p>
            </div>
          </div>
          <dl className="dock-metrics">
            <div>
              <dt>API 版本</dt>
              <dd>
                <output aria-label="API 版本">
                  {state.kind === 'online' ? state.health.version : '—'}
                </output>
              </dd>
            </div>
            <div className="last-check">
              <dt>最近确认</dt>
              <dd>
                {state.kind === 'online' ? (
                  <time dateTime={state.checkedAt.toISOString()}>
                    {state.checkedAt.toLocaleTimeString('zh-CN', { hour12: false })}
                  </time>
                ) : (
                  '—'
                )}
              </dd>
            </div>
          </dl>
        </footer>
      </main>
    </div>
  );
}
