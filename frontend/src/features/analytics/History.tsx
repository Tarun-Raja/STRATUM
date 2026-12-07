import { useState } from 'react'
import { DataTable } from '../../components/ui/data'
import type { Target } from '../../lib/api/contracts'
import { formatCount } from '../../lib/format'
import archive from './evidence-1.0.0.json'
import { targetLabels } from './model'
import { Bars, numberText } from './visuals'

const split = archive.split
type Props = { target: Target; exact: boolean }

export function Chronology({ target, exact }: Props) {
  const evidence = archive.targets[target]
  const partitions = [
    { name: 'Initial training', n: split.train_records, dates: [split.train_start, split.train_end] },
    { name: 'Purged boundary', n: split.purged_training_records, dates: [] },
    { name: 'Initial validation', n: split.validation_records, dates: [split.validation_start, split.validation_end] },
    { name: 'Reserved final test', n: split.test_records, dates: [split.test_start, split.test_end] },
  ]
  return <section className="ma-block"><h2>Chronological evaluation</h2>
    <p>Version {archive.version} research · {formatCount(split.total_records)} historical AlCu observations, ordered by process start and wafer identifier.</p>
    <figure className="ma-partition"><figcaption>Observation allocation</figcaption>
      <div aria-hidden="true">{partitions.map(p => <span key={p.name} style={{ width: (100 * p.n / split.total_records) + '%' }} />)}</div>
      <ol>{partitions.map(p => <li key={p.name}><strong>{formatCount(p.n)}</strong>{p.name}</li>)}</ol></figure>
    <p>Earlier observations from lots crossing a chronological boundary were purged. The final refit combined eligible training and validation observations ({formatCount(archive.development)}). Frozen models were evaluated on {formatCount(split.test_records)} later observations from {archive.testLots} lots.</p>
    <details><summary>Recorded partition boundaries</summary><DataTable caption="Manufacturing start-time ranges, source timezone unverified" headings={['Partition', 'First start', 'Last start']}>
      {partitions.filter(p => p.dates.length).map(p => <tr key={p.name}><th scope="row">{p.name}</th><td>{p.dates[0]}</td><td>{p.dates[1]}</td></tr>)}</DataTable></details>
    <h3>Expanding chronological cross-validation</h3><p>Five outer folds used the original training partition. An inner chronological holdout selected boosting rounds by early stopping. Each candidate was refitted on its eligible outer training set and evaluated on the subsequent outer validation records. The median internally selected round count was used for the final configuration.</p>
    <DataTable caption={evidence.config.name + ' chronological outer-fold results'} headings={['Fold', 'Train', 'Purged', 'Validate', 'Validation dates', 'Rounds', 'MAE']}>
      {evidence.folds.map(f => <tr key={f.fold}><th scope="row">{f.fold}</th><td>{f.train}</td><td>{f.purged}</td><td>{f.validation}</td>
        <td>{f.start.slice(0, 10)} – {f.end.slice(0, 10)}</td><td>{f.rounds}</td><td>{numberText(f.mae, exact)}</td></tr>)}</DataTable>
    <p>Initial descriptive exploration included the full historical dataset. The reserved chronological test provides internal temporal evaluation. Independent external factory validation remains outstanding.</p>
  </section>
}

export function Evolution({ target, exact }: Props) {
  const historical = archive.targets[target]
  return <section className="ma-block"><h2>Experimental evolution</h2>
    <p>Development history for version {archive.version} · {targetLabels[target]} · original validation partition ({formatCount(split.validation_records)} observations).</p>
    <DataTable caption="Original-validation comparisons" headings={['Evaluated configuration', 'Validation MAE', 'Validation R²']}>
      {historical.validation.map(row => <tr key={row.name}><th scope="row">{row.name}</th><td>{numberText(row.mae, exact)}</td><td>{numberText(row.r2, exact)}</td></tr>)}
    </DataTable>
    {target === 'mean_thickness' ? <><h3>Why bound the Ridge inputs?</h3>
      <p>{archive.ridge.cases} extreme prediction errors accounted for {numberText(archive.ridge.squaredErrorShare, exact, true)} of the initial Ridge squared error. This drove R² far below zero. Clipping standardized inputs at ±{archive.ridge.bound} limited sensitivity to extreme transformations. Forest and boosting experiments subsequently tested nonlinear fits and different equipment and missingness configurations.</p></> :
      <p>The resistance assessment compared the reference and family leaders. Machine-learning candidates used training-target standardization with inverse transformation before calculating errors. Equipment inclusion and preprocessing varied by candidate.</p>}
    <h3>Selection on earlier training folds</h3><p>{historical.config.name} was selected using mean chronological cross-validation MAE of <strong>{numberText(historical.meanCvMae, exact)}</strong> across five folds. The validation table reports the later assessment. Final-test observations were reserved until after selection and refitting.</p>
    <details><summary>Refined XGBoost candidates on the five original-training folds</summary>
      <DataTable caption="XGBoost candidate selection on chronological training folds" headings={['Candidate', 'Equipment', 'Missing strategy', 'Max depth', 'Mean CV MAE']}>
        {historical.boostingCandidates.map(r => <tr key={r.name}><th scope="row">{r.name}{r.name === historical.config.name ? ' · selected' : ''}</th>
          <td>{r.equipment ? 'Included' : 'Excluded'}</td><td>{r.missing}</td><td>{r.depth}</td><td>{numberText(r.mae, exact)}</td></tr>)}
      </DataTable></details>
  </section>
}

export function Diagnostics({ target, exact }: Props) {
  const [kind, setKind] = useState('Stable State')
  const saved = archive.targets[target]
  const rows = saved.groups.filter(r => r.kind === kind)
  const absent = kind === 'Equipment' ? archive.absentEquipment : kind === 'Property-Specific Measured Quality' && target === 'mean_thickness' ? ['bad'] :
    kind === 'Elevated Missingness' ? ['Flagged'] : []
  return <section className="ma-block"><h2>Error diagnostics</h2>
    <p>Version {archive.version} research · {targetLabels[target]} · {formatCount(split.test_records)} reserved chronological observations</p>
    <Bars title="Absolute error quantiles" unit="Dataset units · P100 is the largest observed absolute error" exact={exact}
      rows={saved.quantiles.map(q => ({ label: 'P' + q.percentile, value: q.value }))} />
    <h3>Subgroup performance</h3>
    <div className="ma-controls"><div><label htmlFor="ma-group">Group observations by</label><select id="ma-group" value={kind} onChange={e => setKind(e.target.value)}>
      {Array.from(new Set(saved.groups.map(row => row.kind))).map(name => <option key={name}>{name}</option>)}</select></div></div>
    <DataTable caption={'Final-test errors by ' + kind} headings={['Group', 'Observations', 'MAE', 'Signed bias', 'Coverage']}>
      {rows.map(r => <tr key={r.label}><th scope="row">{r.label}</th><td>{formatCount(r.n)}</td><td>{numberText(r.mae, exact)}</td><td>{numberText(r.bias, exact, false, true)}</td><td>{r.small ? 'Small group' : 'Represented'}</td></tr>)}
      {absent.map(label => <tr key={label}><th scope="row">{label}</th><td>0</td><td>Unavailable</td><td>Unavailable</td><td>Unrepresented</td></tr>)}
    </DataTable>
    <p>Groups below {archive.smallGroup} observations have limited interpretability. Measured quality labels and heuristic input warnings have different meanings. These retrospective associations establish neither causation nor production yield.</p>
  </section>
}
