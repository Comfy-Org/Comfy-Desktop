export function canStartDeployments(role: string | undefined): boolean {
  return role !== undefined && role !== ''
}
