const fan = Array.from({ length: 15 }, (_, index) => {
  const y = 21 + index * 8
  return `M12 ${y} H${99 - Math.abs(index - 7) * 4} L165 ${64 + index * 1.7} H254`
})
const inputRoute = 'M12 77 H252 L276 58 H346 L368 77 H470'

export function SignalRouting({ stage }: { stage?: number }) {
  const miniature = stage !== undefined
  return <svg className={miniature ? 'mini-route' : 'signal-path'} viewBox={miniature ? `${stage * 250} 0 250 170` : '0 0 1000 170'} preserveAspectRatio="none" aria-hidden="true">
    {fan.map((d) => <path key={d} d={d} />)}
    <path d="M254 64 L277 41 H338 L366 64 M254 88 L277 112 H338 L366 88 M254 77 H470" />
    <path d="M40 147 H469 L505 111" strokeDasharray="3 4" />
    {[48, 111].map((y) => <g key={y}>
      <path d={`M470 77 L505 ${y} H547 L570 ${y - 16} H658 L684 ${y} H715 M547 ${y} L574 ${y + 17} H662 L684 ${y} M586 ${y - 16} L598 ${y - 29} H649 M609 ${y + 17} L620 ${y + 30} H650 M715 ${y} H957`} />
      {[505, 547, 684].map((x) => <circle key={x} cx={x} cy={y} r="3" />)}
      <circle cx="957" cy={y} r="6" />
    </g>)}
    <path d="M810 157 H931 L957 132" strokeDasharray="2 3" />
    <path d={inputRoute} />
    {!miniature && <>
      {[48, 111].map(y => <path key={y} className="signal-active" pathLength="1"
        d={inputRoute + ` L505 ${y} H547 L570 ${y - 16} H658 L684 ${y} H957`} />)}
      <g className="route-label"><text x="45" y="164">Equipment ID</text>
        <text x="845" y="40">Thickness</text><text x="845" y="103">Resistance</text></g>
    </>}
  </svg>
}
