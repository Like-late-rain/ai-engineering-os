import { useState, type FormEvent } from 'react';
import './mock-workbench.css';
import {
  mockScenarioLabels,
  isMockScenario,
  type MockScenario,
  type MockRunView,
  type WorkflowEvent,
} from '@ai-engineering-os/shared';
import type { MockApi } from './mock-api.js';
import { useMockWorkbench } from './use-mock-workbench.js';

export const runStatusLabels: Record<MockRunView['run']['status'], string> = {
  CREATED: '已保存',
  PLANNING: '正在拆解',
  READY: '准备运行',
  RUNNING: '模拟开发中',
  VERIFYING: '模拟验证中',
  LEAD_REVIEW: '模拟评审中',
  COMPLETED: '模拟已完成',
  WAITING_APPROVAL: '等待审批',
  BLOCKED: '已阻塞',
  PAUSED: '已暂停',
  FAILED: '模拟未通过',
  CANCELLED: '模拟已停止',
};
const eventNames: Record<string, string> = {
  'mock.run.created': '模拟需求已保存',
  'mock.driver.claimed': '模拟流程已接手',
  'run.transitioned': '运行阶段已更新',
  'task.transitioned': '模拟任务已更新',
  'mock.runtime.started': 'Mock 会话已启动',
  'mock.runtime.progress': '模拟开发进度',
  'mock.runtime.completed': '模拟实现已提交',
  'mock.runtime.failed': '模拟开发故障',
  'mock.runtime.cancelled': '模拟会话已停止',
  'mock.verification.finished': '模拟检查已记录',
  'mock.lead.reviewed': 'Lead 模拟评审已记录',
  'mock.report.prepared': '模拟报告已保存',
  'mock.finished': '流程已结束',
  'run.cancellation_requested': '停止请求已保存',
  'mock.interrupted': '模拟驱动已中断',
  'security.report_rejected': 'Worker 越权报告已拒绝',
};
const terminal = (view: MockRunView) =>
  ['COMPLETED', 'FAILED', 'CANCELLED'].includes(view.run.status);
