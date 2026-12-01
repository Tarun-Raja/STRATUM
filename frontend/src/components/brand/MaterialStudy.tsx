import { useEffect, useState } from 'react'
import carrier from '../../assets/material/carrier.webp'
import face from '../../assets/material/face.webp'
import insert from '../../assets/material/insert.webp'
import { Wafer } from './Wafer'

const plates = [
  { layer: 5, image: carrier, offset: 44 },
  { layer: 2, image: insert, offset: 25 },
  { layer: 0, image: face, offset: 0 },
]

let materialReady: Promise<void[]> | undefined

function decodeMaterial() {
  materialReady ??= Promise.all(plates.map(({ image }) => {
    const bitmap = new Image()
    bitmap.src = image
    return bitmap.decode()
  })).catch((error: unknown) => {
    materialReady = undefined
    throw error
  })
  return materialReady
}

export function MaterialStudy({ exploded = false }: { exploded?: boolean }) {
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (typeof HTMLImageElement.prototype.decode !== 'function') return
    let mounted = true
    void decodeMaterial().then(() => {
      if (mounted) setLoaded(true)
    }, () => { /* Keep the original vector artwork when decoding is unavailable. */ })
    return () => { mounted = false }
  }, [])
  return <div className="wafer-art material-study" aria-hidden="true">
    {!loaded && <Wafer exploded={exploded} />}
    <div className={'study-plates' + (exploded ? ' exploded' : '')} style={{ visibility: loaded ? 'visible' : 'hidden' }}>
      {plates.map(({ layer, image, offset }) => {
        const y = exploded ? offset * 6.7 - 126 : offset
        return <img key={layer} className="study-layer" data-layer={layer} data-offset={offset}
          src={image} alt="" draggable={false} width="1080" height="742"
          style={{ transform: `translateY(${y / 537 * 100}%)` }} />
      })}
    </div>
  </div>
}
