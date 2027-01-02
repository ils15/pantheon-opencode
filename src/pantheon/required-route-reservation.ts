const requiredRouteSessionReservations = new Map<string, number>()

/** Reserve a session while a strict-route step is active; nested/concurrent runs are counted. */
export function reserveRequiredRouteSession(sessionID: string): () => void {
  requiredRouteSessionReservations.set(
    sessionID,
    (requiredRouteSessionReservations.get(sessionID) ?? 0) + 1,
  )
  let released = false
  return () => {
    if (released) return
    released = true
    const count = requiredRouteSessionReservations.get(sessionID) ?? 0
    if (count <= 1) requiredRouteSessionReservations.delete(sessionID)
    else requiredRouteSessionReservations.set(sessionID, count - 1)
  }
}

export function isRequiredRouteSessionReserved(sessionID: string): boolean {
  return (requiredRouteSessionReservations.get(sessionID) ?? 0) > 0
}

const switching = new Map<string, Set<Promise<unknown>>>()

/** Call after reserving, which prevents new switches while this waits. */
export async function waitForPendingModelSwitches(sessionID: string): Promise<void> {
  const pending = switching.get(sessionID)
  if (pending?.size) await Promise.allSettled(pending)
}

export async function switchUnreservedModel(
  sessionID: string,
  switchModel: () => Promise<unknown>,
): Promise<boolean> {
  if (isRequiredRouteSessionReserved(sessionID)) return false
  const pending = switching.get(sessionID) ?? new Set<Promise<unknown>>()
  const operation = Promise.resolve().then(switchModel)
  pending.add(operation)
  switching.set(sessionID, pending)
  try {
    await operation
    return true
  } finally {
    pending.delete(operation)
    if (pending.size === 0) switching.delete(sessionID)
  }
}