function stageStates(view: MockRunView | null): readonly string[] {
  if (!view) return ['waiting', 'waiting', 'waiting', 'waiting', 'waiting'];
  const task = view.tasks[0];
  const failed = view.run.status === 'FAILED',
    stopped = view.run.status === 'CANCELLED' || view.executionState === 'interrupted';
  const submitted = task && ['SUBMITTED', 'VERIFYING', 'ACCEPTED'].includes(task.status);
  return [
    'done',
    submitted
      ? 'done'
      : failed
        ? 'failed'
        : stopped
          ? 'stopped'
          : ['READY', 'RUNNING'].includes(view.run.status)
            ? 'active'
            : 'waiting',
    view.verification?.result === 'pass'
      ? 'done'
      : view.verification?.result === 'fail'
        ? 'failed'
        : view.run.status === 'VERIFYING'
          ? 'active'
          : 'waiting',
    view.review?.result === 'pass'
      ? 'done'
      : view.run.status === 'LEAD_REVIEW'
        ? 'active'
        : 'waiting',
    view.run.status === 'COMPLETED' && view.report
      ? 'done'
      : view.run.status === 'LEAD_REVIEW' && task?.status === 'ACCEPTED'
        ? 'active'
        : 'waiting',
  ];
}
function eventDetail(event: WorkflowEvent) {
  const message = event.payload.message;
  if (typeof message === 'string') return message;
  const to = event.payload.to;
  if (typeof to === 'string') return `保存状态：${to}`;
  if (event.payload.result === 'fail') return '固定故障演示：模拟检查未通过，没有执行测试命令。';
  if (event.payload.result === 'pass') return '模拟检查结果已保存，没有执行测试命令。';
  return '此事件已持久化，可在重新打开后查询。';
}
const stages = [
  ['需求', '保存模拟目标'],
  ['模拟开发', '确定性 Mock 会话'],
  ['模拟验证', '固定规则检查'],
  ['Lead 评审', '服务端模拟评审'],
  ['模拟报告', '保存与校验报告'],
] as const;
export function MockWorkbench({
  connected,
  api,
}: {
  readonly connected: boolean;
  readonly api?: MockApi;
}) {
  const state = useMockWorkbench(api);
  const [goal, setGoal] = useState('演示为示例页面增加搜索功能的研发流程');
  const [scenario, setScenario] = useState<MockScenario>('success');
  const [selected, setSelected] = useState(0);
  const view = state.view,
    status = view ? runStatusLabels[view.run.status] : '等待开始',
    states = stageStates(view);
  const active = view !== null && !terminal(view) && view.executionState !== 'interrupted';
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (goal.trim()) void state.create(goal.trim(), scenario);
  };
  return (
    <section className="mock-workbench" aria-label="模拟研发工作台">
      <div className="simulation-banner">
        <span className="simulation-mark">模拟环境</span>
        <p>跑通研发流程，观察每一步怎样被记录。</p>
        <span>不调用模型 · 不执行命令 · 不修改项目</span>
      </div>
      {state.error && (
        <div className="mock-error" role="alert">
          <span>{state.error}</span>
          <button type="button" onClick={state.refresh}>
            重新连接
          </button>
        </div>
      )}
      <div className="mock-layout">
        <aside className="mock-brief">
          <form onSubmit={onSubmit} className="simulation-form">
            <div className="section-kicker">
              <span className="tiny-signal" />
              新建模拟
            </div>
            <h2>让一个需求开始流转</h2>
            <label htmlFor="mock-goal">这次模拟什么</label>
            <textarea
              id="mock-goal"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              maxLength={2000}
              required
              rows={4}
              disabled={state.creating}
            />
            <label htmlFor="mock-scenario">演示场景</label>
            <select
              id="mock-scenario"
              value={scenario}
              onChange={(event) => {
                if (isMockScenario(event.target.value)) setScenario(event.target.value);
              }}
              disabled={state.creating}
            >
              {Object.entries(mockScenarioLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <p className="scenario-help scenario-description">
              {scenario === 'success'
                ? '从需求走到模拟报告。'
                : scenario === 'worker_failure'
                  ? '观察模拟开发故障如何阻断完成。'
                  : scenario === 'verification_failure'
                    ? '观察验证不通过时如何保留失败。'
                    : '观察 Worker 越权报告如何被拒绝。'}
            </p>
            <button
              className="start-simulation"
              type="submit"
              disabled={!connected || state.creating || !goal.trim() || active}
            >
              <span aria-hidden="true">▷</span>
              {state.creating ? '正在保存…' : '开始模拟'}
            </button>
            {!connected && (
              <p className="scenario-help connection-note">本地 API 连接后即可开始。</p>
            )}
          </form>
          <nav className="simulation-history" aria-label="已保存的模拟记录">
            <div className="history-heading">
              <h3>最近模拟</h3>
              <button type="button" onClick={state.refresh}>
                刷新
              </button>
            </div>
            {!state.historyReady ? (
              <p>正在读取历史…</p>
            ) : state.history.length === 0 ? (
              <p>
                {state.historyError ? '历史暂时不可用。' : '还没有记录，开始一次模拟即可查看。'}
              </p>
            ) : (
              state.history.map((row) => (
                <button
                  type="button"
                  key={row.runId}
                  aria-pressed={row.runId === state.active}
                  className="history-item"
                  onClick={() => state.select(row.runId)}
                >
                  <span>{row.goal}</span>
                  <small>
                    {runStatusLabels[row.status]}
                    <span aria-hidden="true"> · </span>
                    {mockScenarioLabels[row.scenario]}
                  </small>
                </button>
              ))
            )}
          </nav>
        </aside>
        <div className="mock-mission">
          <div className="mission-heading">
            <div>
              <span className="mission-label">研发流程</span>
              <h2>{view ? view.goal : state.active ? '正在读取模拟记录…' : '从一个需求开始'}</h2>
            </div>
            <div className="mission-actions">
              <span className={`stream-indicator ${state.connection}`}>
                {!view
                  ? '等待运行'
                  : state.connection === 'live'
                    ? '实时连接'
                    : state.connection === 'stale'
                      ? '连接已中断'
                      : '正在连接'}
              </span>
              {active && (
                <button
                  className="stop-simulation"
                  type="button"
                  disabled={!connected || state.cancelling || view.run.cancellationRequested}
                  onClick={() => {
                    void state.cancel();
                  }}
                >
                  {state.cancelling || view.run.cancellationRequested
                    ? '正在确认停止…'
                    : '停止模拟'}
                </button>
              )}
            </div>
          </div>
          <div
            className={`mission-status ${view?.run.status.toLowerCase() ?? 'empty'}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="status-orbit" aria-hidden="true" />
            <strong>{status}</strong>
            <span>
              {state.connection === 'stale' && view
                ? '显示上次保存的状态。'
                : view?.executionState === 'interrupted'
                  ? '驱动已中断，不会自动重放。'
                  : view?.run.cancellationRequested && !terminal(view)
                    ? '停止请求已保存，等待服务端确认。'
                    : view
                      ? `已保存 ${view.lastSeq} 条事件`
                      : '开始后，真实状态和事件会出现在这里。'}
            </span>
          </div>
          <div className="stage-canvas">
            <div className="stage-track" aria-label="模拟研发阶段">
              {stages.map(([name, detail], index) => (
                <button
                  type="button"
                  key={name}
                  className={`stage-node ${states[index]} ${selected === index ? 'selected' : ''}`}
                  aria-pressed={selected === index}
                  aria-label={`查看${name}阶段`}
                  onClick={() => setSelected(index)}
                >
                  <span className="stage-index" aria-hidden="true">
                    {states[index] === 'done' ? '✓' : String(index + 1).padStart(2, '0')}
                  </span>
                  <strong>{name}</strong>
                  <span>{detail}</span>
                  <small>
                    {states[index] === 'done'
                      ? '已记录'
                      : states[index] === 'active'
                        ? '进行中'
                        : states[index] === 'failed'
                          ? '未通过'
                          : states[index] === 'stopped'
                            ? '已中断'
                            : '等待前序'}
                  </small>
                </button>
              ))}
            </div>
            <div className="stage-explanation">
              <span className="explanation-line" />
              <p>
                <strong>{stages[selected]?.[0]}</strong>
                {!view
                  ? '开始模拟后，阶段状态会随服务端事件更新。'
                  : selected === 4
                    ? view.report
                      ? 'Lead 生成的模拟报告已保存，内容摘要由服务器校验。'
                      : '只有模拟检查与 Lead 评审通过，流程完成后才可查看报告。'
                    : states[selected] === 'failed'
                      ? '此阶段未通过，后续阶段不会显示成功。'
                      : states[selected] === 'waiting'
                        ? '此阶段尚未开始。'
                        : '这是模拟流程中的已保存状态，不代表真实代码开发或测试。'}
              </p>
            </div>
          </div>
          <div className="mission-evidence">
            <section className="event-panel" aria-label="模拟事件时间线">
              <div className="panel-title">
                <h3>事件时间线</h3>
                <span>{view ? `${view.events.length} / ${view.lastSeq}` : '尚无事件'}</span>
              </div>
              {!view || view.events.length === 0 ? (
                <div className="evidence-empty">
                  <span className="empty-path" aria-hidden="true" />
                  <p>每次阶段变化都会留下可追踪的记录。</p>
                </div>
              ) : (
                <ol className="event-timeline" aria-label="已保存事件，最新在前">
                  {[...view.events]
                    .reverse()
                    .slice(0, 12)
                    .map((event) => (
                      <li
                        key={event.seq}
                        className={
                          event.type.includes('rejected') || event.type.includes('failed')
                            ? 'event-negative'
                            : ''
                        }
                      >
                        <span className="event-seq">{event.seq}</span>
                        <div>
                          <div className="event-title">
                            <strong>{eventNames[event.type] ?? '模拟事件已记录'}</strong>
                            <time dateTime={event.createdAt}>
                              {new Date(event.createdAt).toLocaleTimeString('zh-CN', {
                                hour12: false,
                              })}
                            </time>
                          </div>
                          <p>{eventDetail(event)}</p>
                          <small>
                            {event.actor.role === 'WORKER'
                              ? 'Mock Worker'
                              : event.actor.role === 'LEAD'
                                ? 'Mock Lead'
                                : event.actor.role === 'OWNER'
                                  ? '你'
                                  : '系统'}
                          </small>
                        </div>
                      </li>
                    ))}
                </ol>
              )}
            </section>
            <section className="report-panel" aria-label="模拟报告">
              <div className="panel-title">
                <h3>模拟交付报告</h3>
                <span className="report-type">仅模拟</span>
              </div>
              {view?.report ? (
                <div className="mock-report">
                  <div className="report-seal" aria-hidden="true">
                    ✓
                  </div>
                  <h4>模拟检查通过</h4>
                  <p>{view.report.content.summary}</p>
                  <dl>
                    <div>
                      <dt>报告来源</dt>
                      <dd>Mock Lead</dd>
                    </div>
                    <div>
                      <dt>命令执行</dt>
                      <dd>未执行</dd>
                    </div>
                    <div>
                      <dt>报告保存</dt>
                      <dd>SQLite 内联内容</dd>
                    </div>
                  </dl>
                  <details>
                    <summary>查看内容摘要</summary>
                    <code>{view.report.sha256}</code>
                    <p>SHA-256 已由服务器校验。</p>
                  </details>
                  <a
                    className="download-report"
                    href={`/api/mock-runs/${encodeURIComponent(view.run.id)}/report`}
                  >
                    导出模拟报告
                  </a>
                </div>
              ) : (
                <div className="evidence-empty report-placeholder">
                  <span className="report-outline" aria-hidden="true" />
                  <h4>
                    {view?.run.status === 'FAILED'
                      ? '未发布成功报告'
                      : view?.run.status === 'CANCELLED'
                        ? '模拟已停止'
                        : '等待流程完成'}
                  </h4>
                  <p>
                    {view?.run.status === 'FAILED'
                      ? '故障与拒绝记录保留在左侧时间线。'
                      : '通过模拟检查和 Lead 评审后，这里会显示已保存的模拟报告。'}
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
