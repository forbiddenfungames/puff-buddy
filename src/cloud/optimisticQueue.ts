import type { Store } from '../types'

interface Change {
  apply: (store: Store) => Store
  confirmed: (store: Store) => boolean
  save: () => Promise<void>
  observed?: boolean
  saved?: boolean
}

/** Serial writes with an immediate projection over the latest cloud snapshot. */
export class OptimisticQueue {
  private changes: Change[] = []
  private running = false

  constructor(private base: Store, private publish: (store: Store, pending: boolean) => void,
    private failed: (error: unknown) => void) {}

  get pending() { return this.changes.length > 0 }
  get store() {
    return this.changes.reduce((store, change) => change.observed ? store : change.apply(store), this.base)
  }

  receive(store: Store) {
    this.base = store
    // Only the head has been sent. Later changes must not be acknowledged by
    // coincidentally matching data from another device.
    const head = this.changes[0]
    if (this.running && head?.confirmed(store)) head.observed = true
    this.advance()
    this.emit()
  }

  enqueue(change: Change) {
    this.changes.push(change)
    this.emit()
    this.advance()
  }

  private emit() { this.publish(this.store, this.pending) }

  private advance() {
    const head = this.changes[0]
    if (!head) return
    if (this.running) {
      // A transaction's promise and its snapshot can arrive in either order.
      if (!head.saved || !head.observed) return
      this.changes.shift()
      this.running = false
      this.advance()
      return
    }
    this.running = true
    void Promise.resolve().then(head.save).then(() => {
      head.saved = true
      if (head.confirmed(this.base)) head.observed = true
      this.advance()
      this.emit()
    }).catch(error => {
      // Dependent actions may reference a puff/session that was never created.
      // Never send those writes after a failed predecessor.
      this.changes = []
      this.running = false
      this.emit()
      this.failed(error)
    })
  }
}
