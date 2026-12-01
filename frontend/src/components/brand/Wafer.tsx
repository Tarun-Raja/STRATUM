import { useId } from 'react'

const layers = [5, 4, 3, 2, 1, 0]
const contour = 'M -18 -249 A 250 250 0 1 0 18 -249 L 10 -241 H -10 Z'
const tiles = Array.from({ length: 121 }, (_, index) => ({
  x: (index % 11 - 5) * 46 - 20,
  y: (Math.floor(index / 11) - 5) * 46 - 20,
  fill: (index * 13 + Math.floor(index / 11) * 5) % 17,
}))

export function Wafer({ className = '', exploded = false }: { className?: string; exploded?: boolean }) {
  const id = useId()
  const paint = (name: string) => `url(#${id}-${name})`
  return (
    <svg className={`wafer-art ${className}`} viewBox="0 0 780 640" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${id}-halo`}>
          <stop stopColor="#75af46" stopOpacity=".24" /><stop offset="1" stopColor="#75af46" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-edge`} x1="0" y1=".4" x2="1" y2=".7" gradientUnits="objectBoundingBox">
          <stop stopColor="#15241f"/><stop offset=".26" stopColor="#4a7b55"/><stop offset=".5" stopColor="#ecffc2"/><stop offset=".63" stopColor="#a9e866"/><stop offset=".8" stopColor="#426457"/><stop offset="1" stopColor="#0e1b1a"/>
        </linearGradient>
        <linearGradient id={`${id}-crystal`} x1="0%" y1="4%" x2="92%" y2="100%">
          <stop stopColor="#101f20"/><stop offset=".23" stopColor="#345346"/><stop offset=".40" stopColor="#82a477"/><stop offset=".51" stopColor="#263f34"/><stop offset=".66" stopColor="#0c1616"/><stop offset=".85" stopColor="#374d44"/><stop offset="1" stopColor="#3f654c"/>
        </linearGradient>
        <linearGradient id={`${id}-flash`} x1="10%" y1="78%" x2="80%" y2="4%">
          <stop stopColor="#a3fc57" stopOpacity=".54"/><stop offset=".23" stopColor="#ccf6aa" stopOpacity=".09"/><stop offset=".50" stopColor="#020a05" stopOpacity="0"/><stop offset=".71" stopColor="#d1f6a8" stopOpacity=".32"/><stop offset="1" stopColor="#acff79" stopOpacity="0"/>
        </linearGradient>
        <pattern id={`${id}-scribe`} width="46" height="46" patternUnits="userSpaceOnUse" x="-22" y="-22">
          <path d="M0 0 H46 V46" fill="none" stroke="#b9e4a9" strokeOpacity=".62" strokeWidth="1.15" />
          <path d="M5 5 H40 V40 H5 Z M9 12 H34 M9 16 H29 M9 34 H34 M31 20 V31" fill="none" stroke="#c5e7bb" strokeOpacity=".24" strokeWidth=".65" />
          <path d="M9 23 H24 V30 H9 Z" fill="#06110c" opacity=".29" />
        </pattern>
        <clipPath id={`${id}-disc`}><path d={contour} /></clipPath>
      </defs>
      <ellipse cx="397" cy="361" rx="380" ry="268" fill={paint('halo')} />
      <g transform="translate(390 308)">
        <g className="wafer-spin">
          {layers.map((layer) => (
            <g key={layer} className="wafer-layer" data-layer={layer} transform={`translate(${layer * 2} ${layer * (exploded ? 31 : 9)})`}>
              <g transform="rotate(-27) scale(1.22 .69)">
                <path d={contour} transform="translate(0 8)" fill={paint('edge')} stroke="#bedc96" strokeOpacity=".3" strokeWidth="1" />
                <path d={contour} fill={layer === 0 ? paint('crystal') : '#172a23'} stroke={paint('edge')} strokeWidth={layer === 0 ? 3 : 1.5} />
                {layer === 0 && (
                  <g clipPath={paint('disc')}>
                    <circle r="234" fill={paint('scribe')} />
                    {tiles.map(({ x, y, fill }) => (
                      <rect key={`${x},${y}`} x={x} y={y} width="39" height="39" fill={fill < 6 ? '#b2fa71' : '#071210'} opacity={.04 + fill / 100} />
                    ))}
                    <circle r="232" fill="none" stroke="#d2f3b1" strokeOpacity=".64" strokeWidth="1.4" />
                    <circle r="241" fill="none" stroke="#d2f3b1" strokeOpacity=".48" strokeDasharray="1 5" strokeWidth="3" />
                    <circle r="248" fill={paint('flash')} />
                    <path d="M -250 0 H250 M0 -250 V250" stroke="#aff599" strokeOpacity=".29" strokeWidth="1" />
                    <path d="M -8 0 H8 M0 -8 V8" stroke="#e2ffbf" strokeWidth="1.8" />
                  </g>
                )}
              </g>
            </g>
          ))}
        </g>
      </g>
      <path d="M52 520h65m-65 0v-20M730 103h-65m65 0v20M52 103h20m-20 0v20m678 397h-20m20 0v-20" fill="none" stroke="#7fa47d" strokeOpacity=".52" />
    </svg>
  )
}
