const DEPLOYMENT_STARTER_ROLES: ReadonlySet<string> = new Set(['owner', 'admin'])

export function canStartDeployments(role: string | undefined): boolean {
  return role !== undefined && DEPLOYMENT_STARTER_ROLES.has(role)
}

export function offersDeploymentControls(role: string | undefined): boolean {
  return role !== undefined && role.trim() !== ''
}
