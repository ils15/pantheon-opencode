export declare const MIN_SUPPORTED_PANTHEON_VERSION: '2.3.0'
export declare const MIN_SUPPORTED_HOST_VERSION: '2.0.0'
export declare const PANTHEON_PACKAGE_NAME: 'pantheon-opencode'

export interface PantheonInstallDetection {
  readonly ok: boolean
  readonly packageRoot: string | undefined
  readonly version: string | undefined
  readonly reasons: readonly string[]
  /** Host version the caller supplied, or `null` when none was reported. */
  readonly hostVersion: string | null
  /**
   * Host-gate outcome. `below-floor` is the only one that fails the load;
   * `unverifiable` means the host reported no version and the load proceeds
   * with the floor unchecked (reported as a runtime reduction).
   */
  readonly hostGate: 'ok' | 'below-floor' | 'unverifiable'
}

export declare function isBelowSupportedPantheonVersion(
  version: unknown,
  minimumVersion?: string,
): boolean

export declare function inspectPantheonInstall(options?: {
  readonly packageRoot?: string
  readonly hostVersion?: string
}): PantheonInstallDetection

export declare function pantheonInstallGuardMessage(
  detection: PantheonInstallDetection,
  context?: { readonly hostVersion?: string },
): string

export declare function assertSupportedPantheonInstall(options?: {
  readonly packageRoot?: string
  readonly hostVersion?: string
}): PantheonInstallDetection
