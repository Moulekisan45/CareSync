import { useState } from 'react';

export function LoadingPanel({ children = 'Loading…' }) {
  return <div role="status" className="loading-panel"><span>{children}</span><i /><i /></div>;
}

export default function Workspace({ title, children, navigation }) {
  const [expanded, setExpanded] = useState(true);
  return <div className={'workspace' + (expanded ? '' : ' compact')}>
    <aside className="workspace-rail">
      <div className="rail-title"><span>{title}</span>
        <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls="workspace-navigation"
          aria-label={expanded ? 'Collapse workspace navigation' : 'Expand workspace navigation'}>{expanded ? '−' : '+'}</button>
      </div>
      {expanded && <div id="workspace-navigation">{navigation}</div>}
    </aside>
    <div className="workspace-body space-y-5">{children}</div>
  </div>;
}
