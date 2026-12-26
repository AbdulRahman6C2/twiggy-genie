import type { ToolTrace } from '../lib/types'

export default function ToolTracePanel({ traces }: { traces: ToolTrace[] }) {
  return (
    <section className="side-card trace-card">
      <header className="side-card-header trace-header">
        <div>
          <p className="eyebrow">MCP ACTIVITY</p>
          <h2>Tool calls</h2>
        </div>
        <span className="trace-count">{traces.length}</span>
      </header>
      {traces.length === 0 ? (
        <p className="trace-empty">Genie’s calls to the live commerce tools will appear here.</p>
      ) : (
        <div className="trace-list">
          {traces.map((trace) => (
            <details className="trace-row" key={trace.id}>
              <summary>
                <span className={`trace-status ${trace.status}`} />
                <code>{trace.name}</code>
                <span className="trace-result">{trace.status === 'running' ? 'running' : trace.status}</span>
              </summary>
              <pre>{JSON.stringify(trace.args, null, 2)}</pre>
              {trace.summary && <p className="trace-summary">{trace.summary}</p>}
            </details>
          ))}
        </div>
      )}
      <p className="trace-footnote">Calls use the same authenticated MCP server as external assistants.</p>
    </section>
  )
}
