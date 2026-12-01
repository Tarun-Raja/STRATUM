import { useEffect, useRef } from 'react'
import { Activity, ArrowDown, CircuitBoard, Layers3, ScanLine, SlidersHorizontal } from 'lucide-react'
import { Link } from 'react-router'
import { ThemeSwitch } from '../../app/theme'
import { Brand, BrandMark } from '../../components/brand/Brand'
import { MaterialStudy } from '../../components/brand/MaterialStudy'
import { AttributionStudy } from './AttributionStudy'
import { SignalRouting } from './SignalRouting'
import { buttonClass } from '../../components/ui/controls'
import { useAuth } from '../auth/useAuth'
import { DatasetLink, ResearchLimitations, ResearchMetrics, ResearchNumbers } from './ResearchContent'
import { research } from './research'

const stages = [
  { name: 'Process signals', detail: `${research.apcInputs} numerical Advanced Process Control (APC) inputs summarize sensor traces from deposition.`, Icon: Activity },
  { name: 'Preprocessing', detail: 'Development-fitted preprocessing fills missing sensor values. The resistance model also uses the equipment identifier.', Icon: SlidersHorizontal },
  { name: 'XGBoost models', detail: 'Two fitted tree ensembles estimate separate material properties from the processed inputs.', Icon: CircuitBoard },
  { name: 'Property predictions', detail: 'Mean thickness and mean sheet resistance are reported in dataset units. Physical observations can be recorded separately.', Icon: ScanLine },
]

function Chapter({ index, name }: { index: string; name: string }) {
  return <p className="chapter-label"><span>{index}</span><span>{name}</span></p>
}

function Materials({ destination }: { destination: string }) {
  return (
    <div className="material-story">
      <div className="material-light" aria-hidden="true" />
      <div className="wafer-sticky" aria-hidden="true"><MaterialStudy /></div>
      <section className="hero editorial-frame" aria-labelledby="hero-title">
        <div className="hero-copy">
          <Chapter index="01" name="The surface" />
          <h1 id="hero-title"><span className="hero-line"><span>Precision at</span></span>{' '}<span className="hero-line"><span>every <em>layer.</em></span></span></h1>
          <p>Virtual metrology for semiconductor research. Estimate thin-film properties from the signals left by deposition.</p>
          <Link className={buttonClass()} to={destination}>Enter workspace</Link>
        </div>
        <figure className="hero-art"><MaterialStudy /><figcaption>Layered wafer · conceptual illustration</figcaption></figure>
        <a className="scroll-cue" href="#material"><ArrowDown aria-hidden="true" /> Explore the layers</a>
        <span className="hero-index">FIG. 01 <span /> CONCEPTUAL SILICON</span>
      </section>
      <section id="material" className="material-chapter editorial-frame" aria-labelledby="material-title">
        <figure className="material-art"><MaterialStudy exploded /><figcaption>Conceptual layer separation</figcaption></figure>
        <div className="material-copy">
          <Chapter index="02" name="Beneath the surface" />
          <h2 id="material-title">Beyond what meets the eye.</h2>
          <p>Physical vapor deposition builds an AlCu film on the wafer. STRATUM studies two wafer-level properties of that film.</p>
          <dl className="material-properties">
            <div><dt>Mean thickness</dt><dd>Average thickness of the deposited film.</dd></div>
            <div><dt>Mean resistance</dt><dd>Average sheet resistance across measured locations.</dd></div>
          </dl>
        </div>
      </section>
    </div>
  )
}

