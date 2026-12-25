import type { MeterDirective } from './ast.ts'
import { addRational, compareRational, rational, ZERO, type Rational } from './rational.ts'

/** Lazily extend one sorted meter map. Offsets are shared across tracks. */
export class MeasureIndex {
  private readonly starts = [ZERO]
  private meterIndex = 0

  constructor(private readonly meters: readonly MeterDirective[]) {}

  start(bar: number): Rational {
    while (this.starts.length <= bar) {
      const measure = this.starts.length
      if (measure > 100000) throw new Error('score exceeds supported measure range')
      while ((this.meters[this.meterIndex + 1]?.position.measure ?? Infinity) <= measure) this.meterIndex++
      const meter = this.meters[this.meterIndex]
      this.starts.push(addRational(this.starts[measure - 1]!, rational((meter?.numerator ?? 4) * 4, meter?.denominator ?? 4)))
    }
    return this.starts[bar]!
  }

  barsUntil(end: Rational): number {
    while (compareRational(this.starts.at(-1)!, end) < 0) this.start(this.starts.length)
    let bar = 0
    let upper = this.starts.length - 1
    while (bar < upper) {
      const mid = (bar + upper) >>> 1
      if (compareRational(this.starts[mid]!, end) < 0) bar = mid + 1
      else upper = mid
    }
    return bar
  }
}
