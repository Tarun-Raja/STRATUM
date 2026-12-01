import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

export function animateLanding(root: HTMLElement) {
  gsap.registerPlugin(ScrollTrigger)
  const motion = gsap.matchMedia(root)
  motion.add('(min-width: 960px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)', () => {
    const material = root.querySelector<HTMLElement>('.material-story')
    const pipeline = root.querySelector<HTMLElement>('.pipeline')
    const track = root.querySelector<HTMLElement>('.pipeline-track')
    if (!material || !pipeline || !track) return

    root.dataset.motion = 'enhanced'
    gsap.from('.hero-line > span', {
      yPercent: 19, opacity: .82, duration: .65, stagger: .11, ease: 'power3.out', clearProps: 'transform,opacity',
    })

    const wafer = gsap.timeline({
      scrollTrigger: { trigger: material, start: 'top top', end: 'bottom bottom', scrub: true, invalidateOnRefresh: true },
      defaults: { ease: 'none' },
    })
    wafer.to('.wafer-sticky .material-study', {
      x: () => -root.clientWidth * .455, rotation: 25, scale: .68, transformOrigin: '50% 50%', ease: 'power1.out', duration: 1,
    }, 0)
    wafer.fromTo('.wafer-sticky .study-layer', {
      yPercent: (_, plate: HTMLImageElement) => Number(plate.dataset.offset) / 537 * 100, y: 0,
    }, {
      yPercent: (_, plate: HTMLImageElement) => (Number(plate.dataset.layer) * 68 - 150) / 537 * 100,
      rotation: (_, plate: HTMLImageElement) => Number(plate.dataset.layer) * 1.8,
      duration: .62,
    }, .33)
    wafer.to('.hero .scroll-cue, .hero-index', { opacity: 0, duration: .18 }, .12)
    wafer.to('.hero-copy h1', { yPercent: -18, opacity: .26, duration: .45 }, .04)
    wafer.from('.material-properties > div', { x: 32, opacity: .4, stagger: .06, duration: .20 }, .72)
    wafer.to('.material-light', { opacity: .9, duration: 1 }, 0)
    gsap.from('.evidence .research-metrics article', {
      y: 22, stagger: .09, scrollTrigger: { trigger: '.evidence .research-counts', start: 'top 90%', end: 'center 60%', scrub: true },
    })

    const travel = () => track.scrollWidth - pipeline.clientWidth
    const signal = gsap.timeline({
      scrollTrigger: {
        trigger: pipeline, start: 'top top', end: () => `+=${travel()}`, pin: true, scrub: true, invalidateOnRefresh: true,
      },
      defaults: { ease: 'none' },
    })
    signal.to(track, { x: () => -travel(), duration: 1 }, 0)
    signal.fromTo('.signal-active',
      { attr: { 'stroke-dashoffset': 1 } },
      { attr: { 'stroke-dashoffset': 0 }, duration: 1 },
      0,
    )

    gsap.from('.attribution-diagram .attribution-line', {
      scaleX: 0, stagger: .1, ease: 'none',
      scrollTrigger: { trigger: '.attribution-diagram', start: 'top 80%', end: 'center 57%', scrub: true },
    })
    gsap.from('.workspace-preview', {
      rotateX: 22, scale: .9, y: 48, transformPerspective: 1100, transformOrigin: '50% 100%', ease: 'none',
      scrollTrigger: { trigger: '.workspace-stage', start: 'top 92%', end: 'top 32%', scrub: true },
    })

    let active = true
    void document.fonts.ready.then(() => { if (active) ScrollTrigger.refresh() })
    return () => {
      active = false
      delete root.dataset.motion
    }
  })
  return () => motion.revert()
}
