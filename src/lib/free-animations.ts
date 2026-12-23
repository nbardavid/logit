/**
 * WebKit keeps an animation a script has touched (`animate()`, `getAnimations()`), its element
 * and all that is under it for as long as it has a timeline, even over and off the page. Each
 * tooltip, menu, arrival and burst stayed in memory that way. Once over, its timeline is taken.
 * An animation held on its last frame (`fill: 'forwards'`) would let go of it: set the end as
 * the element's own style instead.
 */
const seen = new WeakSet<Animation>()

const release = (event: Event) => {
  ;(event.currentTarget as Animation).timeline = null
}

const watched = (animation: Animation) => {
  if (seen.has(animation)) return animation
  seen.add(animation)
  animation.addEventListener('finish', release)
  animation.addEventListener('cancel', release)
  return animation
}

/** Called once, before anything is drawn: covers our animations and the components' own. */
export const freeAnimations = (proto: Pick<Element, 'animate' | 'getAnimations'>) => {
  const { animate, getAnimations } = proto
  proto.animate = function (this: Element, ...args) {
    return watched(animate.apply(this, args))
  }
  proto.getAnimations = function (this: Element, ...args) {
    return getAnimations.apply(this, args).map(watched)
  }
}
