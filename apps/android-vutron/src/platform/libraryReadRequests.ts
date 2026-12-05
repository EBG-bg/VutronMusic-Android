export interface LibraryReadBridge {
  cancelLibraryRead?(options: { requestToken: string }): Promise<{ cancelled: boolean }>
}

let sequence = 0
const session = Date.now().toString(36)
export function isLibraryReadCancelled(error: unknown): boolean {
  const value = error as { code?: string; message?: string } | undefined
  return value?.code === 'REQUEST_CANCELLED' || value?.message === 'REQUEST_CANCELLED'
}

/** Owns only UI reads. Playback, login and writes must never be submitted here. */
export function createLibraryReadScope(bridge: LibraryReadBridge, owner: string) {
  const pending = new Map<string, string>()
  let cancellationWarning = false
  function cancel(slot?: string) {
    for (const [key, requestToken] of pending) {
      if (slot !== undefined && key !== slot) continue
      pending.delete(key)
      if (!bridge.cancelLibraryRead) continue
      void bridge.cancelLibraryRead({ requestToken }).catch(error => {
        // Older bridges still discard stale results, but cannot stop native I/O.
        if ((error as { code?: string })?.code === 'UNIMPLEMENTED' || cancellationWarning) return
        cancellationWarning = true
        console.warn('Unable to cancel native library read', (error as { code?: string })?.code || 'REQUEST_FAILED')
      })
    }
  }
  async function run<T>(slot: string, read: (requestToken: string) => Promise<T>): Promise<T> {
    cancel(slot)
    const requestToken = `${owner}:${session}:${++sequence}`
    pending.set(slot, requestToken)
    try {
      const value = await read(requestToken)
      if (pending.get(slot) !== requestToken) throw Object.assign(new Error('REQUEST_CANCELLED'), { code: 'REQUEST_CANCELLED' })
      return value
    } catch (error) {
      if (pending.get(slot) !== requestToken) throw Object.assign(new Error('REQUEST_CANCELLED'), { code: 'REQUEST_CANCELLED' })
      throw error
    } finally { if (pending.get(slot) === requestToken) pending.delete(slot) }
  }
  return { run, cancel, get pending() { return pending.size > 0 } }
}
