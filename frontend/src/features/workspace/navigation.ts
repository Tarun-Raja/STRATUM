import { Activity, Bot, ChartNoAxesCombined, CircuitBoard, FlaskConical, Gauge, Layers3, ListRestart, Microscope } from 'lucide-react'

export const navigation = [
  { group: 'Workspace', routes: [
    { name: 'Overview', path: '', Icon: Gauge, summary: 'Your local research workspace.', phase: '' },
    { name: 'Virtual Metrology', path: 'metrology', Icon: Microscope, summary: 'Single-wafer predictions, APC inputs and batch CSV ingestion.', phase: '4.4.2' },
    { name: 'Wafer Explorer', path: 'wafers', Icon: Layers3, summary: 'Wafer records, prediction history and physical measurement comparison.', phase: '4.4.3' },
  ] },
  { group: 'Monitoring', routes: [
    { name: 'Quality Monitoring', path: 'quality', Icon: Activity, summary: 'Review measured quality labels and observed material properties.', phase: '4.5' },
    { name: 'Equipment Analytics', path: 'equipment', Icon: CircuitBoard, summary: 'Review equipment-level summaries and paired observations.', phase: '4.5' },
    { name: 'Replay Jobs', path: 'replay', Icon: ListRestart, summary: 'Review jobs that simulate the chronological arrival of historical records.', phase: '4.5' },
  ] },
  { group: 'Intelligence', routes: [
    { name: 'Model Analytics', path: 'models', Icon: ChartNoAxesCombined, summary: 'Inspect final evaluation and global feature attribution.', phase: '4.4.4' },
    { name: 'Engineering Assistant', path: 'assistant', Icon: Bot, summary: 'Explore authorized evidence through a read-only assistant.', phase: '4.6' },
  ] },
  { group: 'System', routes: [
    { name: 'Research', path: 'research', Icon: FlaskConical, summary: 'Evaluation protocol, data provenance and interpretation limits.', phase: '' },
  ] },
]

export const moduleRoutes = navigation.flatMap(({ routes }) => routes).filter(({ phase }) => phase)
