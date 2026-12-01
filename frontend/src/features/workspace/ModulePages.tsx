import { Link, useParams } from 'react-router'
import { buttonClass } from '../../components/ui/controls'
import { PageHeader, Status } from '../../components/ui/data'
import { DatasetLink, ResearchLimitations, ResearchMetrics, ResearchNumbers } from '../landing/ResearchContent'
import { research } from '../landing/research'

export function PendingModule({ title, description, phase }: { title: string; description: string; phase: string }) {
  const { waferId } = useParams()
  return (
    <>
      <PageHeader title={title} description={description} />
      <section className="workspace-panel pending-module">
        <Status>Planned · Phase {phase}</Status>
        {waferId && <p className="mono">Wafer reference {waferId}</p>}
        <h2>Available in a later phase</h2>
        <Link className={buttonClass('secondary')} to="/app">Back to Overview</Link>
      </section>
    </>
  )
}

export function ResearchPage() {
  return (
    <>
      <PageHeader title="Research documentation" description={research.title} />
      <section className="workspace-panel workspace-research">
        <h2>Chronological research evaluation</h2><ResearchNumbers /><ResearchMetrics />
        <details className="research-precision">
          <summary>Recorded evaluation precision</summary>
          {research.targets.map(target => <p key={target.name}>{target.name} · {target.mape}% MAPE · {target.improvement}% lower MAE than {target.baseline}.</p>)}
        </details>
      </section>
      <section className="workspace-panel workspace-research">
        <h2>Scope and limitations</h2><ResearchLimitations />
        <p>TreeSHAP attributes changes in fitted predictions to model inputs. Input warnings describe heuristic diagnostics. Engineering acceptance requires independent measurement and verified criteria.</p>
        <DatasetLink />
      </section>
    </>
  )
}