function Pipeline() {
  return (
    <section className="pipeline" id="signal" aria-labelledby="signal-title">
      <div className="editorial-frame pipeline-intro">
        <Chapter index="03" name="The signal" />
        <h2 id="signal-title">From process to prediction.</h2>
        <p className="routing-key">Conceptual routing diagram · dashed paths mark equipment context and separate physical evidence.</p>
      </div>
      <div className="pipeline-viewport">
        <div className="pipeline-track">
          <SignalRouting />
          <ol className="pipeline-stages" role="list">
            {stages.map(({ name, detail, Icon }, index) => (
              <li key={name}><SignalRouting stage={index} /><div className="stage-meta"><Icon aria-hidden="true" /><span>0{index + 1}</span></div><h3>{name}</h3><p>{detail}</p></li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}

function Attribution() {
  return (
    <section className="attribution editorial-frame" aria-labelledby="attribution-title">
      <div>
        <Chapter index="05" name="Understanding the prediction" />
        <h2 id="attribution-title">What moved the estimate?</h2>
        <p>TreeSHAP assigns signed contributions to the features of an individual prediction. A feature can move the fitted estimate above or below the model’s baseline. The attributions describe fitted model behaviour. Physical causality requires separate evidence.</p>
      </div>
      <AttributionStudy />
    </section>
  )
}

function WorkspaceReveal({ destination }: { destination: string }) {
  const example = research.example
  return (
    <section className="workspace-stage" id="workspace" aria-labelledby="reveal-title">
      <div className="editorial-frame">
        <Chapter index="06" name="The workspace" />
        <h2 id="reveal-title">Enter STRATUM.</h2>
        <p>Access the engineering workspace to see your recorded wafers, model version and backend readiness.</p>
        <Link className={buttonClass()} to={destination}>Enter STRATUM</Link>
        <figure className="workspace-preview" aria-labelledby="preview-example">
          <div className="preview-bar"><div className="brand"><BrandMark /><span>STRATUM</span></div><span className="mono">Model {example.modelVersion}</span></div>
          <div className="preview-shell"><div className="preview-rail"><strong>Workspace</strong><span>Overview</span><span>Research</span></div>
          <div className="preview-content">
            <div className="preview-copy"><span id="preview-example" className="mono">Interface preview · research example</span><h3>Wafer {example.sourceWafer}</h3><p>AlCu development observation · dataset units</p></div>
            <div className="preview-values">
              <div><span><Layers3 aria-hidden="true" /> Mean thickness</span><dl><div><dt>Predicted</dt><dd>{example.predictedThickness.toFixed(4)}</dd></div><div><dt>Measured</dt><dd>{example.measuredThickness.toFixed(4)}</dd></div></dl></div>
              <div><span><Activity aria-hidden="true" /> Mean resistance</span><dl><div><dt>Predicted</dt><dd>{example.predictedResistance.toFixed(8)}</dd></div><div><dt>Measured</dt><dd>{example.measuredResistance.toFixed(8)}</dd></div></dl></div>
            </div>
          </div></div>
        </figure>
      </div>
    </section>
  )
}

export default function Landing() {
  const root = useRef<HTMLDivElement>(null)
  const { user } = useAuth()
  const destination = user ? '/app' : '/login'

  useEffect(() => {
    const element = root.current
    if (!element) return
    const query = window.matchMedia('(min-width: 960px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)')
    let dispose: (() => void) | undefined
    let cancelled = false
    let loading = false
    function enable() {
      if (!query.matches || loading || dispose || !element) return
      loading = true
      void import('./animation').then(({ animateLanding }) => {
        if (!cancelled && query.matches) dispose = animateLanding(element)
      }).catch(() => {
        // The complete editorial layout remains available without animation.
      }).finally(() => { loading = false })
    }
    enable()
    query.addEventListener('change', enable)
    return () => {
      cancelled = true
      query.removeEventListener('change', enable)
      dispose?.()
    }
  }, [])

  return (
    <div ref={root} className="landing">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header"><div className="editorial-frame site-header-inner">
        <Brand />
        <nav aria-label="Site navigation"><a href="#signal">Method</a><a href="#research">Research</a></nav>
        <div className="site-tools"><ThemeSwitch /><Link className={buttonClass('secondary')} to={destination}>{user ? 'Workspace' : 'Sign in'}</Link></div>
      </div></header>
      <main id="main" tabIndex={-1}>
        <Materials destination={destination} />
        <Pipeline />
        <section id="research" className="evidence" aria-labelledby="research-title"><div className="editorial-frame">
          <Chapter index="04" name="The intelligence" />
          <div className="evidence-heading"><h2 id="research-title">Measured against time.</h2><p>Frozen research evaluation on the reserved chronological AlCu test partition.</p></div>
          <ResearchNumbers /><ResearchMetrics digits={3} />
        </div></section>
        <Attribution />
        <WorkspaceReveal destination={destination} />
      </main>
      <footer className="site-footer"><div className="editorial-frame">
        <Brand />
        <div><p>{research.title}.</p><DatasetLink /></div>
        <ResearchLimitations />
      </div></footer>
    </div>
  )
}
