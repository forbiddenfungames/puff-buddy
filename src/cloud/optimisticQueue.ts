import type { Store } from '../types'

interface Change {
  apply: (store: Store) => Store
  confirmed: (store: Store) => boolean
  save: () => Promise<void>
  independentEvent?: boolean
  started?: boolean
  observed?: boolean
  saved?: boolean
}

/** Lifecycle changes are barriers. Consecutive new events can enter the SDK's
 * offline queue together, without waiting for the first server response. */
export class OptimisticQueue {
  private changes: Change[] = []

  constructor(
    private base: Store,
    private publish: (store: Store, pending: boolean) => void,
    private failed: (error: unknown) => void,
  ) {}

  get pending() {
    return this.changes.length > 0
  }
  get pendingBarrier() {
    return this.changes.some(change => !change.independentEvent)
  }
  get store() {
    return this.changes.reduce((store, change) => (change.observed ? store : change.apply(store)), this.base)
  }

  receive(store: Store) {
    this.base = store
    for (const change of this.changes) {
      if (!change.started) break
      if (change.confirmed(store)) change.observed = true
    }
    this.advance()
    this.emit()
  }

  enqueue(change: Change) {
    this.changes.push(change)
    this.emit()
    this.advance()
  }

  private emit() {
    this.publish(this.store, this.pending)
  }

  private advance() {
    while (this.changes[0]?.saved && this.changes[0].observed) this.changes.shift()
    for (const change of this.changes) {
      if (change !== this.changes[0] && !change.independentEvent) break
      if (!change.started) this.send(change)
      if (!change.independentEvent) break
    }
  }

  private send(change: Change) {
    change.started = true
    void Promise.resolve()
      .then(change.save)
      .then(() => {
        change.saved = true
        if (change.confirmed(this.base)) change.observed = true
        this.advance()
        this.emit()
      })
      .catch(error => {
        // Cancel unsent actions that might depend on a failed predecessor.
        // Other events already handed to Firestore still need acknowledgement.
        this.changes = this.changes.filter(c => c.started && c !== change)
        this.advance()
        this.emit()
        this.failed(error)
      })
  }
}
