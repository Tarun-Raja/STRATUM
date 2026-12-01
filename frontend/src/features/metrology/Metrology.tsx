import { useState } from 'react'
import { Button } from '../../components/ui/controls'
import { PageHeader } from '../../components/ui/data'
import { BatchCsv } from './BatchCsv'
import { SingleWafer } from './SingleWafer'
import './metrology.css'

export default function Metrology() {
  const [batch, setBatch] = useState(false)
  const [openedBatch, setOpenedBatch] = useState(false)
  return <>
    <PageHeader title="Virtual Metrology" description="Estimate thin-film properties from APC inputs using the trusted model." />
    <div className="metrology-actions metrology-mode" role="group" aria-label="Prediction mode">
      <Button variant={batch ? 'secondary' : 'primary'} aria-pressed={!batch} onClick={() => setBatch(false)}>Single Wafer</Button>
      <Button variant={batch ? 'primary' : 'secondary'} aria-pressed={batch} onClick={() => {
        setOpenedBatch(true)
        setBatch(true)
      }}>Batch CSV</Button>
    </div>
    <div hidden={batch}><SingleWafer /></div>
    {openedBatch && <div hidden={!batch}><BatchCsv /></div>}
  </>
}
