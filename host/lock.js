/** One exclusive operation per Session, without queueing a second destructive request. */

/** Tracks the Sessions whose rollback route is currently executing. */
export class OperationLock {
  #active = new Set()

  /**
   * Claim a Session for one destructive operation.
   * @param key - Session id.
   * @returns an idempotent release, or undefined when another operation already owns the Session.
   */
  acquire(key) {
    if (this.#active.has(key)) return undefined
    this.#active.add(key)
    let released = false
    return () => {
      if (released) return
      released = true
      this.#active.delete(key)
    }
  }

  /** Whether a destructive operation is running for the Session. */
  has(key) {
    return this.#active.has(key)
  }
}
